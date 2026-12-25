import "server-only";
import { sql } from "./db";
import { createShiprocketOrder, getShiprocketOrder, trackByAwb, ShiprocketError } from "./shiprocket";
import { isProblemShipment, isDeliveredShipment, orderStatusForShipment, trackingUrlForAwb, type TrackingScan } from "@/lib/shipping";
import type { OrderStatus, PaymentStatus } from "@/lib/format";

// Database side of Shiprocket. Callers must authorise first (admin, owner of
// the order, or a verified webhook).

export interface TrackingUpdate {
  status?: string;
  awb?: string;
  courier?: string;
  location?: string;
  scans?: TrackingScan[];
  shiprocketOrderId?: string;
}

const RANK: Partial<Record<OrderStatus, number>> = { pending: 0, confirmed: 1, processing: 2, shipped: 3, delivered: 4 };

/**
 * The single place courier data is written, used by both the webhook and manual
 * sync. Order status only ever moves forward, and empty values never wipe saved ones.
 */
export async function applyTrackingUpdate(orderId: string, update: TrackingUpdate, source: "webhook" | "shiprocket") {
  return sql.begin(async (tx) => {
    const [o] = await tx<
      { status: OrderStatus; courier: string; tracking_number: string; tracking_url: string; shiprocket_order_id: string; shiprocket_status: string; shiprocket_location: string }[]
    >`select status, courier, tracking_number, tracking_url, shiprocket_order_id, shiprocket_status, shiprocket_location
      from orders where id = ${orderId} for update`;
    if (!o) return { changedTo: null };

    // A late or repeated event must not undo a delivery.
    const stale = isDeliveredShipment(o.shiprocket_status) && !isDeliveredShipment(update.status ?? "");
    const status = !stale && update.status ? update.status : o.shiprocket_status;
    const location = !stale && update.location ? update.location : o.shiprocket_location;
    const awb = !stale && update.awb ? update.awb : o.tracking_number;
    const courier = !stale && update.courier ? update.courier : o.courier;
    const trackingUrl = awb && (awb !== o.tracking_number || !o.tracking_url) ? trackingUrlForAwb(awb) : o.tracking_url;

    const mapped = stale ? null : orderStatusForShipment(update.status ?? "");
    const rank = RANK[o.status];
    const next = mapped && rank !== undefined && RANK[mapped]! > rank ? mapped : null;

    await tx`
      update orders set
        shiprocket_order_id = ${o.shiprocket_order_id || update.shiprocketOrderId || ""},
        shiprocket_status = ${status}, shiprocket_location = ${location},
        courier = ${courier}, tracking_number = ${awb}, tracking_url = ${trackingUrl},
        shiprocket_synced_at = now()
        ${!stale && update.scans?.length ? tx`, shiprocket_scans = ${tx.json(update.scans.map((s) => ({ ...s })))}` : tx``}
        ${next ? tx`, status = ${next}, updated_at = now()` : tx``}
      where id = ${orderId}`;

    if (next) {
      const note = `Courier update${courier ? ` from ${courier}` : ""} [${source}]`;
      await tx`insert into order_status_history (order_id, status, note, created_by) values (${orderId}, ${next}, ${note}, null)`;
    }
    return { changedTo: next };
  });
}

/**
 * Allows an automatic sync at most once per `seconds` for an order, so open
 * pages can poll without hammering Shiprocket.
 */
export async function claimAutoSync(orderId: string, seconds: number) {
  const claimed = await sql`
    update orders set shiprocket_synced_at = now()
    where id = ${orderId} and shiprocket_order_id <> '' and status not in ('delivered', 'cancelled', 'returned')
      and (shiprocket_synced_at is null or shiprocket_synced_at < now() - make_interval(secs => ${seconds}))
    returning id`;
  return claimed.length > 0;
}

/** Pulls the latest AWB, courier, status and scans for one order and saves them. */
export async function syncOrderFromShiprocket(orderId: string) {
  const [o] = await sql<{ shiprocket_order_id: string; tracking_number: string }[]>`
    select shiprocket_order_id, tracking_number from orders where id = ${orderId}`;
  if (!o) throw new ShiprocketError("Order not found.");
  if (!o.shiprocket_order_id) throw new ShiprocketError("This order has not been sent to Shiprocket yet.");

  let update: TrackingUpdate = {};
  if (o.tracking_number) update = await trackByAwb(o.tracking_number);

  // No AWB yet, or the saved one no longer says anything useful (courier reassigned).
  if (!update.status || isProblemShipment(update.status)) {
    const remote = await getShiprocketOrder(o.shiprocket_order_id);
    if (remote.awb && remote.awb !== o.tracking_number) {
      const tracked = await trackByAwb(remote.awb);
      update = { ...tracked, awb: remote.awb, status: tracked.status || remote.status, courier: tracked.courier || remote.courier };
    } else if (!update.status) {
      update = { ...update, status: remote.status, awb: remote.awb, courier: remote.courier };
    }
  }

  return applyTrackingUpdate(orderId, update, "shiprocket");
}

