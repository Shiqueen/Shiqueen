import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Mail, MessageCircle, Phone, Printer } from "lucide-react";
import { getOrderAdmin, HOLDS_STOCK } from "@/lib/server/admin/orders";
import { deleteOrderAction } from "@/app/admin/_actions/orders";
import DeleteButton from "@/components/admin/DeleteButton";
import { Card, DetailRow, PageHeader } from "@/components/admin/ui";
import OrderBreakdown from "@/components/orders/OrderBreakdown";
import OrderTimeline from "@/components/orders/OrderTimeline";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/orders/StatusBadges";
import { NotesForm, PaymentForm, ShippingForm, StatusForm } from "@/components/admin/OrderForms";
import CopyButton from "@/components/admin/CopyButton";
import ShiprocketPanel from "@/components/admin/ShiprocketPanel";
import OrderProgress from "@/components/orders/OrderProgress";
import ShipmentTracking from "@/components/orders/ShipmentTracking";
import TrackingAutoRefresh from "@/components/orders/TrackingAutoRefresh";
import { autoSyncShipmentAction } from "@/app/admin/_actions/shipping";
import { isShiprocketConfigured } from "@/lib/server/shiprocket";
import { DEFAULT_PACKAGE, trackingSnapshot } from "@/lib/shipping";
import { formatDate, inr } from "@/lib/format";

export const metadata: Metadata = { title: "Order" };

