"use client";

import { useActionState, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Download, FileSpreadsheet, FileText, Search } from "lucide-react";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Banner } from "@/components/ui/banner";
import { ErrorBanner } from "@/components/ui/error-banner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  TABLE,
  TABLE_FRAME,
  TABLE_HEAD,
  TD,
  TD_EMPTY,
  TH,
  TR,
} from "@/components/data-table/table-chrome";
import { DataTablePagination } from "@/components/data-table/data-table-pagination";
import { DEFAULT_PAGE_SIZES, pageCount as computePageCount } from "@/lib/list-params";
import { formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Locale } from "@/lib/i18n/config";
import { repriceAction, type RepriceFormState } from "../actions";
import type { RepriceRow, SkipReason } from "../reprice";
import { rowChange, type TierChange } from "../reprice-changes";

// ---------------------------------------------------------------------------
// The review screen — pricing a shipment, and the general version of it.
//
// One component serves both because they are the same act: look at what a cost
// change implies, adjust, apply. The shipment tab is this table with its rows
// pre-filtered to what a container brought in; making them two components is
// how the two quietly stop agreeing.
//
// Margin and price are both editable, and each writes the other. Typing 30 into
// the margin fills the price in; typing the price you actually want fills the
// margin in. Neither is the "real" field — they are one decision with two ways
// in, which is the same reciprocity the product form uses.
//
// Nothing is written until Apply. That is what puts a human between a
// fat-fingered exchange rate on a purchase and a wrong price at the counter.
// ---------------------------------------------------------------------------

/** Mirrors priceFromMargin() in USD: cost x (1 + pct/100), rounded to the cent. */
function priceFromMargin(cost: number, marginPct: number): string {
  return String(Math.round(cost * (1 + marginPct / 100) * 100) / 100);
}

/** Mirrors marginFromPrice(), to the three decimals the column holds. */
function marginFromPrice(cost: number, price: number): string {
  return String(Number((((price - cost) / cost) * 100).toFixed(3)));
}

