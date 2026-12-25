"use server";

import { refresh } from "next/cache";
import { sql } from "@/lib/server/db";
import { requireAdmin } from "@/lib/server/session";
import { isUuid } from "@/lib/server/admin/categories";
import { claimAutoSync, pushOrderToShiprocket, syncOrderFromShiprocket } from "@/lib/server/shipments";
import { isShiprocketConfigured, ShiprocketAuthError, ShiprocketError } from "@/lib/server/shiprocket";
import { loadTrackingSnapshot } from "@/lib/server/admin/orders";
import { ORDER_STATUS_LABEL } from "@/lib/format";
import type { FormState } from "./orders";

const NOT_SET_UP = "Shiprocket isn't set up yet. Add the SHIPROCKET_ values to the server environment.";
const SYNC_BATCH = 30;

const errorMessage = (err: unknown) => {
  if (err instanceof ShiprocketError) return err.message;
  console.error("[admin] shiprocket", err);
  return "Something went wrong. Please try again.";
};

export async function createShipmentAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const id = String(fd.get("id") ?? "");
  if (!isUuid(id)) return { error: "Invalid order." };
  if (!isShiprocketConfigured()) return { error: NOT_SET_UP };

  const num = (key: string, min: number, max: number) => {
    const n = Number(fd.get(key));
    return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 100) / 100 : null;
  };
  const weightKg = num("weight", 0.05, 50);
  const lengthCm = num("length", 0.5, 200);
  const breadthCm = num("breadth", 0.5, 200);
  const heightCm = num("height", 0.5, 200);
  if (weightKg === null) return { error: "Enter a weight between 0.05 and 50 kg." };
  if (lengthCm === null || breadthCm === null || heightCm === null) return { error: "Each parcel side must be between 0.5 and 200 cm." };

  try {
    await pushOrderToShiprocket(id, { weightKg, lengthCm, breadthCm, heightCm });
  } catch (err) {
    return { error: errorMessage(err) };
  }
  refresh();
  return { message: "Order sent to Shiprocket. Now click Ship Now there and pick a courier." };
}

export async function syncShipmentAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const id = String(fd.get("id") ?? "");
  if (!isUuid(id)) return { error: "Invalid order." };
  if (!isShiprocketConfigured()) return { error: NOT_SET_UP };
  try {
    const { changedTo } = await syncOrderFromShiprocket(id);
    refresh();
    return { message: changedTo ? `Synced. Order is now ${ORDER_STATUS_LABEL[changedTo].toLowerCase()}.` : "Status synced from Shiprocket." };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

/** Quiet background check used while an order page is open. */
export async function autoSyncShipmentAction(id: string, seen: string): Promise<void> {
  await requireAdmin();
  if (!isUuid(id)) return;
  if (isShiprocketConfigured() && (await claimAutoSync(id, 60))) {
    await syncOrderFromShiprocket(id).catch(errorMessage);
  }
  const latest = await loadTrackingSnapshot(id);
  if (latest && latest !== seen) refresh();
}

/** Catch-up for missed webhooks: open Shiprocket orders, least recently synced first. */
export async function syncAllShipmentsAction(): Promise<FormState> {
  await requireAdmin();
  if (!isShiprocketConfigured()) return { error: NOT_SET_UP };

  const orders = await sql<{ id: string; order_number: string; total: number }[]>`
    select id, order_number, count(*) over ()::int as total from orders
    where shiprocket_order_id <> '' and status not in ('delivered', 'cancelled', 'returned')
    order by shiprocket_synced_at asc nulls first limit ${SYNC_BATCH}`;
  if (!orders.length) return { message: "No open Shiprocket orders to sync." };

  let synced = 0;
  const failed: string[] = [];
  for (const o of orders) {
    try {
      await syncOrderFromShiprocket(o.id);
      synced += 1;
    } catch (err) {
      if (err instanceof ShiprocketAuthError) return { error: err.message };
      failed.push(`${o.order_number} (${errorMessage(err)})`);
      // Move it to the back of the queue so one broken order can't block the rest.
      await sql`update orders set shiprocket_synced_at = now() where id = ${o.id}`;
    }
    // Shiprocket rate-limits its API.
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  refresh();

  const remaining = orders[0].total - orders.length;
  const summary = `Synced ${synced} order${synced === 1 ? "" : "s"}${remaining > 0 ? `; ${remaining} more left, click again` : ""}.`;
  return failed.length ? { error: `${summary} Failed: ${failed.slice(0, 5).join(", ")}` } : { message: summary };
}
