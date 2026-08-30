import { InfoTooltip } from "@/components/ui/info-tooltip";
import { cn } from "@/lib/utils";
import type { Locale } from "@/lib/i18n/config";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { ProductAvailability } from "../availability";

// The Available figure and its ⓘ, as the order picker shows it — one number
// that answers "can I sell this today", with the warehouse-by-warehouse
// breakdown a step behind an icon rather than in four more columns.
//
// A Server Component: the only interactive part is InfoTooltip, which carries
// its own provider. Being a <button>, the ⓘ is also what stops a click on it
// from opening the product's page (components/data-table/data-table-row.tsx
// bails out on anything interactive).

export function AvailabilityCell({
  availability,
  unit,
  locale,
}: {
  availability: ProductAvailability;
  unit: keyof typeof en.products.unit;
  locale: Locale;
}) {
  const dict = locale === "ar" ? ar : en;
  const t = dict.products.availability;
  const unitLabel = dict.products.unit[unit] ?? unit;
  const available = Number(availability.available);
  const reserved = availability.reservations.length > 0;

  return (
    <span className="inline-flex items-center justify-end gap-1">
      <span
        className={cn(
          "font-medium",
          reserved
            ? "text-blue-600 dark:text-blue-500" // some stock is spoken for
            : available <= 0
              ? "text-destructive" // nothing available
              : "text-success",
        )}
      >
        {availability.available}{" "}
        <span className="text-xs text-muted-foreground">{unitLabel}</span>
      </span>
      <InfoTooltip label={t.info}>
        <div className="space-y-0.5">
          <p className="font-medium">
            {t.inStock}: {availability.onHand} {unitLabel}
          </p>
          {availability.warehouses.length > 0 ? (
            <ul className="space-y-0.5 text-background/80">
              {availability.warehouses.map((w) => (
                <li key={w.id} className="tabular-nums">
                  {w.name}: {w.quantity} {unitLabel}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-background/70">{t.noStock}</p>
          )}
        </div>
        {reserved && (
          <div className="space-y-0.5 border-t border-background/20 pt-1.5">
            <p className="font-medium">
              {t.reserved}: {availability.reserved} {unitLabel}
            </p>
            <ul className="space-y-0.5 text-background/80">
              {availability.reservations.map((r) => (
                <li key={r.orderId} className="tabular-nums">
                  {r.quantity} — {r.customerName}{" "}
                  <span className="font-mono">({r.orderRef})</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </InfoTooltip>
    </span>
  );
}