const num = (v: string): number | null => {
  const t = v.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

/** Both tiers of one row, as the boxes currently read. */
type Draft = {
  bulkMargin: string;
  retailMargin: string;
  bulkPrice: string;
  retailPrice: string;
};

/** Prices and costs on this screen are USD (Phase 1c, Decision 10). */
const PRICING_CURRENCY = "USD";

type Tier = "bulk" | "retail";
const MARGIN_KEY = { bulk: "bulkMargin", retail: "retailMargin" } as const;
const PRICE_KEY = { bulk: "bulkPrice", retail: "retailPrice" } as const;

/**
 * A row opens showing what Apply would do: the margin in force, and the price
 * that margin produces. Not the CURRENT price — the point of the screen is the
 * change, and the current figure is one line below the box.
 */
function seed(row: RepriceRow): Draft {
  const cost = Number(row.costPriceUsd);
  const priced = row.costPriceUsd != null && Number.isFinite(cost) && cost > 0;
  const price = (margin: string) => {
    const m = num(margin);
    return priced && m != null ? priceFromMargin(cost, m) : "";
  };
  return {
    bulkMargin: row.bulkMarginPct,
    retailMargin: row.retailMarginPct,
    bulkPrice: price(row.bulkMarginPct),
    retailPrice: price(row.retailMarginPct),
  };
}

export function RepriceTable({
  rows,
  locale,
  baseCurrency,
  /** Shipment context: shows what the container cost, split by import uplift. */
  showShipmentCosts = false,
  exportName = "pricing",
  /**
   * Render the "nothing changes until you apply" banner here. Off when the
   * PAGE renders it instead.
   */
  showHint = true,
}: {
  rows: RepriceRow[];
  locale: Locale;
  baseCurrency: string;
  showShipmentCosts?: boolean;
  exportName?: string;
  showHint?: boolean;
}) {
  const dict = useDict();
  const t = dict.products.pricing;
  const purchaseCurrency = rows.find((r) => r.purchaseCurrency)?.purchaseCurrency ?? baseCurrency;
  const [state, formAction, pending] = useActionState<RepriceFormState, FormData>(
    repriceAction,
    {},
  );

  const [draft, setDraft] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(rows.map((r) => [r.productId, seed(r)])),
  );

  // --- What Apply would change, across EVERY loaded row ----------------------
  // Not just the page on screen and not just what the search box shows: this
  // is the set that gets submitted, so it is the set that gets counted.
  const changes = useMemo(
    () => new Map(rows.map((r) => [r.productId, rowChange(r, draft[r.productId] ?? seed(r))])),
    [rows, draft],
  );
  const changing = useMemo(
    () => rows.filter((r) => changes.get(r.productId)?.changed),
    [rows, changes],
  );
  const ups = changing.filter((r) => changes.get(r.productId)?.direction === "up").length;
  const downs = changing.filter((r) => changes.get(r.productId)?.direction === "down").length;

  const [q, setQ] = useState("");
  const [onlyChanges, setOnlyChanges] = useState(false);
  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (!onlyChanges || changes.get(r.productId)?.changed) &&
        (!term ||
          [
            r.ref,
            r.label,
            r.labelEn,
            r.alternativeNumber,
            r.oemNumber,
            r.manufacturer,
            r.manufacturerEn,
          ].some((v) => v?.toLowerCase().includes(term))),
    );
  }, [rows, q, onlyChanges, changes]);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const pageCount = computePageCount(visible.length, pageSize);

  const currentPage = Math.min(page, pageCount);
  const paged = useMemo(
    () => visible.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [visible, currentPage, pageSize],
  );

  const costOf = (row: RepriceRow) => {
    const c = Number(row.costPriceUsd);
    return row.costPriceUsd != null && Number.isFinite(c) && c > 0 ? c : null;
  };

  /** Edit a margin → the price follows. */
  const setMargin = (row: RepriceRow, tier: Tier, value: string) =>
    setDraft((prev) => {
      const d = prev[row.productId];
      const cost = costOf(row);
      const m = num(value);
      return {
        ...prev,
        [row.productId]: {
          ...d,
          [MARGIN_KEY[tier]]: value,
          ...(cost != null && m != null ? { [PRICE_KEY[tier]]: priceFromMargin(cost, m) } : {}),
        },
      };
    });

  /** Edit a price → the margin follows. The other direction, same decision. */
  const setPrice = (row: RepriceRow, tier: Tier, value: string) =>
    setDraft((prev) => {
      const d = prev[row.productId];
      const cost = costOf(row);
      const p = num(value);
      return {
        ...prev,
        [row.productId]: {
          ...d,
          [PRICE_KEY[tier]]: value,
          ...(cost != null && p != null ? { [MARGIN_KEY[tier]]: marginFromPrice(cost, p) } : {}),
        },
      };
    });

  // "All shown" means what the search box leaves on screen — the rows the
  // reader can see the box applying to — never rows it has filtered away.
  const setAllMargins = (tier: Tier, value: string) =>
    setDraft((prev) => {
      const next = { ...prev };
      for (const row of visible) {
        if (row.skip != null) continue;
        const cost = costOf(row);
        const m = num(value);
        next[row.productId] = {
          ...next[row.productId],
          [MARGIN_KEY[tier]]: value,
          ...(cost != null && m != null ? { [PRICE_KEY[tier]]: priceFromMargin(cost, m) } : {}),
        };
      }
      return next;
    });
  const editableShown = visible.some((r) => r.skip == null);

  // Only the rows that change. Everything else is left exactly as it is —
  // including its stored margin, which submitting an untouched row used to
  // overwrite with whatever the screen had inferred.
  const payload = JSON.stringify({
    items: changing.map((r) => ({
      productId: r.productId,
      bulkMarginPct: draft[r.productId]?.bulkMargin ?? "",
      retailMarginPct: draft[r.productId]?.retailMargin ?? "",
    })),
  });

  const fill = (s: string, row: RepriceRow) =>
    s.replaceAll("{currency}", row.currency);
  const skipLabel = (row: RepriceRow, reason: SkipReason) => fill(t.skip[reason], row);
  const count = (n: number) => formatNumber(n, locale, { maximumFractionDigits: 0 });

  // Costs and suggested prices are USD. A product's CURRENT price is in its own
  // list currency (LYD until it is first repriced), so it is formatted per row.
  const usd = (v: string | null) => (v == null ? "—" : formatMoney(v, PRICING_CURRENCY, locale));
  const own = (row: RepriceRow) => (v: string | null) =>
    v == null ? "—" : formatMoney(v, row.currency, locale);
  const brand = (row: RepriceRow) =>
    (locale === "en" ? (row.manufacturerEn ?? row.manufacturer) : row.manufacturer) ?? null;

  const columnCount = 4 + (showShipmentCosts ? 3 : 0);

  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">{t.noCandidates}</p>;
  }

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="payload" value={payload} />

      {showHint && <Banner tone="caution">{t.hints.apply}</Banner>}

      {state.error && (
        <ErrorBanner>
          {(dict.invoices.errors as Record<string, string>)[state.error] ?? state.error}
        </ErrorBanner>
      )}
      {state.result && (
        <Banner tone={state.result.updated > 0 ? "success" : "info"}>
          {(state.result.updated > 0 ? t.applied : t.appliedNone).replace(
            "{n}",
            String(state.result.updated),
          )}
          {state.result.skipped > 0 &&
            ` ${t.skippedSome.replace("{n}", String(state.result.skipped))}`}
        </Banner>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="relative min-w-52 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder={t.searchPlaceholder}
            className="ps-9"
            autoComplete="off"
          />
        </div>

        {/* Set-the-whole-column, because a container is thousands of parts and
            most of them share a margin: one box, then fix the exceptions. */}
        {editableShown && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-muted/40 px-3 py-1.5">
            <span className="text-sm whitespace-nowrap text-muted-foreground">{t.applyAll}</span>
            {(["bulk", "retail"] as const).map((tier) => (
              <div key={tier} className="flex items-center gap-2">
                <Label htmlFor={`all-${tier}`} className="text-xs whitespace-nowrap">
                  {t.columns[tier]}
                </Label>
                <Input
                  id={`all-${tier}`}
                  inputMode="decimal"
                  className="h-8 w-20 text-end tabular-nums"
                  onChange={(e) => setAllMargins(tier, e.target.value)}
                />
                <span className="text-xs text-muted-foreground">%</span>
              </div>
            ))}
          </div>
        )}

        <div className="ms-auto">
          <ExportMenu
            rows={visible}
            draft={draft}
            showShipmentCosts={showShipmentCosts}
            fileName={exportName}
            baseCurrency={baseCurrency}
          />
        </div>
      </div>

      <div className={TABLE_FRAME}>
        <table className={TABLE}>
          <thead className={TABLE_HEAD}>
            <tr>
              <th className={TH}>{t.columns.product}</th>
              {showShipmentCosts && (
                <>
                  <th className={cn(TH, "text-end")}>{t.columns.quantity}</th>
                  {/* The purchase price is the only column NOT in base — it is
                      what the vendor invoiced, in the currency they invoiced it
                      in, so its heading carries its code. */}
                  <th className={cn(TH, "text-end")}>
                    <ColHeader label={t.columns.purchasePrice} currency={purchaseCurrency} />
                  </th>
                  <th className={cn(TH, "text-end")}>
                    <ColHeader label={t.columns.landedCost} currency={PRICING_CURRENCY} />
                  </th>
                </>
              )}
              <th className={cn(TH, "text-end")}>
                <ColHeader label={t.columns.averageCost} currency={PRICING_CURRENCY} />
              </th>
              <th className={cn(TH, "text-end")}>
                <ColHeader label={t.columns.bulk} currency={`${t.columns.margin} → ${PRICING_CURRENCY}`} />
              </th>
              <th className={cn(TH, "text-end")}>
                <ColHeader label={t.columns.retail} currency={`${t.columns.margin} → ${PRICING_CURRENCY}`} />
              </th>
            </tr>
          </thead>
          <tbody>
            {paged.map((row) => {
              const d = draft[row.productId] ?? seed(row);
              const change = changes.get(row.productId)!;
              const disabled = row.skip != null;
              const cost = costOf(row);
              const make = brand(row);

              return (
                <tr
                  key={row.productId}
                  className={cn(
                    TR,
                    disabled && "bg-muted/30 text-muted-foreground",
                    // A row Apply WILL change is the one to look at; tinted
                    // whether it got there by drift or by an edit.
                    !disabled && change.changed && "bg-warning/15",
                  )}
                >
                  {/* One cell for who the part is. The alt/OEM/make columns it
                      replaces were three quarters of the table's width spent on
                      reading aids. */}
                  <td className={TD}>
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium">{row.label}</span>
                      {disabled && (
                        <SkipTooltip
                          reason={row.skip!}
                          label={skipLabel(row, row.skip!)}
                          fill={(s) => fill(s, row)}
                        />
                      )}
                    </div>
                    <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                      <span className="font-mono">{row.ref}</span>
                      {row.alternativeNumber && (
                        <bdi dir="ltr" className="font-mono">
                          {row.alternativeNumber}
                        </bdi>
                      )}
                      {row.oemNumber && row.oemNumber !== row.alternativeNumber && (
                        <bdi dir="ltr" className="font-mono">
                          {row.oemNumber}
                        </bdi>
                      )}
                      {make && <span>{make}</span>}
                    </div>
                  </td>

                  {showShipmentCosts && (
                    <>
                      <td className={cn(TD, "text-end tabular-nums text-muted-foreground")}>
                        {row.receivedQuantity ?? "—"}
                      </td>
                      <td className={cn(TD, "text-end tabular-nums text-muted-foreground")}>
                        {row.purchaseUnitPrice == null
                          ? "—"
                          : formatMoney(
                              row.purchaseUnitPrice,
                              row.purchaseCurrency ?? baseCurrency,
                              locale,
                            )}
                      </td>
                      <td className={cn(TD, "text-end tabular-nums text-muted-foreground")}>
                        {usd(row.purchaseUnitCostUsd)}
                      </td>
                    </>
                  )}

                  <td className={cn(TD, "text-end tabular-nums")}>{usd(row.costPriceUsd)}</td>

                  {(["bulk", "retail"] as const).map((tier) => (
                    <td key={tier} className={cn(TD, "text-end")}>
                      <TierCell
                        margin={d[MARGIN_KEY[tier]]}
                        price={d[PRICE_KEY[tier]]}
                        current={tier === "bulk" ? row.sellPrice : row.retailPrice}
                        // "What today's price earns" is only meaningful when the
                        // price is in the cost's currency.
                        cost={row.currency === PRICING_CURRENCY ? cost : null}
                        change={change[tier]}
                        // LYD today, USD after Apply: no arrow between currencies.
                        showDirection={!change.crossCurrency}
                        disabled={disabled}
                        usingDefault={tier === "bulk" ? row.usingDefaultBulk : row.usingDefaultRetail}
                        onMargin={(v) => setMargin(row, tier, v)}
                        onPrice={(v) => setPrice(row, tier, v)}
                        money={own(row)}
                        locale={locale}
                      />
                    </td>
                  ))}
                </tr>
              );
            })}
            {paged.length === 0 && (
              <tr>
                <td colSpan={columnCount} className={TD_EMPTY}>
                  {onlyChanges ? t.noChanges : t.noCandidates}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <DataTablePagination
        page={currentPage}
        pageCount={pageCount}
        pageSize={pageSize}
        total={visible.length}
        pageSizeOptions={[...DEFAULT_PAGE_SIZES]}
        labels={{
          rowsPerPage: dict.dataTable.rowsPerPage,
          of: dict.dataTable.of,
          previous: dict.dataTable.previous,
          next: dict.dataTable.next,
        }}
        onChange={(next) => {
          setPage(next.page);
          setPageSize(next.pageSize);
        }}
      />

      {/* The commit bar. Stuck to the bottom so the count is in view wherever
          the reader has scrolled to, and it names the number BEFORE the press:
          the whole failure this replaced was an Apply whose reach nobody could
          see. */}
      <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border bg-background/95 px-4 py-3 shadow-sm backdrop-blur">
        {changing.length === 0 ? (
          <span className="text-sm text-muted-foreground">{t.noChanges}</span>
        ) : (
          <span className="text-sm">
            <span className="font-semibold">{fillN(t.pending, count(changing.length))}</span>
            {ups > 0 && (
              <span className="ms-2 text-success">
                <ArrowUp className="inline size-3.5" /> {fillN(t.up, count(ups))}
              </span>
            )}
            {downs > 0 && (
              <span className="ms-2 text-destructive">
                <ArrowDown className="inline size-3.5" /> {fillN(t.down, count(downs))}
              </span>
            )}
          </span>
        )}
        <div className="ms-auto flex items-center gap-2">
          {(changing.length > 0 || onlyChanges) && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setOnlyChanges((v) => !v);
                setPage(1);
              }}
            >
              {onlyChanges ? t.showAllRows : t.review}
            </Button>
          )}
          <Button type="submit" disabled={pending || changing.length === 0}>
            {changing.length > 0 ? fillN(t.applyN, count(changing.length)) : t.apply}
          </Button>
        </div>
      </div>
    </form>
  );
}

