"use server";

import { refresh, updateTag } from "next/cache";
import { sql } from "@/lib/server/db";
import { requireAdmin } from "@/lib/server/session";
import { CONTENT_TAG } from "@/lib/server/content";
import { sendTestOrderAlert } from "@/lib/server/email";
import { DEFAULT_SETTINGS, type StoreSettings } from "@/lib/settings-defaults";

export interface FormState {
  error?: string;
  message?: string;
}

const str = (fd: FormData, key: string, max = 200) => String(fd.get(key) ?? "").trim().slice(0, max);
const nonNegInt = (fd: FormData, key: string) => {
  const n = Math.floor(Number(str(fd, key, 12) || 0));
  return Number.isFinite(n) && n >= 0 ? n : NaN;
};
const on = (fd: FormData, key: string) => fd.get(key) === "on";

const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const LABELS: Partial<Record<keyof StoreSettings, string>> = {
  prepaid_discount_percent: "online payment discount",
  gift_wrap_price: "gift wrap price",
  shipping_fee: "shipping fee",
  free_shipping_threshold: "free shipping amount",
  low_stock_threshold: "low-stock warning",
  online_fee: "online payment charge",
  cod_fee: "COD charge",
  cod_max_order: "COD order limit",
};

export async function saveSettingsAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();

  const next: StoreSettings = {
    store_name: str(fd, "store_name", 80) || DEFAULT_SETTINGS.store_name,
    support_email: str(fd, "support_email", 200),
    support_phone: str(fd, "support_phone", 20),
    order_notification_email: str(fd, "order_notification_email", 200),
    low_stock_threshold: nonNegInt(fd, "low_stock_threshold"),

    gift_wrap_price: nonNegInt(fd, "gift_wrap_price"),
    shipping_fee: nonNegInt(fd, "shipping_fee"),
    free_shipping_threshold: nonNegInt(fd, "free_shipping_threshold"),

    online_enabled: on(fd, "online_enabled"),
    online_label: str(fd, "online_label", 80) || DEFAULT_SETTINGS.online_label,
    online_description: str(fd, "online_description", 200),
    online_fee: nonNegInt(fd, "online_fee"),
    prepaid_discount_percent: nonNegInt(fd, "prepaid_discount_percent"),
    online_instructions: str(fd, "online_instructions", 1000),

    cod_enabled: on(fd, "cod_enabled"),
    cod_label: str(fd, "cod_label", 80) || DEFAULT_SETTINGS.cod_label,
    cod_description: str(fd, "cod_description", 200),
    cod_fee: nonNegInt(fd, "cod_fee"),
    cod_max_order: nonNegInt(fd, "cod_max_order"),

    reviews_enabled: on(fd, "reviews_enabled"),
    reviews_require_approval: on(fd, "reviews_require_approval"),
    reviews_buyers_only: on(fd, "reviews_buyers_only"),
  };

  for (const [k, v] of Object.entries(next)) {
    if (typeof v === "number" && !Number.isFinite(v)) {
      return { error: `Please enter a valid number for ${LABELS[k as keyof StoreSettings] ?? k.replace(/_/g, " ")}.` };
    }
  }
  if (!next.online_enabled && !next.cod_enabled) return { error: "Keep at least one payment method switched on, or customers can't check out." };
  if (next.prepaid_discount_percent > 90) return { error: "The online payment discount can't be more than 90%." };
  if (next.support_email && !emailRe.test(next.support_email)) return { error: "Support email isn't valid." };
  if (next.order_notification_email && !emailRe.test(next.order_notification_email)) return { error: "Order notification email isn't valid." };

  await sql.begin(async (tx) => {
    for (const [key, value] of Object.entries(next)) {
      await tx`insert into settings (key, value, updated_at) values (${key}, ${tx.json(value as never)}, now())
               on conflict (key) do update set value = excluded.value, updated_at = now()`;
    }
  });
  updateTag(CONTENT_TAG);
  refresh();
  return { message: "Settings saved." };
}

/** Sends a sample new-order alert to the address typed in the form (it needn't be saved yet). */
export async function sendTestOrderAlertAction(rawEmail: string): Promise<FormState> {
  await requireAdmin();

  const email = String(rawEmail ?? "").trim().slice(0, 200);
  if (!emailRe.test(email)) return { error: "Enter a valid email address first." };

  const result = await sendTestOrderAlert(email);
  if (result.ok) return { message: `Test email sent to ${email}. Check your inbox and spam folder.` };

  switch (result.reason) {
    case "not_configured":
      return { error: "Email isn't set up: BREVO_API_KEY is missing on the server." };
    case "ip_blocked":
      return { error: `Brevo blocked this server's IP address. Allow it in Brevo → Security → Authorised IPs. Brevo said: ${result.detail}` };
    case "network":
      return { error: "Couldn't reach Brevo. Please try again in a moment." };
    default:
      return { error: `Brevo rejected the email: ${result.detail}` };
  }
}
