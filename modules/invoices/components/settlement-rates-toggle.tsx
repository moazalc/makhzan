"use client";

import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useTableUrl } from "@/components/data-table/use-table-url";

/**
 * Shows or hides the settlement table's rate and base-value columns (`?rates=1`).
 *
 * Written through the same URL write-path the table controls and the currency
 * toggle use, so the choice survives a reload, is shareable as a link, and the
 * page stays a Server Component — this only rewrites the query string. `replace`
 * because widening a table is not a navigation step anyone wants to walk back
 * through.
 */
export function SettlementRatesToggle({
  label,
  checked,
}: {
  label: string;
  checked: boolean;
}) {
  const updateUrl = useTableUrl();

  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id="settlement-rates"
        checked={checked}
        onCheckedChange={(value) => updateUrl({ rates: value ? "1" : null }, { replace: true })}
      />
      <Label htmlFor="settlement-rates" className="font-normal text-muted-foreground">
        {label}
      </Label>
    </div>
  );
}
