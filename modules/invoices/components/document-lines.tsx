"use client";

import { useEffect, useRef } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DocumentDiscountField } from "@/components/ui/document-discount-field";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import { Input } from "@/components/ui/input";
import { formatMoney, formatNumber } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import { cn } from "@/lib/utils";
import type { OrderProfit } from "../order-profit";

/**
 * The order-pane half of a money document: the selected lines and the totals
 * beneath them. Split from `@/components/builder/workspace`, which carries the
 * two-pane frame and the catalogue — those are shared with the stock transfer
 * builder, which moves quantities and has no prices, discounts or tax to show.
 */

// The line shape, identical on the sale and purchase sides.
export type BuilderLine = {
  productId: string;
  description: string;
  quantity: string;
  unitPrice: string;
  discountPct: string;
  taxRate: string;
};

export type LineLabels = {
  quantity: string;
  price: string;
  discount: string;
  tax: string;
  lineTotal: string;
  remove: string;
  noLines: string;
  product: string;
};

/**
 * The selected lines. A table once the PANE is wide enough, where the four numeric inputs line
 * up into columns you can scan down; stacked blocks below it, where a table
 * would only mean sideways scrolling.
 *
 * `lastAdded` scrolls the newest line into view. With the panes side by side you
 * add from the left and the line appears on the right — off-screen once the
 * order is longer than the pane, which would recreate the hunting the split was
 * meant to end.
 */