const fillN = (template: string, n: string) => template.replace("{n}", n);

/**
 * One price tier of one row: the margin and the price it produces, both
 * editable, with what the part sells for today — and what that earns — under
 * them, and an arrow when Apply would move it.
 */
function TierCell({
  margin,
  price,
  current,
  cost,
  change,
  showDirection,
  disabled,
  usingDefault,
  onMargin,
  onPrice,
  money,
  locale,
}: {
  margin: string;
  price: string;
  current: string | null;
  cost: number | null;
  change: TierChange;
  showDirection: boolean;
  disabled: boolean;
  usingDefault: boolean;
  onMargin: (v: string) => void;
  onPrice: (v: string) => void;
  money: (v: string | null) => string;
  locale: Locale;
}) {
  const t = useDict().products.pricing;
  const now = num(current ?? "");
  // What today's price earns over cost — the number the reader is deciding
  // whether to change. Negative is the one that must not be missed.
  const earning = cost != null && now != null ? ((now - cost) / cost) * 100 : null;
  const pct = (v: number) => formatNumber(v, locale, { maximumFractionDigits: 1 });
  const moved = change.changed && change.from !== null && change.to !== null && change.from !== change.to;
  const up = moved && change.to! > change.from!;

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-1.5">
        <Input
          value={margin}
          disabled={disabled}
          inputMode="decimal"
          title={usingDefault ? t.usingDefault : undefined}
          aria-label={t.columns.margin}
          className="h-8 w-16 text-end tabular-nums"
          onChange={(e) => onMargin(e.target.value)}
        />
        <span className="text-xs text-muted-foreground">%</span>
        <span className="text-muted-foreground">→</span>
        <Input
          value={price}
          disabled={disabled}
          inputMode="decimal"
          aria-label={t.columns.price}
          className={cn("h-8 w-20 text-end tabular-nums", moved && "font-semibold")}
          onChange={(e) => onPrice(e.target.value)}
        />
      </div>
      <span className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
        <span>{t.currentPrice}</span>
        <span>{money(current)}</span>
        {earning !== null && (
          <span className={cn(earning < 0 && "font-medium text-destructive")}>
            · {earning < 0 ? t.belowCost : `${pct(earning)}%`}
          </span>
        )}
        {moved &&
          showDirection &&
          (up ? (
            <ArrowUp className="size-3.5 text-success" aria-label={t.upLabel} />
          ) : (
            <ArrowDown className="size-3.5 text-destructive" aria-label={t.downLabel} />
          ))}
      </span>
    </div>
  );
}

