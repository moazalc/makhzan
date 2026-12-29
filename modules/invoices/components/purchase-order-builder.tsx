"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Plus, Info } from "lucide-react";
import { useCurrencies, useDict, useCalendar } from "@/components/providers/i18n-provider";
import { PageActions, PageHeader, type PageHeading } from "@/components/layout/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { CurrencySelect } from "@/components/ui/currency-select";
import { useDailyRate } from "@/components/providers/rates-provider";
import { RateField } from "@/components/ui/rate-field";
import { PartySelect } from "@/components/ui/party-select";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import { cn } from "@/lib/utils";
import {
  createPurchaseOrderAction,
  updatePurchaseOrderAction,
  updateVendorInvoiceAction,
  searchPurchasableProductsAction,
  getPriceHistoryAction,
  type FormState,
} from "../actions";
import { mainCostIn } from "../order-profit";
import type { EditTarget } from "./order-builder";
import { PriceHistoryTooltip, type PriceHistoryEntry } from "./price-history-tooltip";
import {
  BuilderWorkspace,
  CatalogueBody,
  CatalogueEmpty,
  CatalogueHead,
  CataloguePager,
  CatalogueRow,
  CatalogueSearch,
  CatalogueTable,
  DocBar,
  DocField,
  DocPopover,
  Panel,
  SecondaryLine,
  WIDE_COL,
  PHONE_HIDDEN,
  PhoneLine,
  PRICE_COL,
  QTY_COL,
  NAME_CELL,
} from "@/components/builder/workspace";
import { LineList, LineTotals, type BuilderLine } from "./document-lines";

export type VendorOption = { id: string; code: string; name: string };

// Row shape flows from the server action's return type (kept in lockstep with the
// service without importing the server-only module). Same shape as the sale
// picker, so the fields line up — we just read `costPriceMain` instead of sell price.
type PurchaseProduct = Awaited<
  ReturnType<typeof searchPurchasableProductsAction>
>["rows"][number];

// `unitPrice` is what the box shows, in the currency being looked at. The order is
// always in the main currency: `mainPrice` is that price when it is known exactly
// (a catalogue cost, a saved line); a price typed in dinars is converted instead.
type Line = BuilderLine & { mainPrice?: string };

const SEARCH_DEBOUNCE_MS = 300;

// Mirrors `lineAmounts` in the service — see the note there. The whole-document
// discount multiplies each line on top of its own discount; tax follows the net.
// net = qty * cost * (1 - disc%) * (1 - docDisc%); grand = net * (1 + tax%).
function lineTotal(l: Line, docDiscountPct: number): number {
  const qty = Number(l.quantity) || 0;
  const price = Number(l.unitPrice) || 0;
  const disc = Number(l.discountPct) || 0;
  const tax = Number(l.taxRate) || 0;
  const net = qty * price * (1 - disc / 100) * (1 - docDiscountPct / 100);
  return net * (1 + tax / 100);
}

