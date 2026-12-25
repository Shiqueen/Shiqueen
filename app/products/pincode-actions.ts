"use server";

import { checkServiceability, isShiprocketConfigured } from "@/lib/server/shiprocket";

export type PincodeResult = { result: "serviceable"; cod: boolean } | { result: "unserviceable" } | { result: "unknown" };

const CACHE_MS = 60 * 60 * 1000;
const MAX_CACHE = 2000;
const MAX_LOOKUPS_PER_MINUTE = 60;

const cache = new Map<string, { value: PincodeResult; expiresAt: number }>();
let windowStart = 0;
let lookups = 0;

/**
 * Public: used by the product page. Returns only whether a pincode can be
 * delivered to. Cached and capped (per server instance) so it can't be used to
 * burn through the Shiprocket API limit. "unknown" lets the page fall back to
 * its standard delivery estimate.
 */
export async function checkPincodeAction(pincode: string): Promise<PincodeResult> {
  const pin = String(pincode ?? "").trim();
  if (!/^[1-9]\d{5}$/.test(pin)) return { result: "unknown" };
  if (!isShiprocketConfigured()) return { result: "unknown" };

  const now = Date.now();
  const hit = cache.get(pin);
  if (hit && hit.expiresAt > now) return hit.value;

  if (now - windowStart > 60_000) {
    windowStart = now;
    lookups = 0;
  }
  if (++lookups > MAX_LOOKUPS_PER_MINUTE) return { result: "unknown" };

  try {
    const { serviceable, codAvailable } = await checkServiceability(pin);
    const value: PincodeResult = serviceable ? { result: "serviceable", cod: codAvailable } : { result: "unserviceable" };
    if (cache.size >= MAX_CACHE) cache.clear();
    cache.set(pin, { value, expiresAt: now + CACHE_MS });
    return value;
  } catch (err) {
    console.error("[pincode] serviceability check failed", (err as Error).message);
    return { result: "unknown" };
  }
}
