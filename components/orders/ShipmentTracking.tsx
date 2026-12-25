import { ExternalLink, MapPin, Truck } from "lucide-react";
import { Badge } from "@/components/admin/ui";
import { formatScanTime, isDeliveredShipment, isProblemShipment, shipmentLabel, type TrackingScan } from "@/lib/shipping";

/** Courier status, AWB, track link and scan history. Used on admin and customer order pages. */
export default function ShipmentTracking({
  courier,
  awb,
  trackingUrl,
  status,
  location,
  scans,
}: {
  courier: string;
  awb: string;
  trackingUrl: string;
  status: string;
  location: string;
  scans: TrackingScan[];
}) {
  const tone = isDeliveredShipment(status) ? "green" : isProblemShipment(status) ? "red" : awb ? "blue" : "amber";
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[#E5DEC9] bg-[#FBF7EE] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-base font-semibold">
            <Truck className="h-5 w-5 text-[#8C671A]" aria-hidden="true" />
            {awb ? courier || "Courier assigned" : "Preparing your shipment"}
          </span>
          {awb && status && <Badge tone={tone}>{shipmentLabel(status)}</Badge>}
        </div>
        {awb ? (
          <p className="mt-2 text-[15px] text-[#171717]/70">
            AWB: <span className="select-all break-all font-mono font-semibold text-[#171717]">{awb}</span>
          </p>
        ) : (
          <p className="mt-2 text-[15px] text-[#171717]/70">Tracking details will appear here once a courier is assigned.</p>
        )}
        {location && (
          <p className="mt-1.5 flex items-center gap-1.5 text-[15px] text-[#171717]/70">
            <MapPin className="h-4 w-4 shrink-0 text-[#8C671A]" aria-hidden="true" />
            {location}
          </p>
        )}
        {awb && /^https:\/\//i.test(trackingUrl) && (
          <a
            href={trackingUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 inline-flex h-11 items-center gap-2 rounded-xl bg-[#171717] px-5 text-base font-semibold text-white hover:bg-[#8C671A]"
          >
            Track parcel <ExternalLink className="h-4 w-4" aria-hidden="true" />
          </a>
        )}
      </div>

      {scans.length > 0 && (
        <ol className="max-h-96 overflow-y-auto pr-1">
          {scans.map((s, i) => (
            <li key={`${s.date}-${i}`} className="relative flex gap-3.5 pb-5 last:pb-0">
              {i !== scans.length - 1 && <span aria-hidden="true" className="absolute left-[5px] top-4 bottom-0 w-[2px] bg-[#EFE8DD]" />}
              <span
                aria-hidden="true"
                className={`relative z-10 mt-1.5 ml-px h-2.5 w-2.5 shrink-0 rounded-full ${i === 0 ? "bg-[#C59B27] ring-4 ring-[#FBF0D5]" : "bg-[#D9CFB8]"}`}
              />
              <div className="min-w-0">
                <p className={`break-words text-[15px] ${i === 0 ? "font-semibold text-[#171717]" : "text-[#171717]/75"}`}>
                  {s.activity || shipmentLabel(s.status)}
                </p>
                <p className="mt-0.5 text-sm text-[#171717]/55">{[s.location, formatScanTime(s.date)].filter(Boolean).join(" · ")}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
