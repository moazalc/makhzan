"use client";

import type { RefObject } from "react";
import { Info, Plus } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Locale } from "@/lib/i18n/config";
import { cn } from "@/lib/utils";
import {
  CatalogueBody,
  CatalogueEmpty,
  CatalogueHead,
  CataloguePager,
  CatalogueRow,
  CatalogueSearch,
  CatalogueTable,
  NAME_CELL,
  Panel,
  PHONE_HIDDEN,
  PhoneLine,
  PRICE_COL,
  QTY_COL,
  SecondaryLine,
  WIDE_COL,
} from "@/components/builder/workspace";
import { PriceHistoryTooltip } from "./price-history-tooltip";
import type { CatalogueProduct, useCatalogue } from "./use-catalogue";

/** The price a tap adds the part at: a sale has two, a purchase its average cost. */
export type Tier = "retail" | "bulk" | "cost";

/** The left pane of every document: find a part, say how many (nothing typed is one), tap a price. */
export function CataloguePanel({
  catalogue,
  buying,
  pageSize,
  locale,
  searchRef,
  hint,
  enabled,
  stockLabel,
  stockOf,
  priceLabel,
  draft,
  onDraft,
  onAdd,
  isOn,
}: {
  catalogue: ReturnType<typeof useCatalogue>;
  buying: boolean;
  pageSize: number;
  locale: Locale;
  searchRef: RefObject<HTMLInputElement | null>;
  hint: React.ReactNode;
  /** False until a customer or supplier is chosen. */
  enabled: boolean;
  stockLabel: string;
  stockOf: (p: CatalogueProduct) => { quantity: number; tone: string };
  priceLabel: (p: CatalogueProduct, tier: Tier) => string;
  draft: Record<string, string>;
  onDraft: (productId: string, quantity: string) => void;
  /** No tier: the part's usual price, or the one its line already has. */
  onAdd: (productId: string, tier?: Tier) => void;
  isOn: (productId: string) => boolean;
}) {
  const dict = useDict();
  const sale = dict.invoices.form;
  const t = buying ? dict.purchases.form : sale;
  const pc = dict.products.columns;
  const unitLabel = (u: string) => (dict.products.unit as Record<string, string>)[u] ?? "";
  const main: Tier = buying ? "cost" : "retail";
  const mainTitle = buying ? dict.purchases.form.addAtCost : sale.addAtRetail;

  return (
    <Panel
      title={t.catalogue}
      meta={hint}
      toolbar={
        <CatalogueSearch
          inputRef={searchRef}
          value={catalogue.q}
          onValueChange={catalogue.setQ}
          placeholder={t.searchPlaceholder}
          loading={catalogue.loading}
        />
      }
      footer={
        <CataloguePager
          page={catalogue.page}
          pageCount={Math.max(1, Math.ceil(catalogue.total / pageSize))}
          total={catalogue.total}
          loading={catalogue.loading}
          onPage={catalogue.setPage}
          labels={{ prev: t.prev, next: t.next }}
        />
      }
    >
      <CatalogueTable>
        <CatalogueHead>
          <th className={cn(PHONE_HIDDEN, "w-20 text-start")}>{pc.ref}</th>
          <th className="text-start">{pc.label}</th>
          <th className={cn(WIDE_COL, "text-start")}>{pc.alternativeNumber}</th>
          <th className={cn(WIDE_COL, "text-start")}>{pc.oemNumber}</th>
          <th className={cn(WIDE_COL, "text-start")}>{pc.manufacturer}</th>
          <th className={cn(WIDE_COL, "text-start")}>{pc.carName}</th>
          <th className={cn(PRICE_COL, "text-end")}>{buying ? t.price : pc.retailPrice}</th>
          {!buying && <th className={cn(PHONE_HIDDEN, "w-20 text-end")}>{sale.bulk}</th>}
          <th className={cn(PHONE_HIDDEN, "w-24 text-end")}>{stockLabel}</th>
          <th className={cn(QTY_COL, "text-end")}>{t.quantity}</th>
          <th className="w-10" />
        </CatalogueHead>
        <CatalogueBody>
          {catalogue.products.length === 0 ? (
            <CatalogueEmpty colSpan={11}>{dict.dataTable.empty}</CatalogueEmpty>
          ) : (
            catalogue.products.map((p) => {
              const qty = draft[p.id] ?? "";
              const invalid = qty !== "" && !(Number(qty) > 0);
              const disabled = !enabled || invalid;
              const stock = stockOf(p);
              return (
                <CatalogueRow key={p.id} selected={isOn(p.id)}>
                  <td className={cn(PHONE_HIDDEN, "font-mono text-xs text-muted-foreground")}>{p.ref}</td>
                  <td className={NAME_CELL}>
                    <span className="block truncate" title={p.label}>
                      {p.label}
                    </span>
                    <SecondaryLine values={[p.alternativeNumber, p.oemNumber, p.manufacturer, p.carName]} />
                    <PhoneLine>
                      <span className="font-mono">{p.ref}</span>
                      {!buying && (
                        <PriceButton disabled={disabled} title={sale.addAtBulk} onClick={() => onAdd(p.id, "bulk")}>
                          {sale.bulk} {priceLabel(p, "bulk")}
                        </PriceButton>
                      )}
                      <span className={stock.tone}>
                        {stockLabel} {stock.quantity} {unitLabel(p.unit)}
                      </span>
                    </PhoneLine>
                  </td>
                  <td className={cn(WIDE_COL, "font-mono text-xs text-muted-foreground")}><bdi dir="ltr">{p.alternativeNumber ?? "—"}</bdi></td>
                  <td className={cn(WIDE_COL, "font-mono text-xs text-muted-foreground")}><bdi dir="ltr">{p.oemNumber ?? "—"}</bdi></td>
                  <td className={cn(WIDE_COL, "text-muted-foreground")}>{p.manufacturer ?? "—"}</td>
                  <td className={cn(WIDE_COL, "text-muted-foreground")}>{p.carName ?? "—"}</td>
                  {/* The figure on the button is the figure the tap puts on the line. */}
                  <td className="text-end tabular-nums">
                    <span className="inline-flex items-center justify-end gap-1">
                      <PriceButton disabled={disabled} title={mainTitle} onClick={() => onAdd(p.id, main)}>
                        {priceLabel(p, main)}
                      </PriceButton>
                      <PriceHistoryTooltip
                        entries={catalogue.historyOf(p.id)}
                        locale={locale}
                        labels={{ trigger: t.priceHistoryInfo, title: t.priceHistoryTitle, empty: t.noPriceHistory, was: t.priceWas }}
                        hrefFor={(id) => (buying ? `/invoices/purchases/${id}` : `/invoices/${id}`)}
                      />
                    </span>
                  </td>
                  {!buying && (
                    <td className={cn(PHONE_HIDDEN, "text-end tabular-nums text-muted-foreground")}>
                      <PriceButton disabled={disabled} title={sale.addAtBulk} onClick={() => onAdd(p.id, "bulk")}>
                        {priceLabel(p, "bulk")}
                      </PriceButton>
                    </td>
                  )}
                  <td className={cn(PHONE_HIDDEN, "text-end tabular-nums")}>
                    <span className="inline-flex items-center justify-end gap-1">
                      <span className={cn("font-medium", stock.tone)}>
                        {stock.quantity} <span className="text-xs text-muted-foreground">{unitLabel(p.unit)}</span>
                      </span>
                      <StockTooltip p={p} unit={unitLabel(p.unit)} withReservations={!buying} />
                    </span>
                  </td>
                  <td>
                    <Input
                      inputMode="decimal"
                      value={qty}
                      placeholder="1"
                      disabled={!enabled}
                      aria-label={t.quantity}
                      aria-invalid={invalid}
                      onChange={(e) => onDraft(p.id, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter") return;
                        e.preventDefault();
                        if (!disabled) onAdd(p.id);
                      }}
                      className={cn("text-end tabular-nums", invalid && "border-destructive")}
                    />
                  </td>
                  <td className="text-end">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      aria-label={t.add}
                      disabled={disabled}
                      onClick={() => onAdd(p.id)}
                    >
                      <Plus className="size-4" />
                    </Button>
                  </td>
                </CatalogueRow>
              );
            })
          )}
        </CatalogueBody>
      </CatalogueTable>
    </Panel>
  );
}

