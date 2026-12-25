"use client";

import { useActionState } from "react";
import { RefreshCw } from "lucide-react";
import { Alert, SubmitButton } from "@/components/ui/form";
import { syncAllShipmentsAction } from "@/app/admin/_actions/shipping";
import type { FormState } from "@/app/admin/_actions/orders";

/** Fetches the latest AWB and status for open Shiprocket orders, in case a webhook was missed. */
export default function SyncAllShipmentsButton() {
  const [state, action, pending] = useActionState<FormState>(syncAllShipmentsAction, {});
  return (
    <form action={action} className="flex max-w-md flex-col gap-2 sm:items-end">
      <SubmitButton variant="secondary" pending={pending} pendingText="Syncing…">
        <RefreshCw className="h-4 w-4" aria-hidden="true" /> Sync with Shiprocket
      </SubmitButton>
      {state.error && <Alert tone="error">{state.error}</Alert>}
      {state.message && <Alert tone="success">{state.message}</Alert>}
    </form>
  );
}