export function LineList({
  lines,
  lookup,
  onPatch,
  onRemove,
  totalFor,
  warningFor,
  currency,
  locale,
  lastAdded,
  t,
}: {
  lines: BuilderLine[];
  /** Resolves a line to its catalogue identity (ref + label). */
  lookup: (line: BuilderLine) => { ref?: string | null; label: string };
  onPatch: (productId: string, patch: Partial<BuilderLine>) => void;
  onRemove: (productId: string) => void;
  totalFor: (line: BuilderLine) => number;
  /** Sale side only: "over available". */
  warningFor?: (line: BuilderLine) => string | undefined;
  currency: string;
  locale: Locale;
  lastAdded: string | null;
  t: LineLabels;
}) {
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!lastAdded) return;
    scroller.current
      ?.querySelector(`[data-line="${CSS.escape(lastAdded)}"]`)
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [lastAdded]);

  if (lines.length === 0) {
    return (
      <p className="px-4 py-12 text-center text-sm text-muted-foreground">{t.noLines}</p>
    );
  }

  const money = (n: number) => formatMoney(n, currency, locale);

  return (
    <div ref={scroller}>
      {/* A table in a wide pane, whatever the window: beside the catalogue on a
          small laptop its boxes would be one digit wide. */}
      <table className="hidden w-full text-sm @[36rem]/pane:table">
        {/* Opaque, not translucent: rows scroll under it. */}
        <thead className="sticky top-0 z-10 bg-card text-xs text-muted-foreground [&_th]:border-b [&_th]:border-foreground/10">
          <tr>
            <th className="px-3 py-2 text-start font-medium">{t.product}</th>
            <th className="w-20 px-1.5 py-2 text-end font-medium">{t.quantity}</th>
            <th className="w-24 px-1.5 py-2 text-end font-medium">{t.price}</th>
            <th className="w-16 px-1.5 py-2 text-end font-medium">{t.discount}</th>
            <th className="w-16 px-1.5 py-2 text-end font-medium">{t.tax}</th>
            <th className="w-24 px-3 py-2 text-end font-medium">{t.lineTotal}</th>
            <th className="w-9 px-1 py-2" />
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => {
            const id = lookup(line);
            const warn = warningFor?.(line);
            return (
              <tr
                key={line.productId}
                data-line={line.productId}
                className={cn(
                  "border-t border-foreground/5",
                  line.productId === lastAdded && "bg-primary/5",
                )}
              >
                <td className="px-3 py-1.5">
                  <span className="font-mono text-xs text-muted-foreground">{id.ref}</span>{" "}
                  {id.label}
                  {warn && <span className="ms-2 text-xs text-warning">{warn}</span>}
                </td>
                <td className="px-1.5 py-1.5">
                  <NumCell
                    value={line.quantity}
                    invalid={Boolean(warn)}
                    onChange={(v) => onPatch(line.productId, { quantity: v })}
                  />
                </td>
                <td className="px-1.5 py-1.5">
                  <NumCell
                    value={line.unitPrice}
                    onChange={(v) => onPatch(line.productId, { unitPrice: v })}
                  />
                </td>
                <td className="px-1.5 py-1.5">
                  <NumCell
                    value={line.discountPct}
                    onChange={(v) => onPatch(line.productId, { discountPct: v })}
                  />
                </td>
                <td className="px-1.5 py-1.5">
                  <NumCell
                    value={line.taxRate}
                    onChange={(v) => onPatch(line.productId, { taxRate: v })}
                  />
                </td>
                <td className="px-3 py-1.5 text-end tabular-nums">{money(totalFor(line))}</td>
                <td className="px-1 py-1.5 text-end">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t.remove}
                    onClick={() => onRemove(line.productId)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {/* Stacked below sm */}
      <ul className="divide-y divide-foreground/5 @[36rem]/pane:hidden">
        {lines.map((line) => {
          const id = lookup(line);
          const warn = warningFor?.(line);
          return (
            <li
              key={line.productId}
              data-line={line.productId}
              className={cn("px-3 py-2.5", line.productId === lastAdded && "bg-primary/5")}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 text-sm">
                  <span className="font-mono text-xs text-muted-foreground">{id.ref}</span>{" "}
                  {id.label}
                  {warn && <span className="ms-2 text-xs text-warning">{warn}</span>}
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t.remove}
                  onClick={() => onRemove(line.productId)}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
              <div className="mt-1.5 flex flex-wrap items-end gap-x-2 gap-y-1.5">
                <MiniField label={t.quantity}>
                  <NumCell
                    className="w-20"
                    value={line.quantity}
                    invalid={Boolean(warn)}
                    onChange={(v) => onPatch(line.productId, { quantity: v })}
                  />
                </MiniField>
                <MiniField label={t.price}>
                  <NumCell
                    className="w-24"
                    value={line.unitPrice}
                    onChange={(v) => onPatch(line.productId, { unitPrice: v })}
                  />
                </MiniField>
                <MiniField label={t.discount}>
                  <NumCell
                    className="w-16"
                    value={line.discountPct}
                    onChange={(v) => onPatch(line.productId, { discountPct: v })}
                  />
                </MiniField>
                <MiniField label={t.tax}>
                  <NumCell
                    className="w-16"
                    value={line.taxRate}
                    onChange={(v) => onPatch(line.productId, { taxRate: v })}
                  />
                </MiniField>
                <div className="ms-auto text-end">
                  <p className="text-[0.65rem] uppercase text-muted-foreground">{t.lineTotal}</p>
                  <p className="text-sm font-medium tabular-nums">{money(totalFor(line))}</p>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Lines total, the whole-document discount and the grand total — pinned to the
 * bottom of the order pane. It used to sit below the lines and above a full
 * catalogue page, so on any order longer than a screen the number you were
 * working towards was the one thing you could not see.
 */
export function LineTotals({
  gross,
  grand,
  discountPct,
  onDiscountChange,
  currency,
  locale,
  discountError,
  extra,
  t,
}: {
  gross: number;
  grand: number;
  discountPct: string;
  onDiscountChange: (next: string) => void;
  currency: string;
  locale: Locale;
  discountError?: string;
  /** A last row under the total — the sale side's potential profit. */
  extra?: React.ReactNode;
  t: {
    linesTotal: string;
    docDiscount: string;
    docDiscountHint: string;
    docDiscountAmount: string;
    docDiscountTooLarge: string;
    total: string;
  };
}) {
  const money = (n: number) => formatMoney(n, currency, locale);
  const off = gross - grand;

  return (
    <dl className="space-y-2 px-3 py-2.5 text-sm">
      <div className="flex items-baseline justify-between gap-4">
        <dt className="text-muted-foreground">{t.linesTotal}</dt>
        <dd className="tabular-nums">{money(gross)}</dd>
      </div>
      <DocumentDiscountField
        id="doc-discount"
        value={discountPct}
        onValueChange={onDiscountChange}
        gross={gross}
        currency={currency}
        label={t.docDiscount}
        hint={t.docDiscountHint}
        tooLargeLabel={t.docDiscountTooLarge}
        error={discountError}
      />
      {off > 0 && (
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-muted-foreground">{t.docDiscountAmount}</dt>
          <dd className="tabular-nums text-muted-foreground">−{money(off)}</dd>
        </div>
      )}
      <div className="flex items-baseline justify-between gap-4 border-t border-foreground/10 pt-2 text-base font-medium">
        <dt>{t.total}</dt>
        <dd className="tabular-nums">{money(grand)}</dd>
      </div>
      {extra}
    </dl>
  );
}

function NumCell({
  value,
  onChange,
  invalid,
  className,
}: {
  value: string;
  onChange: (next: string) => void;
  invalid?: boolean;
  className?: string;
}) {
  return (
    <Input
      inputMode="decimal"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn("text-end tabular-nums", invalid && "border-warning", className)}
    />
  );
}

function MiniField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="space-y-0.5">
      <span className="block text-[0.65rem] uppercase text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

/**
 * The potential-profit row under a sale's total (modules/invoices/order-profit).
 * Green, or red when the order would sell below cost; "—" with a reason when it
 * cannot be worked out yet.
 */
export function PotentialProfit({
  profit,
  currency,
  locale,
  missingRate,
  t,
}: {
  profit: OrderProfit;
  currency: string;
  locale: Locale;
  /** The order is in a foreign currency with no rate to convert the cost. */
  missingRate: boolean;
  t: { potentialProfit: string; potentialProfitHint: string; profitUncosted: string; profitNoRate: string };
}) {
  const known = !missingRate && profit.marginPct !== null;
  return (
    <div className="space-y-0.5 border-t border-dashed border-foreground/10 pt-2">
      <div className="flex items-baseline justify-between gap-4">
        <dt className="flex items-center gap-1 text-muted-foreground">
          {t.potentialProfit}
          <InfoTooltip label={t.potentialProfit}>{t.potentialProfitHint}</InfoTooltip>
        </dt>
        <dd
          className={cn(
            "tabular-nums font-medium",
            !known ? "text-muted-foreground" : profit.profit < 0 ? "text-destructive" : "text-success",
          )}
        >
          {known ? (
            <>
              {formatMoney(profit.profit, currency, locale)}
              <span className="ms-1.5 text-xs font-normal text-muted-foreground">
                {formatNumber(profit.marginPct!, locale, { maximumFractionDigits: 1 })}%
              </span>
            </>
          ) : (
            "—"
          )}
        </dd>
      </div>
      {missingRate ? (
        <p className="text-end text-xs text-muted-foreground">{t.profitNoRate}</p>
      ) : (
        profit.uncosted > 0 && (
          <p className="text-end text-xs text-warning">
            {t.profitUncosted.replace("{count}", formatNumber(profit.uncosted, locale))}
          </p>
        )
      )}
    </div>
  );
}
