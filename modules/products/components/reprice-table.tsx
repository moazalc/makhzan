"use client";

import { useActionState, useMemo, useState } from "react";
import { Download, FileSpreadsheet, FileText, Search } from "lucide-react";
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
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Locale } from "@/lib/i18n/config";
import { repriceAction, type RepriceFormState } from "../actions";
import type { RepriceRow, SkipReason } from "../reprice";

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

/** Mirrors priceFromMargin(): cost x (1 + pct/100), rounded to a whole unit. */
function priceFromMargin(cost: number, marginPct: number): string {
  return String(Math.round(cost * (1 + marginPct / 100)));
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

type Tier = "bulk" | "retail";
const MARGIN_KEY = { bulk: "bulkMargin", retail: "retailMargin" } as const;
const PRICE_KEY = { bulk: "bulkPrice", retail: "retailPrice" } as const;

/**
 * A row opens showing what Apply would do: the margin in force, and the price
 * that margin produces. Not the CURRENT price — the point of the screen is the
 * change, and the current figure is one line below the box.
 */
function seed(row: RepriceRow): Draft {
  const cost = Number(row.costPriceBase);
  const priced = row.costPriceBase != null && Number.isFinite(cost) && cost > 0;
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
   * PAGE renders it instead — the general screen has a filter bar between its
   * heading and this table, and the banner belongs under the heading, not
   * below a row of dropdowns.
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
  const pc = dict.products.columns;
  // Every row on one shipment shares the order's currency; read off the first
  // row that has one rather than threaded down as a separate prop.
  const purchaseCurrency = rows.find((r) => r.purchaseCurrency)?.purchaseCurrency ?? baseCurrency;
  const [state, formAction, pending] = useActionState<RepriceFormState, FormData>(
    repriceAction,
    {},
  );

  const [draft, setDraft] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(rows.map((r) => [r.productId, seed(r)])),
  );

  // Filtering happens HERE rather than in the URL, because the drafted margins
  // live in this component: a round trip to the server to narrow the list would
  // throw away every box the user has typed into. A shipment is a few hundred
  // rows at most, so the whole set is already on the client.
  const [q, setQ] = useState("");
  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((r) =>
      [
        r.ref,
        r.label,
        r.labelEn,
        r.alternativeNumber,
        r.oemNumber,
        r.manufacturer,
        r.manufacturerEn,
      ].some((v) => v?.toLowerCase().includes(term)),
    );
  }, [rows, q]);

  // Paging is a RENDERING WINDOW, nothing more — the whole set stays in `rows`
  // and every draft stays in `draft`. That is what makes it safe here where URL
  // paging is not: turning the page changes which rows are on screen and
  // nothing else, so a margin typed on page 1 is still typed, still submitted
  // by Apply, and still exported. "Set every row" likewise keeps reaching rows
  // the user has never looked at, which is the whole point of that box.
  //
  // 50 rather than the app's usual 20: this is a batch-editing screen, and the
  // work is "set a margin down a column", which wants a longer column.
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const pageCount = computePageCount(visible.length, pageSize);

  // A search that shortens the list can strand the reader on a page that no
  // longer exists. Clamped during render rather than in an effect, so the table
  // never paints an empty page first.
  const currentPage = Math.min(page, pageCount);
  const paged = useMemo(
    () => visible.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [visible, currentPage, pageSize],
  );

  // Rows that can't be repriced are shown, not hidden: "why didn't this one
  // change?" is a question the screen should answer on its face.
  //
  // Off `rows`, not `visible`: a search narrows what you are LOOKING at, not
  // what you have decided. Submitting only the filtered rows would silently
  // drop margins typed before the search box was touched.
  const editable = useMemo(() => rows.filter((r) => r.skip == null), [rows]);
  const costOf = (row: RepriceRow) => {
    const c = Number(row.costPriceBase);
    return row.costPriceBase != null && Number.isFinite(c) && c > 0 ? c : null;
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

  const setAllMargins = (tier: Tier, value: string) =>
    setDraft((prev) => {
      const next = { ...prev };
      for (const row of editable) {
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

  // Only the margins are submitted. The price boxes are an input METHOD, not a
  // second source of truth: the server recomputes the price from the margin it
  // is given, so a price typed here and the price stored can never drift apart
  // through a rounding difference the two sides disagree about.
  const payload = JSON.stringify({
    items: editable.map((r) => ({
      productId: r.productId,
      bulkMarginPct: draft[r.productId]?.bulkMargin ?? "",
      retailMarginPct: draft[r.productId]?.retailMargin ?? "",
    })),
  });

  // The skip strings name two currencies, and which is which is the whole
  // point of the message — so they are filled in from the row rather than
  // written out per reason.
  const fill = (s: string, row: RepriceRow) =>
    s.replaceAll("{currency}", row.currency).replaceAll("{base}", baseCurrency);
  const skipLabel = (row: RepriceRow, reason: SkipReason) => fill(t.skip[reason], row);

  const money = (v: string | null) => (v == null ? "—" : formatMoney(v, baseCurrency, locale));
  const brand = (row: RepriceRow) =>
    (locale === "en" ? (row.manufacturerEn ?? row.manufacturer) : row.manufacturer) ?? "—";

  // The empty-state cell has to span the whole table, and the table's width
  // depends on which mode it is in — counted here so the two can't drift apart
  // the next time a column is added.
  const columnCount = 10 + (showShipmentCosts ? 3 : 0);

  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">{t.noCandidates}</p>;
  }

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="payload" value={payload} />

      {/* The standing fact about this screen comes FIRST, under the heading:
          it explains why nothing has happened yet, which is the question a
          reader has before they have touched anything — not after, in a footnote
          under the table where it used to sit. */}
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

      {/* One toolbar, in the order the work happens: find the rows, set the
          margins across them, then take the result out or commit it. Export and
          Apply sit together at the far end because they are the two things that
          LEAVE this screen. */}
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
            most of them share a margin: one box, then fix the exceptions,
            rather than typing the same 25 four hundred times. */}
        {editable.length > 1 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-muted/40 px-3 py-1.5">
            <span className="text-sm whitespace-nowrap text-muted-foreground">{t.applyAll}</span>
            <div className="flex items-center gap-2">
              <Label htmlFor="all-bulk" className="text-xs whitespace-nowrap">
                {t.columns.bulk}
              </Label>
              <Input
                id="all-bulk"
                inputMode="decimal"
                className="h-8 w-20 text-end tabular-nums"
                onChange={(e) => setAllMargins("bulk", e.target.value)}
              />
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor="all-retail" className="text-xs whitespace-nowrap">
                {t.columns.retail}
              </Label>
              <Input
                id="all-retail"
                inputMode="decimal"
                className="h-8 w-20 text-end tabular-nums"
                onChange={(e) => setAllMargins("retail", e.target.value)}
              />
            </div>
          </div>
        )}

        <div className="ms-auto flex items-center gap-2">
          <ExportMenu
            rows={visible}
            draft={draft}
            showShipmentCosts={showShipmentCosts}
            fileName={exportName}
            baseCurrency={baseCurrency}
          />
          <Button type="submit" disabled={pending || editable.length === 0}>
            {t.apply}
          </Button>
        </div>
      </div>

      {/* Same chrome as DataTable/StaticTable. This table is hand-rolled
          because its cells are live inputs and its search filters in memory —
          but there is no reason for it to LOOK like a different app, and it did
          (14px rows, no banding) until it was pointed at table-chrome. */}
      <div className={TABLE_FRAME}>
        <table className={TABLE}>
          <thead className={TABLE_HEAD}>
            <tr>
              <th className={TH}>{pc.ref}</th>
              <th className={TH}>{t.columns.product}</th>
              <th className={TH}>{pc.alternativeNumber}</th>
              <th className={TH}>{pc.oemNumber}</th>
              <th className={TH}>{t.columns.manufacturer}</th>
              {showShipmentCosts && (
                <>
                  <th className={cn(TH, "text-end")}>{t.columns.quantity}</th>
                  {/* The purchase price is the only column NOT in base — it is
                      what the vendor invoiced, in the currency they invoiced it
                      in. Every heading carries its code, because a table mixing
                      dollars and dinars silently is how a $23 part reads as
                      "207" and nobody trusts the screen again. */}
                  <th className={cn(TH, "text-end")}>
                    <ColHeader label={t.columns.purchasePrice} currency={purchaseCurrency} />
                  </th>
                  <th className={cn(TH, "text-end")}>
                    <ColHeader label={t.columns.landedCost} currency={baseCurrency} />
                  </th>
                </>
              )}
              <th className={cn(TH, "text-end")}>
                <ColHeader label={t.columns.averageCost} currency={baseCurrency} />
              </th>
              <th className={cn(TH, "text-end")}>
                {t.columns.margin} · {t.columns.bulk}
              </th>
              <th className={cn(TH, "text-end")}>
                {t.columns.margin} · {t.columns.retail}
              </th>
              <th className={cn(TH, "text-end")}>
                <ColHeader label={t.columns.bulkPrice} currency={baseCurrency} />
              </th>
              <th className={cn(TH, "text-end")}>
                <ColHeader label={t.columns.retailPrice} currency={baseCurrency} />
              </th>
            </tr>
          </thead>
          <tbody>
            {paged.map((row) => {
              const d = draft[row.productId] ?? seed(row);
              const disabled = row.skip != null;

              return (
                <tr
                  key={row.productId}
                  className={cn(
                    TR,
                    disabled && "bg-muted/30 text-muted-foreground",
                    // Out of step with its own policy — the row that is the
                    // reason to be on this screen at all. Deeper than the /5 it
                    // was: `.data-grid` now bands every other row in muted, and
                    // a 5% warning tint disappeared against it.
                    !disabled && row.drifted && "bg-warning/15",
                  )}
                >
                  <td className={cn(TD, "font-mono text-xs text-muted-foreground")}>{row.ref}</td>
                  <td className={TD}>
                    {/* The ⚠ sits with the NAME rather than out by the greyed
                        boxes: the reader's eye lands on the row at its left
                        edge, and that is where the row has to explain why the
                        rest of it will not respond. */}
                    <span className="flex items-center gap-1.5">
                      <span>{row.label}</span>
                      {disabled && (
                        <SkipTooltip
                          reason={row.skip!}
                          label={skipLabel(row, row.skip!)}
                          fill={(s) => fill(s, row)}
                        />
                      )}
                    </span>
                  </td>
                  <td className={cn(TD, "font-mono text-xs text-muted-foreground")}>
                    {row.alternativeNumber ?? "—"}
                  </td>
                  <td className={cn(TD, "font-mono text-xs text-muted-foreground")}>
                    {row.oemNumber ?? "—"}
                  </td>
                  <td className={cn(TD, "text-muted-foreground")}>{brand(row)}</td>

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
                        {money(row.landedUnitCost)}
                      </td>
                    </>
                  )}

                  <td className={cn(TD, "text-end tabular-nums")}>{money(row.costPriceBase)}</td>

                  <td className={cn(TD, "text-end")}>
                    <NumberCell
                      value={d.bulkMargin}
                      disabled={disabled}
                      hint={row.usingDefaultBulk ? t.usingDefault : undefined}
                      onChange={(v) => setMargin(row, "bulk", v)}
                    />
                  </td>
                  <td className={cn(TD, "text-end")}>
                    <NumberCell
                      value={d.retailMargin}
                      disabled={disabled}
                      hint={row.usingDefaultRetail ? t.usingDefault : undefined}
                      onChange={(v) => setMargin(row, "retail", v)}
                    />
                  </td>

                  {/* The price boxes carry the CURRENT price underneath, so the
                      column can be edited directly without losing sight of what
                      it is replacing. */}
                  <td className={cn(TD, "text-end")}>
                    <NumberCell
                      value={d.bulkPrice}
                      disabled={disabled}
                      belowLabel={t.currentPrice}
                      below={money(row.sellPrice)}
                      onChange={(v) => setPrice(row, "bulk", v)}
                    />
                  </td>
                  <td className={cn(TD, "text-end")}>
                    <NumberCell
                      value={d.retailPrice}
                      disabled={disabled}
                      belowLabel={t.currentPrice}
                      below={money(row.retailPrice)}
                      onChange={(v) => setPrice(row, "retail", v)}
                    />
                  </td>
                </tr>
              );
            })}
            {paged.length === 0 && (
              <tr>
                <td colSpan={columnCount} className={TD_EMPTY}>
                  {t.noCandidates}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Controlled: the page number lives in state, not the URL. See the
          `onChange` note on DataTablePagination. Same chrome as every other
          list in the app, so the screen pages the way the rest of it does. */}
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
    </form>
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

function NumberCell({
  value,
  disabled,
  hint,
  belowLabel,
  below,
  onChange,
}: {
  value: string;
  disabled: boolean;
  /** Tooltip only — e.g. "this came from the app default, not this product". */
  hint?: string;
  /** Names the secondary figure. Without it a bare second number under an
   *  editable box is a riddle: the box said 265 and "8" sat under it with
   *  nothing to say which was which. */
  belowLabel?: string;
  /** Secondary line under the box: what the figure is today. */
  below?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col items-end gap-0.5">
      <Input
        value={value}
        disabled={disabled}
        inputMode="decimal"
        title={hint}
        className="w-24 text-end tabular-nums"
        onChange={(e) => onChange(e.target.value)}
      />
      {below && (
        <span className="flex items-baseline gap-1 text-xs text-muted-foreground">
          {belowLabel && <span>{belowLabel}</span>}
          <span className="tabular-nums">{below}</span>
        </span>
      )}
    </div>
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
            `${t.columns.landedCost} (${baseCurrency})`,
          ]
        : []),
      `${t.columns.averageCost} (${baseCurrency})`,
      `${t.columns.margin} · ${t.columns.bulk}`,
      `${t.columns.margin} · ${t.columns.retail}`,
      `${t.columns.bulkPrice} (${baseCurrency})`,
      `${t.columns.retailPrice} (${baseCurrency})`,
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
          ? [row.receivedQuantity ?? "", row.purchaseUnitPrice ?? "", row.landedUnitCost ?? ""]
          : []),
        row.costPriceBase ?? "",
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
