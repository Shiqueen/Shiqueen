import { NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";

import { sql } from "@/lib/server/db";
import { applyTrackingUpdate } from "@/lib/server/shipments";
import { toScans } from "@/lib/server/shiprocket";

// Shiprocket pushes tracking updates here. Register it under Shiprocket →
// Settings → API → Webhooks with the same token as SHIPROCKET_WEBHOOK_SECRET;
// Shiprocket sends it back in the `x-api-key` header. The path is deliberately
// neutral: Shiprocket rejects URLs containing "shiprocket", "kartrocket", "sr" or "kr".

const MAX_BODY_BYTES = 256 * 1024;

const sha256 = (value: string) => createHash("sha256").update(value).digest();
const text = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) : "");

async function findOrder(refs: { srOrderId: string; orderRefs: string[]; awb: string }) {
  type Row = { id: string; shiprocket_order_id: string };
  if (refs.srOrderId) {
    const [o] = await sql<Row[]>`select id, shiprocket_order_id from orders where shiprocket_order_id = ${refs.srOrderId} limit 1`;
    if (o) return o;
  }
  for (const ref of refs.orderRefs) {
    // Our order number, possibly with a "_suffix" added by Shiprocket.
    const orderNumber = ref.split("_")[0];
    const [o] = await sql<Row[]>`
      select id, shiprocket_order_id from orders
      where shiprocket_order_id = ${ref} or order_number = ${orderNumber}
      order by (shiprocket_order_id = ${ref}) desc limit 1`;
    // Skip events that belong to a different Shiprocket order for the same number.
    if (o && (!refs.srOrderId || !o.shiprocket_order_id || o.shiprocket_order_id === ref)) return o;
  }
  if (refs.awb) {
    const [o] = await sql<Row[]>`
      select id, shiprocket_order_id from orders where tracking_number = ${refs.awb} and shiprocket_order_id <> '' limit 1`;
    if (o) return o;
  }
  return null;
}

export async function POST(request: Request) {
  const secret = process.env.SHIPROCKET_WEBHOOK_SECRET?.trim();
  if (!secret) {
    console.error("[courier-webhook] SHIPROCKET_WEBHOOK_SECRET is not configured.");
    return NextResponse.json({ success: false }, { status: 503 });
  }
  if (!timingSafeEqual(sha256(request.headers.get("x-api-key") ?? ""), sha256(secret))) {
    return NextResponse.json({ success: false }, { status: 401 });
  }

  try {
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
      return NextResponse.json({ success: false }, { status: 413 });
    }
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ success: false }, { status: 413 });

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ success: false, error: "Invalid JSON" }, { status: 400 });
    }

    // Return shipments travel back to us; their "Delivered" is not a customer delivery.
    if (Number(body.is_return) === 1) return NextResponse.json({ success: true, ignored: true });

    const srOrderId = text(body.sr_order_id, 40);
    const awb = text(body.awb, 120);
    const orderRefs = [text(body.order_id, 80), text(body.channel_order_id, 80)].filter(Boolean);

    const order = await findOrder({ srOrderId, orderRefs, awb });
    // Unknown orders (including Shiprocket's test call) still get a 200.
    if (!order) return NextResponse.json({ success: true, ignored: true });

    const scans = toScans(body.scans);
    await applyTrackingUpdate(
      order.id,
      {
        status: text(body.current_status, 80) || text(body.shipment_status, 80),
        awb,
        courier: text(body.courier_name, 80),
        location: scans[0]?.location ?? "",
        scans,
        shiprocketOrderId: srOrderId,
      },
      "webhook"
    );
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[courier-webhook] Error handling webhook:", err);
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