// The PO builder — a lean fork of OrderBuilder. Buying has no reservation, no
// "last order" banner and no availability math; the line prefills from cost, not
// sell price. Shared logic (search/line math) lives in the service layer, and the
// two-pane layout in builder-ui.tsx.
export function PurchaseOrderBuilder({
  heading,
  vendors,
  initialProducts,
  initialTotal,
  pageSize,
  locale,
  mainCurrency,
  edit,
  extraProducts = [],
  initialVendorId,
  initialQuery,
}: {
  /** Page title + crumbs. The builder renders the header itself — see PageHeading. */
  heading: PageHeading;
  vendors: VendorOption[];
  initialProducts: PurchaseProduct[];
  initialTotal: number;
  pageSize: number;
  locale: Locale;
  /** What costs, prices and new documents are in. */
  mainCurrency: string;
  edit?: EditTarget;
  extraProducts?: PurchaseProduct[]; // products already on the draft — see OrderBuilder
  /** Preselected vendor for a new PO — "New purchase order" from a party's page. */
  initialVendorId?: string;
  /** The catalogue search to open on — "New purchase order" from a product's
   *  page. `initialProducts` must already be that search's first page. */
  initialQuery?: string;
}) {
  const calendar = useCalendar();
  const dict = useDict();
  const manyCurrencies = useCurrencies().length > 1;
  const t = dict.purchases.form;
  const pc = dict.products.columns; // shared product-column labels
  const errors = dict.invoices.errors as Record<string, string>;
  const unitLabel = (u: string) => (dict.products.unit as Record<string, string>)[u] ?? "";

  const submitAction = !edit
    ? createPurchaseOrderAction
    : edit.kind === "invoice"
      ? updateVendorInvoiceAction
      : updatePurchaseOrderAction;
  const [state, formAction, pending] = useActionState<FormState, FormData>(submitAction, {});

  const [vendorId, setVendorId] = useState(edit?.customerId ?? initialVendorId ?? "");
  const [note, setNote] = useState(edit?.note ?? "");
  // Empty means "today", which is what the service defaults to.
  const [date, setDate] = useState(edit?.date ?? "");
  const [discountPct, setDiscountPct] = useState(edit?.discountPct ?? "0");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [stored, setLines] = useState<Line[]>(edit?.lines ?? []);
  // What the prices are looked at in. Suppliers are owed the main currency.
  const [currency, setCurrency] = useState(edit?.currency ?? mainCurrency);
  const [typedRate, setTypedRate] = useState(edit?.perMain ?? "");
  // The line most recently added, so the order pane can scroll it into view and
  // tint it — with the panes side by side the new line lands off-screen as soon
  // as the order is longer than the pane.
  const [lastAdded, setLastAdded] = useState<string | null>(null);

  // --- Server-side product search + pagination -----------------------------
  const [q, setQ] = useState(initialQuery ?? "");
  const [query, setQuery] = useState(initialQuery ?? "");
  const [page, setPage] = useState(1);
  const [products, setProducts] = useState<PurchaseProduct[]>(initialProducts);
  const [total, setTotal] = useState(initialTotal);
  const [loading, setLoading] = useState(false);
  const [known, setKnown] = useState<Map<string, PurchaseProduct>>(
    () => new Map([...initialProducts, ...extraProducts].map((p) => [p.id, p])),
  );
  const reqId = useRef(0);
  const firstRun = useRef(true);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(h);
  }, [q]);

  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const id = ++reqId.current;
    setLoading(true);
    searchPurchasableProductsAction({ q: query || undefined, page })
      .then((res) => {
        if (id !== reqId.current) return;
        setProducts(res.rows);
        setTotal(res.total);
        setKnown((prev) => {
          const m = new Map(prev);
          for (const p of res.rows) m.set(p.id, p);
          return m;
        });
        setLoading(false);
      })
      .catch(() => {
        if (id === reqId.current) setLoading(false);
      });
  }, [query, page]);

  // --- What this vendor last charged, per product on screen ------------------
  // Scoped to the vendor, mirroring the sales side: what a different supplier
  // wanted for the same part is a different question. One request per (vendor,
  // picker page). See OrderBuilder for the full note.
  const [fetched, setFetched] = useState<{
    key: string;
    map: Record<string, PriceHistoryEntry[]>;
  } | null>(null);
  const pageIds = useMemo(() => products.map((p) => p.id).join(","), [products]);
  const historyKey = vendorId && pageIds ? `${vendorId}|${pageIds}` : null;
  const priceHistory =
    historyKey && fetched?.key === historyKey ? fetched.map : undefined;

  useEffect(() => {
    if (!historyKey) return;
    let active = true;
    getPriceHistoryAction({
      partyId: vendorId,
      productIds: pageIds.split(","),
      direction: "PURCHASE",
    })
      .then((h) => {
        if (active) setFetched({ key: historyKey, map: h });
      })
      .catch(() => {
        if (active) setFetched(null);
      });
    return () => {
      active = false;
    };
  }, [historyKey, vendorId, pageIds]);

  const historyLabels = {
    trigger: t.priceHistoryInfo,
    title: t.priceHistoryTitle,
    empty: t.noPriceHistory,
    was: t.priceWas,
  };

  const daily = useDailyRate(mainCurrency, currency, date);
  const dailyRate = daily?.rate ?? null;
  // The rate THIS DOCUMENT converts at: the one typed into the rate chip, else
  // the day's. It lives up here rather than beside its field because the
  // catalogue costs below are now quoted through it.
  const effectiveRate = typedRate || dailyRate || "";
  const crossing = currency !== mainCurrency;
  const rate = crossing ? Number(effectiveRate) || 0 : 1;
  /** A line's price in the main currency, to the cent: what is saved and owed. */
  const mainPriceOf = (l: Line) =>
    !crossing ? l.unitPrice : (l.mainPrice ?? (rate > 0 ? (Number(l.unitPrice) / rate).toFixed(2) : "0"));
  // A line whose main price is known follows the rate; a typed price stays as typed.
  const lines = stored.map((l) =>
    crossing && l.mainPrice !== undefined ? { ...l, unitPrice: (Number(l.mainPrice) * rate).toFixed(2) } : l,
  );
  const lookAtIn = (next: string) => {
    setLines(
      lines.map((l) => {
        const main = mainPriceOf(l);
        return { ...l, unitPrice: main, mainPrice: next === mainCurrency ? undefined : main };
      }),
    );
    setCurrency(next);
    setTypedRate("");
  };

  const inLine = (productId: string) => lines.some((l) => l.productId === productId);

  /** The product's dollar cost in the document's currency. Null when the cost
   *  or a rate is missing: a silent 1 is exactly how a 140-dinar part becomes a
   *  $140 line. */
  const costInDocCurrency = (costMain: string): string | null => {
    return mainCostIn(costMain, rate > 0 ? rate : null)?.toFixed(2) ?? null;
  };

  // The catalogue quotes in the DOCUMENT's currency, because the figure on the
  // button is the figure the click puts on the line. An em-dash means "no rate
  // on file" — a prompt to fill the rate chip in, not a cost of nothing.
  const costLabel = (p: PurchaseProduct) => {
    const converted = costInDocCurrency(p.costPriceMain);
    return converted == null ? "—" : formatMoney(converted, currency, locale);
  };

  const addLine = (productId: string) => {
    const p = known.get(productId);
    const qty = draft[productId];
    if (!p || !qty || Number(qty) <= 0) return;
    // No rate on file → the part still goes on the order, priced 0, for the
    // buyer to fill in. An empty cost is a visible gap; a wrong one is not.
    const price = costInDocCurrency(p.costPriceMain) ?? "0";
    const mainPrice = crossing ? mainCostIn(p.costPriceMain, 1)?.toFixed(2) : undefined;
    setLines((prev) => {
      const i = prev.findIndex((l) => l.productId === productId);
      const line: Line = {
        productId,
        description: p.label,
        quantity: qty,
        // Buying prefills from moving-average cost, not sell price.
        unitPrice: price,
        mainPrice,
        discountPct: "0",
        taxRate: p.taxRate || "0",
      };
      if (i >= 0) {
        // Re-adding tops up the quantity AND re-prices: without the second half,
        // a line added before the document's currency changed keeps its
        // old-currency cost forever. A cost typed by hand is overwritten too —
        // the click was explicit.
        const copy = [...prev];
        copy[i] = { ...copy[i], quantity: qty, unitPrice: price, mainPrice };
        return copy;
      }
      return [...prev, line];
    });
    setDraft((d) => ({ ...d, [productId]: "" }));
    setLastAdded(productId);
  };

  // Adding from the keyboard puts the caret back in the search box with its text
  // selected, so the next part is one lookup away: type a ref, tab to quantity,
  // Enter, type the next ref. That loop is the reason the catalogue search sits
  // at the top of its own pane rather than at the bottom of the page.
  const addAndResume = (productId: string) => {
    addLine(productId);
    searchRef.current?.select();
  };

  const patchLine = (productId: string, patch: Partial<Line>) =>
    setLines((prev) =>
      prev.map((l) =>
        l.productId === productId
          ? { ...l, ...patch, ...(patch.unitPrice !== undefined && { mainPrice: undefined }) }
          : l,
      ),
    );

  const removeLine = (productId: string) =>
    setLines((prev) => prev.filter((l) => l.productId !== productId));

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return errors[code] ?? code;
  };
  const formError = err("_form");

  // Clamped for the preview only — the server rejects anything outside 0–100.
  const docDiscount = Math.min(Math.max(Number(discountPct) || 0, 0), 100);
  const grossTotal = lines.reduce((s, l) => s + lineTotal(l, 0), 0);
  const grandTotal = lines.reduce((s, l) => s + lineTotal(l, docDiscount), 0);
  const grandMain = lines.reduce((s, l) => s + lineTotal({ ...l, unitPrice: mainPriceOf(l) }, docDiscount), 0);
  const canSubmit = Boolean(vendorId && lines.length > 0 && rate > 0);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  const payload = JSON.stringify({
    customerId: vendorId, // the counterparty column is shared (holds the vendor)
    currency: mainCurrency,
    shown: crossing ? { currency, rate: effectiveRate.trim() } : undefined,
    note: note.trim() || undefined,
    date: date.trim() || undefined,
    discountPct: discountPct.trim() || "0",
    lines: lines.map((l) => ({
      productId: l.productId,
      description: l.description,
      quantity: l.quantity,
      unitPrice: mainPriceOf(l),
      discountPct: l.discountPct || "0",
      taxRate: l.taxRate || "0",
    })),
  });

  return (
    <TooltipProvider>
      <form action={formAction} className="flex flex-col gap-3">
        <input type="hidden" name="payload" value={payload} />
        {edit && <input type="hidden" name="documentId" value={edit.id} />}

        {/* Header rendered here, not by the page — its buttons read this
            component's `canSubmit`/`pending`. See OrderBuilder. */}
        <PageHeader
          {...heading}
          meta={
            lines.length > 0 ? (
              <p className="text-sm tabular-nums text-muted-foreground">
                {t.total}:{" "}
                <span className="font-medium text-foreground">
                  {formatMoney(grandTotal, currency, locale)}
                </span>
                {crossing && rate > 0 && <> ≈ {formatMoney(grandMain, mainCurrency, locale)}</>}
              </p>
            ) : (
              heading.meta
            )
          }
          actions={
            <PageActions
              secondary={
                <Link
                  href={edit?.backHref ?? "/invoices/purchases/orders"}
                  className={cn(buttonVariants({ variant: "outline" }))}
                >
                  {dict.common.cancel}
                </Link>
              }
              primary={
                <Button type="submit" disabled={!canSubmit || pending}>
                  {edit ? t.saveChanges : t.submit}
                </Button>
              }
            />
          }
        />

        {formError && <ErrorBanner>{formError}</ErrorBanner>}

        {/* Document-level fields, set once each. They used to take three
            full-width rows at the top of the page; here they are one bar, with the
            two that need a real editor behind a popover that shows their value. */}
        <DocBar>
          <DocField label={t.vendor} htmlFor="vendor" className="w-full sm:w-72">
            <PartySelect
              id="vendor"
              value={vendorId}
              onChange={setVendorId}
              options={vendors}
              placeholder={t.selectVendor}
            />
          </DocField>

          {manyCurrencies && (
            <DocField label={dict.money.rates.fields.currency} htmlFor="currency" className="w-32">
              <CurrencySelect
                id="currency"
                value={currency}
                onChange={(e) => lookAtIn(e.target.value)}
              />
            </DocField>
          )}

          {/* A main-currency document converts nothing, so it has no rate. */}
          {currency !== mainCurrency && (
            <DocPopover
              label={dict.money.rates.fields.rate}
              summary={
                effectiveRate
                    ? // The leading 1 goes through formatNumber too, so the chip
                      // isn't half Arabic-Indic and half Latin digits.
                      `${formatNumber(1, locale)} ${mainCurrency} = ${formatNumber(effectiveRate, locale, { maximumFractionDigits: 6 })} ${currency}`
                    : undefined
              }
              filled={Boolean(effectiveRate)}
            >
              <RateField
                id="perMain"
                name="perMainDisplay"
                from={mainCurrency}
                to={currency}
                amount={rate > 0 ? grandMain.toFixed(2) : ""}
                dailyRate={dailyRate}
                since={daily?.since}
                bankRate={daily?.bank}
                value={effectiveRate}
                onValueChange={setTypedRate}
                error={err("perMain")}
              />
            </DocPopover>
          )}

          <DocPopover
            label={t.documentDate}
            summary={date ? formatDate(date, { locale, calendar }) : undefined}
            filled={Boolean(date)}
          >
            <Input
              id="po-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
            <p className="mt-2 text-sm text-muted-foreground">{t.documentDateHint}</p>
            {err("date") && <p className="mt-1 text-sm text-destructive">{err("date")}</p>}
          </DocPopover>

          <DocPopover label={t.note} summary={note.trim() || undefined} filled={Boolean(note.trim())}>
            <Textarea
              id="po-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={4}
              placeholder={t.note}
            />
          </DocPopover>
        </DocBar>

        <BuilderWorkspace
          tabs={{ catalogue: t.catalogue, order: t.lines, count: lines.length }}
          catalogue={
            <Panel
              title={t.catalogue}
              meta={
                !vendorId ? (
                  <span className="text-xs text-warning">{t.selectVendorFirst}</span>
                ) : (
                  <span className="text-xs text-muted-foreground">{t.pickHint}</span>
                )
              }
              toolbar={
                <CatalogueSearch
                  inputRef={searchRef}
                  value={q}
                  onValueChange={setQ}
                  placeholder={t.searchPlaceholder}
                  loading={loading}
                />
              }
              footer={
                <CataloguePager
                  page={page}
                  pageCount={pageCount}
                  total={total}
                  loading={loading}
                  onPage={setPage}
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
                  <th className={cn(PRICE_COL, "text-end @xl/pane:w-28")}>{t.price}</th>
                  <th className={cn(PHONE_HIDDEN, "w-24 text-end")}>{t.onHand}</th>
                  <th className={cn(QTY_COL, "text-end")}>{t.quantity}</th>
                  <th className="w-10" />
                </CatalogueHead>
                <CatalogueBody>
                  {products.length === 0 ? (
                    <CatalogueEmpty colSpan={10}>{dict.dataTable.empty}</CatalogueEmpty>
                  ) : (
                    products.map((p) => {
                      const qty = draft[p.id] ?? "";
                      const invalid = qty !== "" && Number(qty) <= 0;
                      const disabled = !vendorId || qty === "" || invalid;
                      return (
                        <CatalogueRow key={p.id} selected={inLine(p.id)}>
                          <td className={cn(PHONE_HIDDEN, "font-mono text-xs text-muted-foreground")}>{p.ref}</td>
                          <td className={NAME_CELL}>
                            <span className="block truncate" title={p.label}>
                              {p.label}
                            </span>
                            <SecondaryLine
                              values={[
                                p.alternativeNumber,
                                p.oemNumber,
                                p.manufacturer,
                                p.carName,
                              ]}
                            />
                            <PhoneLine>
                              <span className="font-mono">{p.ref}</span>
                              <span>
                                {t.onHand} {p.onHand} {unitLabel(p.unit)}
                              </span>
                            </PhoneLine>
                          </td>
                          <td className={cn(WIDE_COL, "font-mono text-xs text-muted-foreground")}>
                            {p.alternativeNumber ?? "—"}
                          </td>
                          <td className={cn(WIDE_COL, "font-mono text-xs text-muted-foreground")}>
                            {p.oemNumber ?? "—"}
                          </td>
                          <td className={cn(WIDE_COL, "text-muted-foreground")}>
                            {p.manufacturer ?? "—"}
                          </td>
                          <td className={cn(WIDE_COL, "text-muted-foreground")}>
                            {p.carName ?? "—"}
                          </td>
                          {/* Moving-average cost, quoted in the DOCUMENT's
                              currency and clickable: the figure on the button is
                              the figure the click puts on the line. The ⓘ shows
                              what this vendor actually charged on the last few
                              invoices. */}
                          <td className="text-end tabular-nums text-muted-foreground">
                            <span className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={disabled}
                                title={t.addAtCost}
                                onClick={() => addLine(p.id)}
                                className="rounded px-1 underline decoration-dotted underline-offset-4 hover:bg-muted disabled:cursor-not-allowed disabled:no-underline disabled:opacity-60"
                              >
                                {costLabel(p)}
                              </button>
                              <PriceHistoryTooltip
                                entries={priceHistory?.[p.id] ?? (priceHistory ? [] : undefined)}
                                locale={locale}
                                labels={historyLabels}
                                hrefFor={(id) => `/invoices/purchases/${id}`}
                              />
                            </span>
                          </td>
                          {/* No reservations when buying, so this is on-hand
                              rather than the sales side's availability — but the
                              per-warehouse split is worth the same tooltip. */}
                          <td className={cn(PHONE_HIDDEN, "text-end tabular-nums text-muted-foreground")}>
                            <span className="inline-flex items-center justify-end gap-1">
                              <span>
                                {p.onHand} <span className="text-xs">{unitLabel(p.unit)}</span>
                              </span>
                              <Tooltip>
                                <TooltipTrigger
                                  type="button"
                                  aria-label={t.availabilityInfo}
                                  className="text-muted-foreground hover:text-foreground"
                                >
                                  <Info className="size-3.5" />
                                </TooltipTrigger>
                                <TooltipContent className="max-w-72 flex-col items-start gap-2 text-start">
                                  <p className="font-medium">
                                    {t.inStock}: {p.onHand} {unitLabel(p.unit)}
                                  </p>
                                  {p.warehouses.length > 0 ? (
                                    <ul className="space-y-0.5 text-background/80">
                                      {p.warehouses.map((w) => (
                                        <li key={w.name} className="tabular-nums">
                                          {w.name}: {w.quantity} {unitLabel(p.unit)}
                                        </li>
                                      ))}
                                    </ul>
                                  ) : (
                                    <p className="text-background/70">{t.noStock}</p>
                                  )}
                                </TooltipContent>
                              </Tooltip>
                            </span>
                          </td>
                          <td>
                            <Input
                              inputMode="decimal"
                              value={qty}
                              disabled={!vendorId}
                              aria-label={t.quantity}
                              onChange={(e) => setDraft((d) => ({ ...d, [p.id]: e.target.value }))}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  addAndResume(p.id);
                                }
                              }}
                              className={cn(
                                "text-end tabular-nums",
                                invalid && "border-destructive",
                              )}
                              aria-invalid={invalid}
                            />
                          </td>
                          <td className="text-end">
                            <Button
                              type="button"
                              variant="outline"
                              size="icon-sm"
                              aria-label={t.add}
                              disabled={disabled}
                              onClick={() => addLine(p.id)}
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
          }
          order={
            <Panel
              title={t.lines}
              meta={
                lines.length > 0 && (
                  <span className="text-xs text-muted-foreground tabular-nums">{lines.length}</span>
                )
              }
              footer={
                lines.length > 0 && (
                  <LineTotals
                    gross={grossTotal}
                    grand={grandTotal}
                    discountPct={discountPct}
                    onDiscountChange={setDiscountPct}
                    currency={currency}
                    locale={locale}
                    discountError={err("discountPct")}
                    t={t}
                  />
                )
              }
            >
              <LineList
                lines={lines}
                lookup={(l) => {
                  const p = known.get(l.productId);
                  return { ref: p?.ref, label: p?.label ?? l.description };
                }}
                onPatch={patchLine}
                onRemove={removeLine}
                totalFor={(l) => lineTotal(l, docDiscount)}
                currency={currency}
                locale={locale}
                lastAdded={lastAdded}
                t={{
                  quantity: t.quantity,
                  price: t.price,
                  discount: t.discount,
                  tax: t.tax,
                  lineTotal: t.lineTotal,
                  remove: t.remove,
                  noLines: t.noLines,
                  product: t.pickProducts,
                }}
              />
            </Panel>
          }
        />
      </form>
    </TooltipProvider>
  );
}
