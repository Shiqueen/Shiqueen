import { Check, CheckCircle2, Package, PackageCheck, Truck, XCircle } from "lucide-react";
import { ORDER_STATUS_LABEL, formatDate, type OrderStatus } from "@/lib/format";

const STEPS = [
  { title: "Order placed", icon: Package, statuses: [] as string[] },
  { title: "Processing", icon: PackageCheck, statuses: ["confirmed", "processing"] },
  { title: "Shipped", icon: Truck, statuses: ["shipped"] },
  { title: "Delivered", icon: CheckCircle2, statuses: ["delivered"] },
];

const STEP_INDEX: Partial<Record<OrderStatus, number>> = { pending: 0, confirmed: 1, processing: 1, shipped: 2, delivered: 3 };

/** Four-step tracker with the time each step was reached. */
export default function OrderProgress({
  status,
  placedAt,
  history,
}: {
  status: OrderStatus;
  placedAt: Date;
  history: { status: string; created_at: Date }[];
}) {
  const current = STEP_INDEX[status];
  if (current === undefined) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-[#F4C7C3] bg-[#FEF3F2] p-5 text-[#912018]">
        <XCircle className="h-6 w-6 shrink-0" aria-hidden="true" />
        <p className="text-lg font-semibold">This order was {ORDER_STATUS_LABEL[status].toLowerCase()}.</p>
      </div>
    );
  }

  // History is newest first; take the first time each step was reached.
  const reachedAt = (statuses: string[]) => history.findLast((h) => statuses.includes(h.status))?.created_at;

  return (
    <ol className="grid grid-cols-4 rounded-2xl border border-[#E9E2D5] bg-white px-2 py-5 sm:px-5">
      {STEPS.map((step, i) => {
        const done = i <= current;
        const Icon = i < current ? Check : step.icon;
        const at = i === 0 ? placedAt : done ? reachedAt(step.statuses) : undefined;
        return (
          <li key={step.title} aria-current={i === current ? "step" : undefined} className="relative flex flex-col items-center gap-2 text-center">
            {i > 0 && (
              <span
                aria-hidden="true"
                className={`absolute right-[calc(50%+22px)] top-[19px] h-[3px] w-[calc(100%-44px)] rounded-full ${done ? "bg-[#C59B27]" : "bg-[#EFE8DD]"}`}
              />
            )}
            <span
              className={`flex h-10 w-10 items-center justify-center rounded-full border-2 ${
                done ? "border-[#8C671A] bg-[#8C671A] text-white" : "border-[#E5DEC9] bg-white text-[#171717]/35"
              } ${i === current ? "ring-4 ring-[#FBF0D5]" : ""}`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className={`text-xs font-semibold sm:text-[15px] ${done ? "text-[#171717]" : "text-[#171717]/45"}`}>{step.title}</span>
            {at && <span className="text-[11px] leading-tight text-[#171717]/55 sm:text-sm">{formatDate(at)}</span>}
          </li>
        );
      })}
    </ol>
  );
}
