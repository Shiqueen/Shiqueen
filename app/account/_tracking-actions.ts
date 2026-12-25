"use server";

import { refresh } from "next/cache";
import { requireUser } from "@/lib/server/session";
import { loadTrackingSnapshot } from "@/lib/server/admin/orders";
import { claimAutoSync, syncOrderFromShiprocket } from "@/lib/server/shipments";
import { isShiprocketConfigured } from "@/lib/server/shiprocket";

/**
 * Polled by the customer's order page. Only the order's owner can trigger it,
 * Shiprocket is asked at most once every 3 minutes per order, and nothing is
 * returned: the page re-renders if something changed.
 */
export async function refreshMyTrackingAction(orderId: string, seen: string): Promise<void> {
  const user = await requireUser();
  const owner = { userId: user.id, email: user.email };
  // Ownership check before anything touches Shiprocket.
  if (!(await loadTrackingSnapshot(orderId, owner))) return;

  if (isShiprocketConfigured() && (await claimAutoSync(orderId, 180))) {
    await syncOrderFromShiprocket(orderId).catch((err) => console.error("[account] tracking sync failed", (err as Error).message));
  }
  const latest = await loadTrackingSnapshot(orderId, owner);
  if (latest && latest !== seen) refresh();
}
