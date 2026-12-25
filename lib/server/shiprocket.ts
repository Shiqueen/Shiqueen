import "server-only";
import type { TrackingScan } from "@/lib/shipping";

// Shiprocket API client. There is no static API key: we sign in with the
// dedicated API user and cache the bearer token (valid ~10 days) in memory.

const BASE = "https://apiv2.shiprocket.in/v1/external";
const TIMEOUT_MS = 15000;
const TOKEN_TTL_MS = 9 * 24 * 60 * 60 * 1000;
// Shiprocket blocks accounts after repeated bad logins, so back off after a failure.
const LOGIN_COOLDOWN_MS = 60 * 1000;

/** Message is safe to show to an admin. Never show it to customers. */
export class ShiprocketError extends Error {}
export class ShiprocketAuthError extends ShiprocketError {}

export function isShiprocketConfigured() {
  return Boolean(
    process.env.SHIPROCKET_EMAIL?.trim() && process.env.SHIPROCKET_PASSWORD && process.env.SHIPROCKET_PICKUP_LOCATION?.trim()
  );
}

let token: { value: string; expiresAt: number } | null = null;
let pendingLogin: Promise<string> | null = null;
let loginFailedAt = 0;

type Json = Record<string, unknown>;
const asObject = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown, max = 300) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) : "");

async function request(url: string, init: RequestInit): Promise<{ res: Response; data: Json }> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    console.error("[shiprocket] request failed", (err as Error).message);
    throw new ShiprocketError("Could not reach Shiprocket. Please try again in a minute.");
  }
  const data = asObject(await res.json().catch(() => null));
  return { res, data };
}