/**
 * Why this row will not budge, and what to do about it.
 *
 * It replaced a fragment of grey text under the part number, which had two
 * problems: it read as a label rather than as an obstruction, and it named the
 * situation ("Listed in USD — cost is in LYD") without saying either why that
 * blocks a margin or where to go and change it. A reason without a remedy just
 * moves the dead end one step later.
 */
function SkipTooltip({
  reason,
  label,
  fill,
}: {
  reason: SkipReason;
  /** The headline — the short name of the situation. */
  label: string;
  /** Substitutes the row's currency and the base currency into a template. */
  fill: (s: string) => string;
}) {
  const t = useDict().products.pricing;
  const help = t.skipHelp[reason];
  return (
    <InfoTooltip tone="caution" label={label}>
      <p className="font-medium">{label}</p>
      <p>{fill(help.why)}</p>
      <p className="text-background/80">{fill(help.fix)}</p>
    </InfoTooltip>
  );
}

/**
 * A column heading with its currency underneath. Not a suffix on every cell:
 * repeating "LYD" down two hundred rows is noise, but leaving the reader to
 * guess which column is dollars is worse.
 */
function ColHeader({ label, currency }: { label: string; currency: string }) {
  return (
    <span className="flex flex-col items-end leading-tight">
      <span>{label}</span>
      <span className="text-[10px] font-normal text-muted-foreground">{currency}</span>
    </span>
  );
}