// Depends on the signed-in session, so it renders per request (no instant-navigation check).
export const instant = false;

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const order = await getOrderAdmin(id);
  if (!order) notFound();
  const a = order.shipping_address;
  const digits = order.phone.replace(/\D/g, "");
  const waNumber = digits.length === 10 ? `91${digits}` : digits;
  const copyableAddress = [
    a.full_name || order.customer_name,
    [a.line1, a.line2].filter(Boolean).join(", "),
    `${a.city}, ${a.state} - ${a.pincode}`,
    `Phone: ${order.phone}`,
  ]
    .filter(Boolean)
    .join("\n");
  const estimatedWeight = Math.round((order.item_count * DEFAULT_PACKAGE.itemWeightKg + DEFAULT_PACKAGE.packagingWeightKg) * 100) / 100;
  const deleteWarning = [
    `Delete order ${order.order_number} permanently? This can't be undone, and the customer will no longer see it.`,
    order.payment_status === "paid" &&
      `This order is PAID (${inr(order.total)}). Deleting does not refund the customer and removes the payment record from here.`,
    order.shiprocket_order_id && "This order is on Shiprocket. Deleting it here does not cancel it there.",
    HOLDS_STOCK.includes(order.status) && "Its items will go back into stock.",
  ]
    .filter(Boolean)
    .join("\n\n");

  return (
    <>
      <TrackingAutoRefresh orderId={order.id} snapshot={trackingSnapshot(order)} action={autoSyncShipmentAction} />
      <PageHeader
        title={`Order ${order.order_number}`}
        description={`Placed ${formatDate(order.created_at, true)}`}
        back={{ href: "/admin/orders", label: "All orders" }}
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <OrderStatusBadge status={order.status} />
            <PaymentStatusBadge status={order.payment_status} method={order.payment_method} />
            <Link
              href={`/admin/orders/${order.id}/receipt`}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#171717] px-4 text-sm font-semibold text-white transition hover:bg-[#8C671A]"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print receipt
            </Link>
          </div>
        }
      />

      <div className="mb-6">
        <OrderProgress status={order.status} placedAt={order.created_at} history={order.history} />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {/* Below xl this wrapper dissolves, so the action cards can sit between its cards (see order-* below). */}
        <div className="contents xl:col-span-2 xl:block xl:space-y-6">
          <Card title={`Items (${order.item_count})`}>
            <OrderBreakdown items={order.items} totals={order} showSku />
          </Card>

          <Card
            title="Customer & delivery"
            actions={<CopyButton value={copyableAddress} label="Copy address" copiedLabel="Address copied" />}
          >
            <dl className="divide-y divide-[#EFE8DD]">
              <DetailRow label="Customer">
                {order.user_id ? (
                  <Link href={`/admin/customers/${order.user_id}`} className="font-semibold text-[#8C671A] hover:underline">
                    {order.customer_name}
                  </Link>
                ) : (
                  <>
                    {order.customer_name} <span className="text-[#171717]/55">(guest checkout)</span>
                  </>
                )}
              </DetailRow>
              <DetailRow label="Phone">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-[#171717]">{order.phone}</span>
                  <a
                    href={`tel:${order.phone}`}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5DEC9] bg-[#FAF7F2] px-2.5 text-sm font-semibold text-[#8C671A] transition hover:border-[#8C671A]"
                  >
                    <Phone className="h-3.5 w-3.5" aria-hidden="true" /> Call
                  </a>
                  <a
                    href={`https://wa.me/${waNumber}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#137333]/25 bg-[#E6F4EA] px-2.5 text-sm font-semibold text-[#0F5B2B] transition hover:bg-[#137333] hover:text-white"
                  >
                    <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" /> WhatsApp
                  </a>
                </div>
              </DetailRow>
              <DetailRow label="Email">
                {order.email ? (
                  <a href={`mailto:${order.email}`} className="inline-flex items-center gap-1.5 text-[#8C671A] hover:underline">
                    <Mail className="h-4 w-4" aria-hidden="true" /> {order.email}
                  </a>
                ) : (
                  "—"
                )}
              </DetailRow>
              <DetailRow label="Ship to">
                {a.full_name}
                <br />
                {a.line1}
                {a.line2 ? `, ${a.line2}` : ""}
                <br />
                {a.city}, {a.state} – {a.pincode}
              </DetailRow>
              {order.customer_notes && <DetailRow label="Customer note">{order.customer_notes}</DetailRow>}
            </dl>
          </Card>

          {/* Kept on the wide side so the two columns end at about the same height. */}
          <div className="order-2 grid grid-cols-1 items-start gap-6 md:grid-cols-2 xl:order-0">
            <Card title="Payment">
              <PaymentForm id={order.id} paymentStatus={order.payment_status} />
              {(order.razorpay_order_id || order.razorpay_payment_id) && (
                <div className="mt-5 space-y-3 border-t border-[#EFE8DD] pt-4">
                  {order.razorpay_order_id && (
                    <div className="rounded-xl border border-[#EFE8DD] bg-[#FDFBF7] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-[#171717]/55">Razorpay Order ID</span>
                        <CopyButton value={order.razorpay_order_id} compact />
                      </div>
                      <p className="mt-1.5 break-all font-mono text-xs text-[#171717] select-all">{order.razorpay_order_id}</p>
                    </div>
                  )}
                  {order.razorpay_payment_id && (
                    <div className="rounded-xl border border-[#EFE8DD] bg-[#FDFBF7] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-[#171717]/55">Razorpay Payment ID</span>
                        <CopyButton value={order.razorpay_payment_id} compact />
                      </div>
                      <p className="mt-1.5 break-all font-mono text-xs text-[#171717] select-all">{order.razorpay_payment_id}</p>
                    </div>
                  )}
                </div>
              )}
            </Card>
            <div className="space-y-6">
              <Card title="Timeline">
                <OrderTimeline history={order.history} showAuthor />
              </Card>
              <Card title="Internal notes">
                <NotesForm id={order.id} notes={order.admin_notes} />
              </Card>
            </div>
          </div>
        </div>

        {/* On phones and tablets these follow "Customer & delivery"; on wide screens they're the right column. */}
        <div className="order-1 space-y-6 xl:order-0">
          <Card title="Fulfilment">
            <StatusForm id={order.id} status={order.status} hasEmail={Boolean(order.email)} />
          </Card>
          <Card title="Shiprocket">
            <ShiprocketPanel
              orderId={order.id}
              status={order.status}
              configured={isShiprocketConfigured()}
              shiprocketOrderId={order.shiprocket_order_id}
              shipmentId={order.shiprocket_shipment_id}
              shipmentStatus={order.shiprocket_status}
              awb={order.tracking_number}
              defaults={{
                weight: estimatedWeight,
                length: DEFAULT_PACKAGE.lengthCm,
                breadth: DEFAULT_PACKAGE.breadthCm,
                height: DEFAULT_PACKAGE.heightCm,
              }}
            >
              {order.tracking_number && (
                <ShipmentTracking
                  courier={order.courier}
                  awb={order.tracking_number}
                  trackingUrl={order.tracking_url}
                  status={order.shiprocket_status}
                  location={order.shiprocket_location}
                  scans={order.shiprocket_scans}
                />
              )}
            </ShiprocketPanel>
          </Card>
          {/* Hand-typed tracking, for orders shipped outside Shiprocket (a sync would overwrite it). */}
          {!order.shiprocket_order_id && (
            <Card title="Shipping & tracking">
              <ShippingForm id={order.id} courier={order.courier} trackingNumber={order.tracking_number} trackingUrl={order.tracking_url} />
            </Card>
          )}
        </div>
      </div>

      <div className="mt-6">
        <Card title="Delete order" description="Removes the order for good. To keep a record of it, set the status to Cancelled instead.">
          <DeleteButton action={deleteOrderAction} id={order.id} confirmText={deleteWarning} label="Delete order" />
        </Card>
      </div>
    </>
  );
}
