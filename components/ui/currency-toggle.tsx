"use client";

import { useTableUrl } from "@/components/data-table/use-table-url";
import { cn } from "@/lib/utils";

/**
 * Two-chip switch between a document's own currency and the base currency.
 *
 * URL-synced through the same write-path the table controls use (`?cur=base`),
 * so the choice survives a refresh, is shareable as a link, and the page stays
 * a Server Component — this only rewrites the query string, the page does the
 * restating. `replace` because switching the view isn't a navigation step
 * anyone wants to walk back through.
 *
 * Render it only when the document is actually in another currency; on a
 * base-currency document there is nothing to switch to.
 */
export function CurrencyToggle({
  label,
  docCurrency,
  baseCurrency,
  showBase,
}: {
  label: string;
  docCurrency: string;
  baseCurrency: string;
  showBase: boolean;
}) {
  const updateUrl = useTableUrl();

  const options = [
    { code: docCurrency, value: null, active: !showBase },
    { code: baseCurrency, value: "base", active: showBase },
  ];

  return (
    <div className="flex items-center gap-2" role="group" aria-label={label}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="inline-flex rounded-md p-0.5 ring-1 ring-foreground/10">
        {options.map((o) => (
          <button
            key={o.code}
            type="button"
            aria-pressed={o.active}
            onClick={() => updateUrl({ cur: o.value }, { replace: true })}
            className={cn(
              "rounded-[5px] px-2 py-0.5 text-xs font-medium transition-colors",
              o.active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {o.code}
          </button>
        ))}
      </div>
    </div>
  );
}