// --- Export ------------------------------------------------------------------

/**
 * Exports what is ON SCREEN, drafted margins included — which is why it is
 * built here rather than routed through /api/export like the DataTable menus.
 * That endpoint re-queries the database, and the database does not know about a
 * margin someone has typed but not yet applied; exporting the stored values
 * under the same button would hand back a file that contradicts the screen.
 */
function ExportMenu({
  rows,
  draft,
  showShipmentCosts,
  fileName,
  baseCurrency,
}: {
  rows: RepriceRow[];
  draft: Record<string, Draft>;
  showShipmentCosts: boolean;
  fileName: string;
  baseCurrency: string;
}) {
  const dict = useDict();
  const t = dict.products.pricing;
  const pc = dict.products.columns;
  const te = dict.dataTable.export;

  const download = (format: "csv" | "xlsx") => {
    // Currencies go INTO the headings here: a spreadsheet has no tooltip, and
    // a column of bare numbers that turns out to be dollars is worse in a file
    // than on a screen, because the file outlives the context.
    const purchaseCurrency =
      rows.find((r) => r.purchaseCurrency)?.purchaseCurrency ?? baseCurrency;
    const headers = [
      pc.ref,
      t.columns.product,
      pc.alternativeNumber,
      pc.oemNumber,
      t.columns.manufacturer,
      ...(showShipmentCosts
        ? [
            t.columns.quantity,
            `${t.columns.purchasePrice} (${purchaseCurrency})`,
            `${t.columns.landedCost} (${PRICING_CURRENCY})`,
          ]
        : []),
      `${t.columns.averageCost} (${PRICING_CURRENCY})`,
      `${t.columns.margin} · ${t.columns.bulk}`,
      `${t.columns.margin} · ${t.columns.retail}`,
      `${t.columns.bulkPrice} (${PRICING_CURRENCY})`,
      `${t.columns.retailPrice} (${PRICING_CURRENCY})`,
    ];
    const body = rows.map((row) => {
      const d = draft[row.productId] ?? seed(row);
      return [
        row.ref,
        row.label,
        row.alternativeNumber ?? "",
        row.oemNumber ?? "",
        row.manufacturer ?? "",
        ...(showShipmentCosts
          ? [row.receivedQuantity ?? "", row.purchaseUnitPrice ?? "", row.purchaseUnitCostUsd ?? ""]
          : []),
        row.costPriceUsd ?? "",
        d.bulkMargin,
        d.retailMargin,
        d.bulkPrice,
        d.retailPrice,
      ];
    });

    // Excel gets the same delimited text under a .xls extension — it opens it
    // natively, and a real XLSX writer is server-side (lib/export/xlsx.ts) and
    // cannot see the drafted values this file exists to carry.
    const sep = format === "csv" ? "," : "\t";
    const escape = (cell: string) => {
      // A leading =/+/-/@ makes a cell executable on open; the apostrophe is
      // Excel's own "this is text" escape. Same guard as lib/export/csv.ts.
      const safe = /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
      return /["\n,\t]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const text = [headers, ...body]
      .map((cells) => cells.map((c) => escape(String(c))).join(sep))
      .join("\r\n");

    // The BOM is not optional: Excel on Windows reads a BOM-less UTF-8 file as
    // mojibake, and every product label here can be Arabic.
    const blob = new Blob([`﻿${text}`], {
      type: format === "csv" ? "text/csv;charset=utf-8" : "application/vnd.ms-excel",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${fileName}.${format === "csv" ? "csv" : "xls"}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <DropdownMenu>
      {/* type="button": this sits inside the reprice <form>, and a bare
          <button> there submits it — the export menu would apply prices. */}
      <DropdownMenuTrigger
        type="button"
        className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
      >
        <Download />
        {te.label}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem closeOnClick onClick={() => download("csv")}>
          <FileText />
          {te.csv}
        </DropdownMenuItem>
        <DropdownMenuItem closeOnClick onClick={() => download("xlsx")}>
          <FileSpreadsheet />
          {te.excel}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
