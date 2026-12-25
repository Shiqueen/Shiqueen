"use client";

import { useActionState, useState } from "react";
import { ExternalLink, RefreshCw, Truck } from "lucide-react";
import { Alert, Button, Field, Input, SubmitButton, buttonClass } from "@/components/ui/form";
import { createShipmentAction, syncShipmentAction } from "@/app/admin/_actions/shipping";
import type { FormState } from "@/app/admin/_actions/orders";
import CopyButton from "@/components/admin/CopyButton";
import { SHIPROCKET_NEW_ORDERS_URL, isProblemShipment, shipmentLabel } from "@/lib/shipping";
import { ORDER_STATUS_LABEL, type OrderStatus } from "@/lib/format";

function Feedback({ state }: { state: FormState }) {
  if (state.error) return <Alert tone="error">{state.error}</Alert>;
  if (state.message) return <Alert tone="success">{state.message}</Alert>;
  return null;
}

export default function ShiprocketPanel({
  orderId,
  status,
  configured,
  shiprocketOrderId,
  shipmentId,
  shipmentStatus,
  awb,
  defaults,
  children,
}: {
  orderId: string;
  status: OrderStatus;
  configured: boolean;
  shiprocketOrderId: string;
  shipmentId: string;
  shipmentStatus: string;
  awb: string;
  defaults: { weight: number; length: number; breadth: number; height: number };
  /** Tracking details, rendered on the server. */
  children: React.ReactNode;
}) {
  const [createState, createAction, creating] = useActionState(createShipmentAction, {});
  const [syncState, syncAction, syncing] = useActionState(syncShipmentAction, {});
  const [open, setOpen] = useState(false);
  const closed = status === "cancelled" || status === "returned";

  if (!shiprocketOrderId) {
    if (!configured) {
      return (
        <Alert tone="info">
          Shiprocket isn&apos;t set up yet. Add the SHIPROCKET_ values to the server environment (see <code>.env.example</code>).
        </Alert>
      );
    }
    if (!["pending", "confirmed", "processing"].includes(status)) {
      return <p className="text-base text-[#171717]/70">This order wasn&apos;t sent to Shiprocket.</p>;
    }
    if (!open) {
      return (
        <div className="space-y-4">
          <p className="text-base text-[#171717]/70">Send this order to Shiprocket, then pick a courier and schedule pickup there.</p>
          <Button type="button" className="w-full" onClick={() => setOpen(true)}>
            <Truck className="h-5 w-5" aria-hidden="true" /> Ship via Shiprocket
          </Button>
        </div>
      );
    }
    const fields = [
      { name: "weight", label: "Weight (kg)", value: defaults.weight, min: 0.05, max: 50 },
      { name: "length", label: "Length (cm)", value: defaults.length, min: 0.5, max: 200 },
      { name: "breadth", label: "Breadth (cm)", value: defaults.breadth, min: 0.5, max: 200 },
      { name: "height", label: "Height (cm)", value: defaults.height, min: 0.5, max: 200 },
    ];
    return (
      <form action={createAction} className="space-y-4">
        <input type="hidden" name="id" value={orderId} />
        <Feedback state={createState} />
        <div className="grid grid-cols-2 gap-3">
          {fields.map((f) => (
            <Field key={f.name} label={f.label} htmlFor={f.name}>
              <Input id={f.name} name={f.name} type="number" step="0.01" min={f.min} max={f.max} required defaultValue={f.value} />
            </Field>
          ))}
        </div>
        <p className="text-[15px] text-[#171717]/60">Pre-filled with estimates. Change them to match the packed parcel.</p>
        <div className="flex gap-3">
          <Button type="button" variant="secondary" className="flex-1" disabled={creating} onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <SubmitButton className="flex-1" pending={creating} pendingText="Sending…">
            Send order
          </SubmitButton>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-4">
      <Feedback state={syncState.error || syncState.message ? syncState : createState} />
      {status === "cancelled" && !/cancel/i.test(shipmentStatus) && (
        <Alert tone="error">This order is cancelled here. Cancel it in Shiprocket too.</Alert>
      )}
      {!closed && isProblemShipment(shipmentStatus) && (
        <Alert tone="error">
          Shiprocket reports “{shipmentLabel(shipmentStatus)}”. The order is still {ORDER_STATUS_LABEL[status].toLowerCase()}; check it and
          update the status yourself (cancelled or returned puts items back in stock).
        </Alert>
      )}

      <dl className="space-y-2 rounded-xl border border-[#EFE8DD] bg-[#FDFBF7] p-3 text-[15px]">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-[#171717]/60">Shiprocket order ID</dt>
          <dd className="flex items-center gap-2 font-mono font-semibold">
            {shiprocketOrderId} <CopyButton value={shiprocketOrderId} compact />
          </dd>
        </div>
        {shipmentId && (
          <div className="flex justify-between gap-3">
            <dt className="text-[#171717]/60">Shipment ID</dt>
            <dd className="font-mono">{shipmentId}</dd>
          </div>
        )}
        {shipmentStatus && (
          <div className="flex justify-between gap-3">
            <dt className="text-[#171717]/60">Courier status</dt>
            <dd className="text-right font-semibold">{shipmentLabel(shipmentStatus)}</dd>
          </div>
        )}
      </dl>

      {!awb && !closed && (
        <p className="text-base text-[#171717]/70">
          Next step: open Shiprocket, click <strong>Ship Now</strong> and pick a courier. The AWB and tracking show here automatically.
        </p>
      )}

      {children}

      <div className="flex flex-col gap-3">
        <a href={SHIPROCKET_NEW_ORDERS_URL} target="_blank" rel="noopener noreferrer" className={buttonClass("primary", "md", "w-full")}>
          Open Shiprocket <ExternalLink className="h-4 w-4" aria-hidden="true" />
        </a>
        <form action={syncAction}>
          <input type="hidden" name="id" value={orderId} />
          <SubmitButton variant="secondary" className="w-full" pending={syncing} pendingText="Syncing…">
            <RefreshCw className="h-4 w-4" aria-hidden="true" /> Sync status
          </SubmitButton>
        </form>
      </div>
    </div>
  );
}