async function login(): Promise<string> {
  const email = process.env.SHIPROCKET_EMAIL?.trim();
  const password = process.env.SHIPROCKET_PASSWORD;
  if (!email || !password) throw new ShiprocketAuthError("Shiprocket is not set up on the server.");
  if (Date.now() - loginFailedAt < LOGIN_COOLDOWN_MS) {
    throw new ShiprocketAuthError("Shiprocket sign-in failed a moment ago. Check the API user details and try again in a minute.");
  }
  const { res, data } = await request(`${BASE}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const value = typeof data.token === "string" ? data.token : "";
  if (!res.ok || !value) {
    loginFailedAt = Date.now();
    console.error("[shiprocket] login failed", res.status, text(data.message));
    throw new ShiprocketAuthError(text(data.message) || "Shiprocket sign-in failed. Check the API user email and password.");
  }
  token = { value, expiresAt: Date.now() + TOKEN_TTL_MS };
  return value;
}

function getToken() {
  if (token && Date.now() < token.expiresAt) return Promise.resolve(token.value);
  pendingLogin ??= login().finally(() => {
    pendingLogin = null;
  });
  return pendingLogin;
}

async function api(path: string, init: { method?: string; body?: unknown } = {}, retry = true): Promise<Json> {
  const bearer = await getToken();
  const { res, data } = await request(`${BASE}${path}`, {
    method: init.method ?? "GET",
    headers: { "content-type": "application/json", authorization: `Bearer ${bearer}` },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  // Cached token rejected: sign in again once.
  if (res.status === 401 && retry) {
    token = null;
    return api(path, init, false);
  }
  if (!res.ok) {
    const reason = text(data.message) || (data.errors ? JSON.stringify(data.errors).slice(0, 300) : "");
    console.error("[shiprocket] error", path.split("?")[0], res.status, reason);
    throw new ShiprocketError(reason || `Shiprocket request failed (${res.status}).`);
  }
  return data;
}

export interface ShipmentOrderInput {
  orderNumber: string;
  createdAt: Date;
  customerName: string;
  email: string;
  phone: string;
  address: { line1: string; line2: string; city: string; state: string; pincode: string };
  items: { name: string; sku: string; units: number; sellingPrice: number }[];
  cashOnDelivery: boolean;
  /** Final amount of the order. For COD this is what the courier collects. */
  total: number;
  weightKg: number;
  lengthCm: number;
  breadthCm: number;
  heightCm: number;
}

/** "YYYY-MM-DD HH:mm" in Indian time, whatever time zone the server runs in. */
const indianDateTime = (d: Date) =>
  new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(d);

export async function createShiprocketOrder(input: ShipmentOrderInput) {
  const pickup = process.env.SHIPROCKET_PICKUP_LOCATION?.trim();
  if (!pickup) throw new ShiprocketError("SHIPROCKET_PICKUP_LOCATION is not set on the server.");
  const [firstName, ...rest] = input.customerName.trim().split(/\s+/);

  const data = await api("/orders/create/adhoc", {
    method: "POST",
    body: {
      order_id: input.orderNumber,
      order_date: indianDateTime(input.createdAt),
      pickup_location: pickup,
      billing_customer_name: firstName || "Customer",
      billing_last_name: rest.join(" "),
      billing_address: input.address.line1,
      billing_address_2: input.address.line2,
      billing_city: input.address.city,
      billing_pincode: input.address.pincode,
      billing_state: input.address.state,
      billing_country: "India",
      billing_email: input.email,
      billing_phone: input.phone.replace(/\D/g, "").slice(-10),
      shipping_is_billing: true,
      order_items: input.items.map((i) => ({ name: i.name, sku: i.sku, units: i.units, selling_price: i.sellingPrice })),
      payment_method: input.cashOnDelivery ? "COD" : "Prepaid",
      // Already includes discounts, shipping and fees.
      sub_total: input.total,
      length: input.lengthCm,
      breadth: input.breadthCm,
      height: input.heightCm,
      weight: input.weightKg,
    },
  });

  // Shiprocket can answer 200 without ids when something is wrong (pickup name,
  // KYC, phone, pincode); the reason comes back in `message` or `errors`.
  const shiprocketOrderId = text(data.order_id, 40);
  const shipmentId = text(data.shipment_id, 40);
  if (!shiprocketOrderId || !shipmentId) {
    const reason = text(data.message) || (data.errors ? JSON.stringify(data.errors).slice(0, 300) : "");
    console.error("[shiprocket] order not created", reason);
    throw new ShiprocketError(
      reason
        ? `Shiprocket did not create the order: ${reason}`
        : "Shiprocket did not create the order. Check the pickup location name, phone, pincode and account KYC."
    );
  }
  return { shiprocketOrderId, shipmentId, status: text(data.status, 80) || "NEW" };
}

export async function trackByAwb(awb: string) {
  const data = await api(`/courier/track/awb/${encodeURIComponent(awb)}`);
  const tracking = asObject(data.tracking_data);
  const shipment = asObject(asArray(tracking.shipment_track)[0]);
  const scans = toScans(tracking.shipment_track_activities);
  return {
    status: text(shipment.current_status, 80),
    courier: text(shipment.courier_name, 80),
    location: scans[0]?.location ?? "",
    scans,
  };
}

/** Order-level view: used before an AWB exists, or after a courier is reassigned. */
export async function getShiprocketOrder(shiprocketOrderId: string) {
  const data = await api(`/orders/show/${encodeURIComponent(shiprocketOrderId)}`);
  const order = asObject(data.data);
  // `shipments` is an object for one shipment and an array when split.
  const shipment = asObject(Array.isArray(order.shipments) ? order.shipments[0] : order.shipments);
  return {
    status: text(order.status, 80),
    awb: text(shipment.awb || shipment.awb_code || order.last_mile_awb || order.awb_code || order.awb, 120),
    courier: text(shipment.courier || shipment.courier_name || order.last_mile_courier_name || order.courier_name, 80),
  };
}

/** Normalises scan rows from the tracking API or a webhook; newest first. */
export function toScans(raw: unknown): TrackingScan[] {
  return asArray(raw)
    .slice(0, 200)
    .map((row) => {
      const s = asObject(row);
      const label = text(s["sr-status-label"], 80);
      return {
        date: text(s.date, 40),
        status: (label && label !== "NA" ? label : text(s.status, 80)) || "",
        activity: text(s.activity),
        location: text(s.location, 160),
      };
    })
    .filter((s) => s.activity || s.status)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 100);
}

const PICKUP_PINCODE_TTL_MS = 60 * 60 * 1000;
let pickupCache: { name: string; pincode: string; expiresAt: number } | null = null;

/** Pincode of the configured pickup address, read from Shiprocket so it's only kept in one place. */
async function getPickupPincode() {
  const name = (process.env.SHIPROCKET_PICKUP_LOCATION ?? "").trim();
  if (pickupCache && pickupCache.name === name && Date.now() < pickupCache.expiresAt) return pickupCache.pincode;
  const data = await api("/settings/company/pickup");
  const match = asArray(asObject(data.data).shipping_address)
    .map(asObject)
    .find((a) => text(a.pickup_location).toLowerCase() === name.toLowerCase());
  const pincode = text(match?.pin_code, 10);
  if (!/^\d{6}$/.test(pincode)) throw new ShiprocketError(`No Shiprocket pickup address called "${name}" was found.`);
  pickupCache = { name, pincode, expiresAt: Date.now() + PICKUP_PINCODE_TTL_MS };
  return pincode;
}

export async function checkServiceability(deliveryPincode: string) {
  const params = new URLSearchParams({
    pickup_postcode: await getPickupPincode(),
    delivery_postcode: deliveryPincode,
    weight: String(DEFAULT_CHECK_WEIGHT_KG),
    cod: "0",
  });
  let data: Json;
  try {
    data = await api(`/courier/serviceability/?${params.toString()}`);
  } catch (err) {
    // Shiprocket answers 404 when no courier covers the pincode.
    if (err instanceof ShiprocketError && /no courier|not serviceable|serviceab/i.test(err.message)) {
      return { serviceable: false, codAvailable: false };
    }
    throw err;
  }
  const couriers = asArray(asObject(data.data).available_courier_companies).map(asObject);
  return { serviceable: couriers.length > 0, codAvailable: couriers.some((c) => Number(c.cod) === 1) };
}

const DEFAULT_CHECK_WEIGHT_KG = 0.2;