export interface ParcelInput {
  weightKg: number;
  lengthCm: number;
  breadthCm: number;
  heightCm: number;
}

/** Creates the order on Shiprocket. The admin then picks a courier there. */
export async function pushOrderToShiprocket(orderId: string, parcel: ParcelInput) {
  // Atomic claim: blocks double clicks and two admins sending the same order.
  const claimed = await sql`
    update orders set shiprocket_pushing_at = now()
    where id = ${orderId} and shiprocket_order_id = ''
      and (shiprocket_pushing_at is null or shiprocket_pushing_at < now() - interval '2 minutes')
    returning id`;
  if (!claimed.length) throw new ShiprocketError("This order is already on Shiprocket, or is being sent right now.");

  try {
    const [o] = await sql<
      {
        order_number: string;
        created_at: Date;
        customer_name: string;
        email: string;
        phone: string;
        shipping_address: { full_name?: string; phone?: string; line1?: string; line2?: string; city?: string; state?: string; pincode?: string };
        total: number;
        status: OrderStatus;
        payment_method: "prepaid" | "cod";
        payment_status: PaymentStatus;
      }[]
    >`select order_number, created_at, customer_name, email::text as email, phone, shipping_address, total, status,
             payment_method, payment_status
      from orders where id = ${orderId}`;
    if (!o) throw new ShiprocketError("Order not found.");
    if (!["pending", "confirmed", "processing"].includes(o.status)) {
      throw new ShiprocketError("Only pending, confirmed or processing orders can be sent to Shiprocket.");
    }
    if (o.payment_status === "refunded") throw new ShiprocketError("This order was refunded, so it can't be shipped.");
    if (o.payment_method === "prepaid" && o.payment_status !== "paid") {
      throw new ShiprocketError("This online order isn't marked as paid yet, so it can't be shipped.");
    }

    const a = o.shipping_address ?? {};
    const phone = (a.phone || o.phone).replace(/\D/g, "").slice(-10);
    if (!a.line1 || !a.city || !a.state || !/^\d{6}$/.test(a.pincode ?? "")) {
      throw new ShiprocketError("This order's delivery address is incomplete (address, city, state or pincode).");
    }
    if (phone.length !== 10) throw new ShiprocketError("This order doesn't have a valid 10-digit phone number.");

    const rows = await sql<{ product_name: string; product_slug: string; sku: string; finish: string; unit_price: number; quantity: number }[]>`
      select oi.product_name, oi.product_slug, coalesce(nullif(oi.product_sku, ''), p.sku, '') as sku, oi.finish, oi.unit_price, oi.quantity
      from order_items oi left join products p on p.id = oi.product_id
      where oi.order_id = ${orderId} order by oi.product_name`;
    if (!rows.length) throw new ShiprocketError("This order has no items to ship.");

    // Shiprocket rejects repeated SKUs (e.g. one product in two finishes).
    const seen = new Map<string, number>();
    const items = rows.map((r) => {
      const base = (r.sku || r.product_slug || "ITEM").slice(0, 44);
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return {
        name: [r.product_name, r.finish].filter(Boolean).join(" - ").slice(0, 200),
        sku: n === 1 ? base : `${base}-${n}`,
        units: r.quantity,
        sellingPrice: r.unit_price,
      };
    });

    const created = await createShiprocketOrder({
      orderNumber: o.order_number,
      createdAt: o.created_at,
      customerName: a.full_name || o.customer_name,
      // Shiprocket requires an email; guest orders may not have one.
      email: o.email || process.env.BREVO_SENDER_EMAIL || "noreply@shiqueen.in",
      phone,
      address: { line1: a.line1, line2: a.line2 ?? "", city: a.city, state: a.state, pincode: a.pincode! },
      items,
      cashOnDelivery: o.payment_method === "cod" && o.payment_status !== "paid",
      total: o.total,
      ...parcel,
    });

    try {
      // Any hand-typed tracking is cleared so the Shiprocket AWB replaces it.
      await sql`
        update orders set shiprocket_order_id = ${created.shiprocketOrderId}, shiprocket_shipment_id = ${created.shipmentId},
          shiprocket_status = ${created.status}, courier = '', tracking_number = '', tracking_url = '', updated_at = now()
        where id = ${orderId}`;
    } catch (err) {
      console.error("[shiprocket] created but not saved", { orderId, ...created }, err);
      throw new ShiprocketError(
        `Shiprocket order ${created.shiprocketOrderId} was created but couldn't be saved here. Don't send it again; check Shiprocket.`
      );
    }
    return created;
  } finally {
    await sql`update orders set shiprocket_pushing_at = null where id = ${orderId}`.catch((err) =>
      console.error("[shiprocket] could not release push lock", err)
    );
  }
}