/** Where the stock is, and on a sale who it is held for. */
function StockTooltip({ p, unit, withReservations }: { p: CatalogueProduct; unit: string; withReservations: boolean }) {
  const t = useDict().invoices.form;
  return (
    <Tooltip>
      <TooltipTrigger
        type="button"
        aria-label={t.availabilityInfo}
        className="text-muted-foreground hover:text-foreground"
      >
        <Info className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent className="max-w-72 flex-col items-start gap-2 text-start">
        <div className="space-y-0.5">
          <p className="font-medium">
            {t.inStock}: {p.onHand} {unit}
          </p>
          {p.warehouses.length > 0 ? (
            <ul className="space-y-0.5 text-background/80">
              {p.warehouses.map((w) => (
                <li key={w.name} className="tabular-nums">
                  {w.name}: {w.quantity} {unit}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-background/70">{t.noStock}</p>
          )}
        </div>
        {withReservations && p.reservations.length > 0 && (
          <div className="space-y-0.5 border-t border-background/20 pt-1.5">
            <p className="font-medium">
              {t.reservedTitle}: {p.reserved} {unit}
            </p>
            <ul className="space-y-0.5 text-background/80">
              {p.reservations.map((r) => (
                <li key={r.orderId} className="tabular-nums">
                  {r.quantity} — {r.customerName} <span className="font-mono">({r.orderRef})</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </TooltipContent>
    </Tooltip>
  );
}

/** A price that is also the button which adds the part at it. */
function PriceButton({
  disabled,
  title,
  onClick,
  children,
}: {
  disabled: boolean;
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      onClick={onClick}
      className="rounded px-1 underline decoration-dotted underline-offset-4 hover:bg-muted disabled:cursor-not-allowed disabled:no-underline disabled:opacity-60"
    >
      {children}
    </button>
  );
}
