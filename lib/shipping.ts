// Shipping helpers shared by client and server. No secrets here.

/** Shiprocket's "New orders" tab, where the admin picks a courier after an order is sent over. */
export const SHIPROCKET_NEW_ORDERS_URL = "https://app.shiprocket.in/seller/orders/new";

export const trackingUrlForAwb = (awb: string) => `https://shiprocket.co/tracking/${encodeURIComponent(awb)}`;

/** Starting values for the parcel form. The admin can change them before sending. */
export const DEFAULT_PACKAGE = {
  itemWeightKg: 0.1,
  packagingWeightKg: 0.1,
  lengthCm: 15,
  breadthCm: 12,
  heightCm: 5,
};

export interface TrackingScan {
  date: string;
  status: string;
  activity: string;
  location: string;
}

const normalize = (status: string) => status.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();

const SHIPPED_STATUSES = new Set(["shipped", "picked up", "in transit", "out for delivery", "reached at destination hub"]);

/**
 * The order status a courier status may move an order to. Matches whole statuses,
 * so "Undelivered" and "RTO Delivered" are never read as "Delivered".
 * Cancellations and returns are left to the admin: they restock items and are final.
 */
export function orderStatusForShipment(status: string): "shipped" | "delivered" | null {
  const s = normalize(status);
  if (s === "delivered") return "delivered";
  if (SHIPPED_STATUSES.has(s)) return "shipped";
  return null;
}

export const isDeliveredShipment = (status: string) => normalize(status) === "delivered";

/** Courier statuses that need a person to look at the order. */
export function isProblemShipment(status: string) {
  return /\b(rto|cancell?ed|cancell?ation|undelivered|lost|damaged|destroyed|disposed)\b/.test(normalize(status));
}

/** "IN TRANSIT" → "In Transit", keeping "RTO" in capitals. */
export function shipmentLabel(status: string) {
  return normalize(status)
    .split(" ")
    .map((w) => (w === "rto" || w === "awb" ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

/** Shiprocket sends local Indian time without a time zone ("2026-05-19 11:59:16"). */
export function formatScanTime(value: string) {
  if (!value) return "";
  const m = value.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/);
  const date = new Date(m ? `${m[1]}T${m[2]}+05:30` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

/** Changes whenever something visible about an order's progress changes. */
export function trackingSnapshot(o: {
  status: string;
  payment_status: string;
  courier: string;
  tracking_number: string;
  shiprocket_order_id: string;
  shiprocket_status: string;
  shiprocket_location: string;
  shiprocket_scans: TrackingScan[];
}) {
  const scans = o.shiprocket_scans ?? [];
  return JSON.stringify([
    o.status,
    o.payment_status,
    o.courier,
    o.tracking_number,
    o.shiprocket_order_id,
    o.shiprocket_status,
    o.shiprocket_location,
    scans.length,
    scans[0]?.date ?? "",
  ]);
}
