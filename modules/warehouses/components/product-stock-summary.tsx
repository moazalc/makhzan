"use client";

import { useDict } from "@/components/providers/i18n-provider";
import { Badge } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from "@/components/ui/tooltip";

export type StockBreakdownRow = {
  id: string;
  ref: string;
  name: string;
  quantity: string;
};

// The product-detail stock figure: total on hand, with a hover tooltip breaking
// it down per warehouse ("Main store: 3 remaining"). Low-stock is flagged when a
// configured min threshold exceeds the total across all warehouses.
export function ProductStockSummary({
  total,
  unitLabel,
  minStock,
  breakdown,
}: {
  total: string;
  unitLabel: string;
  minStock: string | null;
  breakdown: StockBreakdownRow[];
}) {
  const t = useDict().warehouses.stock;
  const totalNum = Number(total);
  const isLow = minStock != null && Number(minStock) > totalNum;
  const hasBreakdown = breakdown.length > 0;

  const number = (
    <span
      className={
        "text-2xl font-semibold tabular-nums " +
        (hasBreakdown ? "cursor-default underline decoration-dotted underline-offset-4" : "")
      }
    >
      {total}
      {unitLabel && (
        <span className="ms-1 text-sm font-normal text-muted-foreground">
          {unitLabel}
        </span>
      )}
    </span>
  );

  return (
    <div className="flex items-center gap-3">
      {hasBreakdown ? (
        <TooltipProvider delay={100}>
          <Tooltip>
            <TooltipTrigger render={<span />}>{number}</TooltipTrigger>
            <TooltipContent className="flex flex-col gap-1 text-start">
              {breakdown.map((row) => (
                <span key={row.id} className="whitespace-nowrap">
                  <span className="font-medium">{row.name}:</span>{" "}
                  <span className="tabular-nums">{row.quantity}</span> {t.remaining}
                </span>
              ))}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : (
        number
      )}

      {isLow && <Badge variant="destructive">{t.lowStock}</Badge>}
      {!hasBreakdown && (
        <span className="text-sm text-muted-foreground">{t.notStocked}</span>
      )}
    </div>
  );
}
