"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Plus, Info } from "lucide-react";
import { useDict, useCalendar } from "@/components/providers/i18n-provider";
import { PageActions, PageHeader, type PageHeading } from "@/components/layout/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { CurrencySelect } from "@/components/ui/currency-select";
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
import { PriceHistoryTooltip, type PriceHistoryEntry } from "./price-history-tooltip";
import {
  BuilderWorkspace,
  PHONE_HIDDEN,
  PhoneLine,
  PRICE_COL,
  QTY_COL,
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
  NAME_CELL,
} from "@/components/builder/workspace";
import { LineList, LineTotals, PotentialProfit, type BuilderLine } from "./document-lines";
import { orderProfit } from "../order-profit";
import {
  createOrderAction,
  updateOrderAction,
  updateInvoiceAction,
  searchProductsAction,
  getLastOrderAction,
  getPriceHistoryAction,
  type FormState,
} from "../actions";

export type CustomerOption = { id: string; code: string; name: string; currency: string };

// Present only when the builder is editing an existing DRAFT rather than
// creating one. `kind` decides which document is being replaced; the two share
// this screen because their line shape is identical — an invoice raised from an
// order is a copy of it, so correcting one is the same act as correcting the other.
export type EditTarget = {
  id: string;
  kind: "order" | "invoice";
  customerId: string;
  note: string;
  /** `YYYY-MM-DD`, so an edit doesn't silently re-date the document to today. */
  date?: string;
  discountPct: string;
  /** The draft's own currency — it may already differ from the customer's. */
  currency: string;
  /** The rate it was last saved with, so an edit doesn't silently re-rate it. */
  exchangeRate: string;
  lines: Line[];
  backHref: string;
};

// Row shape flows from the server action's return type, so it stays in lockstep
// with the service without importing from the server-only module.
type OrderProduct = Awaited<ReturnType<typeof searchProductsAction>>["rows"][number];
type LastOrder = NonNullable<Awaited<ReturnType<typeof getLastOrderAction>>>;

type Line = BuilderLine;

const SEARCH_DEBOUNCE_MS = 300;

// Mirrors `lineAmounts` in the service (which stays authoritative): the
// whole-document discount multiplies each line on top of its own discount, and
// tax applies to what's left. Preview only — never rounded per line here.
// net = qty * price * (1 - disc%) * (1 - docDisc%); grand = net * (1 + tax%).
function lineNet(l: Line, docDiscountPct: number): number {
  const qty = Number(l.quantity) || 0;
  const price = Number(l.unitPrice) || 0;
  const disc = Number(l.discountPct) || 0;
  return qty * price * (1 - disc / 100) * (1 - docDiscountPct / 100);
}

function lineTotal(l: Line, docDiscountPct: number): number {
  const tax = Number(l.taxRate) || 0;
  return lineNet(l, docDiscountPct) * (1 + tax / 100);
}

export function OrderBuilder({
  heading,
  customers,
  initialProducts,
  initialTotal,
  pageSize,
  locale,
  baseCurrency,
  dailyRates,
  edit,
  extraProducts = [],
  initialCustomerId,
  initialQuery,
}: {
  /** Page title + crumbs. The builder renders the header itself — see PageHeading. */
  heading: PageHeading;
  customers: CustomerOption[];
  initialProducts: OrderProduct[];
  initialTotal: number;
  pageSize: number;
  locale: Locale;
  /** The books' currency — the rate below converts INTO it. */
  baseCurrency: string;
  /** Today's rate per currency code, for prefilling. Null where none is on file. */
  dailyRates: Record<string, string | null>;
  edit?: EditTarget;
  // Products already on the draft. They seed `known` without joining the picker
  // page, so an existing line still shows its ref and availability even when the
  // product is on another search page (or wouldn't be returned by one at all).
  extraProducts?: OrderProduct[];
  /** Preselected customer for a new order — "New order" from a party's page. */
  initialCustomerId?: string;
  /** The catalogue search to open on — "New order" from a product's page.
   *  `initialProducts` must already be that search's first page. */
  initialQuery?: string;
}) {
  const calendar = useCalendar();
  const dict = useDict();
  const t = dict.invoices.form;
  const pc = dict.products.columns; // shared product-column labels (ref/OEM/alt/mfr/car/price)
  const errors = dict.invoices.errors as Record<string, string>;
  const unitLabel = (u: string) => (dict.products.unit as Record<string, string>)[u] ?? "";

  const submitAction = !edit
    ? createOrderAction
    : edit.kind === "invoice"
      ? updateInvoiceAction
      : updateOrderAction;
  const [state, formAction, pending] = useActionState<FormState, FormData>(submitAction, {});

  const [customerId, setCustomerId] = useState(edit?.customerId ?? initialCustomerId ?? "");
  const [note, setNote] = useState(edit?.note ?? "");
  // Empty means "today", which is what the service defaults to. Kept empty
  // rather than prefilled with today's date so an untouched document is
  // recorded as undated-by-the-user rather than as a deliberate choice.
  const [date, setDate] = useState(edit?.date ?? "");
  const [discountPct, setDiscountPct] = useState(edit?.discountPct ?? "0");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [lines, setLines] = useState<Line[]>(edit?.lines ?? []);
  const [currencyOverride, setCurrencyOverride] = useState<string | null>(
    edit?.currency ?? null,
  );
  const [exchangeRate, setExchangeRate] = useState(edit?.exchangeRate ?? "");
  // The line most recently added, so the order pane can scroll it into view and
  // tint it — with the panes side by side the new line lands off-screen as soon
  // as the order is longer than the pane.
  const [lastAdded, setLastAdded] = useState<string | null>(null);

  // --- Server-side product search + pagination -----------------------------
  const [q, setQ] = useState(initialQuery ?? ""); // live input
  const [query, setQuery] = useState(initialQuery ?? ""); // debounced, sent to the server
  const [page, setPage] = useState(1);
  const [products, setProducts] = useState<OrderProduct[]>(initialProducts);
  const [total, setTotal] = useState(initialTotal);
  const [loading, setLoading] = useState(false);
  // Every product ever seen, so selected lines still render after their row
  // scrolls out of the current search page.
  const [known, setKnown] = useState<Map<string, OrderProduct>>(
    () => new Map([...initialProducts, ...extraProducts].map((p) => [p.id, p])),
  );
  const reqId = useRef(0);
  const firstRun = useRef(true);
  const searchRef = useRef<HTMLInputElement>(null);

  // Debounce the query; a new search always restarts at page 1.
  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(h);
  }, [q]);

  // Fetch on debounced-query/page change. The initial render is already seeded
  // from the server, so skip it. A monotonic id drops superseded responses.
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const id = ++reqId.current;
    setLoading(true);
    searchProductsAction({ q: query || undefined, page })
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

  // --- What this customer last paid, per product on screen -------------------
  // One request per (customer, picker page), not one per row. Keyed by product
  // id; a product absent from the map has never been sold to them. `undefined`
  // for the whole map means "no customer yet", which renders no icon at all.
  // The fetched map is stored WITH the key it was fetched for, and the value
  // the rows read is derived from that pairing. The obvious version — clearing
  // the state in the effect when there is no party — sets state synchronously
  // during an effect and cascades a render (react-hooks/set-state-in-effect);
  // deriving means a stale map for a previous party is simply not the current
  // key and is never shown, without a second render to throw it away.
  const [fetched, setFetched] = useState<{
    key: string;
    map: Record<string, PriceHistoryEntry[]>;
  } | null>(null);
  const pageIds = useMemo(() => products.map((p) => p.id).join(","), [products]);
  const historyKey = customerId && pageIds ? `${customerId}|${pageIds}` : null;
  // `undefined` means "no party yet", which renders no icon at all — distinct
  // from an empty map, which means "never sold to them".
  const priceHistory =
    historyKey && fetched?.key === historyKey ? fetched.map : undefined;

  useEffect(() => {
    if (!historyKey) return;
    let active = true;
    getPriceHistoryAction({
      partyId: customerId,
      productIds: pageIds.split(","),
      direction: "SALE",
    })
      .then((h) => {
        if (active) setFetched({ key: historyKey, map: h });
      })
      .catch(() => {
        // Informational only — a failed lookup hides the icon, it never blocks
        // the order.
        if (active) setFetched(null);
      });
    return () => {
      active = false;
    };
  }, [historyKey, customerId, pageIds]);

  const historyLabels = {
    trigger: t.priceHistoryInfo,
    title: t.priceHistoryTitle,
    empty: t.noPriceHistory,
    was: t.priceWas,
  };

  // --- Last order for the selected customer --------------------------------
  // Only when composing something new: while correcting an existing draft, what
  // the customer bought last time is noise, and the draft itself may be the
  // order the banner would be quoting back.
  const isEdit = Boolean(edit);
  const [lastOrder, setLastOrder] = useState<LastOrder | null>(null);
  useEffect(() => {
    let active = true;
    (async () => {
      const o = customerId && !isEdit ? await getLastOrderAction(customerId) : null;
      if (active) setLastOrder(o);
    })();
    return () => {
      active = false;
    };
  }, [customerId, isEdit]);

  // The customer's currency is a SUGGESTION, not a lock (spec §3.5.10): the
  // same customer can be billed in dollars one month and dinars the next, and
  // the document decides. `currencyOverride` is null until the user picks.
  const suggested = customers.find((c) => c.id === customerId)?.currency ?? baseCurrency;
  const currency = currencyOverride ?? suggested;
  const dailyRate = dailyRates[currency] ?? null;
  // The rate THIS DOCUMENT converts at: the one typed into the rate chip, else
  // the day's. It lives up here rather than beside its field because the
  // catalogue prices below are now quoted through it.
  const effectiveRate = exchangeRate || dailyRate || "";
  const availableOf = (productId: string) => Number(known.get(productId)?.available ?? 0);

  const inLine = (productId: string) => lines.some((l) => l.productId === productId);

  // A line is denominated in the DOCUMENT's currency; a catalogue price is
  // denominated in the PRODUCT's. The figure used to be copied across
  // untouched, so a part listed at 140 LYD clicked onto a dollar invoice became
  // $140 — a one-click ~9x overcharge, silent, with nothing in the UI to catch
  // it. The purchase builder already refuses the mirror-image mistake by
  // prefilling 0 rather than putting a dinar cost on a dollar line; the selling
  // side never got the same treatment.
  //
  // Both hops go through base, because that is the only currency every rate is
  // quoted against — `rateToBase` is "1 unit of X = N base":
  //   base = amount x rate(from)        doc = base / rate(to)
  // and the base currency's own rate is 1 by definition.
  const rateOf = (code: string): number | null => {
    if (code === baseCurrency) return 1;
    // The document's own currency takes the DOCUMENT's rate, never the day's,
    // so a price quoted in the catalogue matches the rate the invoice freezes.
    const raw = code === currency ? effectiveRate : dailyRates[code];
    const n = Number(raw);
    return raw && Number.isFinite(n) && n > 0 ? n : null;
  };

  /** `amount` (denominated in `from`) restated in the document's currency.
   *  Null when a rate is missing: a silent 1 is exactly how a 140-dinar part
   *  becomes $140, so the absence of a rate has to stay visible. */
  const inDocCurrency = (amount: string, from: string): string | null => {
    const n = Number(amount);
    if (!amount || !Number.isFinite(n)) return null;
    if (from === currency) return amount; // already there — don't round a typed figure
    const fromRate = rateOf(from);
    const toRate = rateOf(currency);
    if (fromRate == null || toRate == null) return null;
    return ((n * fromRate) / toRate).toFixed(2);
  };

  // Which price tier the line prefills from. Both figures are shown in the
  // catalogue and both are clickable, so selling at bulk is a click rather than
  // retyping the number into the line — which was the only way before.
  type Tier = "retail" | "bulk";
  /** The tier's list price, in the PRODUCT's own currency. */
  const listPriceOf = (p: OrderProduct, tier: Tier) =>
    (tier === "bulk" ? p.sellPrice : p.retailPrice) || "0";
  /** What that tier comes to on THIS document. Null when it can't be converted. */
  const priceOf = (p: OrderProduct, tier: Tier) =>
    inDocCurrency(listPriceOf(p, tier), p.currency);

  // The catalogue quotes in the DOCUMENT's currency, because the figure on the
  // button is the figure the click puts on the line — showing the list price in
  // the product's currency and then adding a converted one is how you get a
  // user who does not believe either number. An em-dash means "no rate on file",
  // which is a prompt to fill the rate chip in, not a price of nothing.
  const tierLabel = (p: OrderProduct, tier: Tier) => {
    const converted = priceOf(p, tier);
    return converted == null ? "—" : formatMoney(converted, currency, locale);
  };

  const addLine = (productId: string, tier: Tier = "retail") => {
    const p = known.get(productId);
    const qty = draft[productId];
    if (!p || !qty || Number(qty) <= 0) return;
    // No rate on file for one of the two currencies → the part still goes on
    // the order, priced 0, for the user to fill in. Same call the purchase
    // builder makes: an empty price is a visible gap, a wrong one is not.
    const price = priceOf(p, tier) ?? "0";
    setLines((prev) => {
      const i = prev.findIndex((l) => l.productId === productId);
      const line: Line = {
        productId,
        description: p.label,
        quantity: qty,
        unitPrice: price,
        discountPct: "0",
        taxRate: p.taxRate || "0",
      };
      if (i >= 0) {
        // Re-adding tops up the quantity; the tier comes along because picking
        // "bulk" on a row already on the order is a re-price, not a no-op. A
        // price typed by hand into the line is still overwritten — the click
        // was explicit.
        const copy = [...prev];
        copy[i] = { ...copy[i], quantity: qty, unitPrice: price };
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
    setLines((prev) => prev.map((l) => (l.productId === productId ? { ...l, ...patch } : l)));

  const removeLine = (productId: string) =>
    setLines((prev) => prev.filter((l) => l.productId !== productId));

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return errors[code] ?? code;
  };
  const formError = err("_form");

  // Out-of-range input is clamped for the PREVIEW only; the server rejects it
  // (schema `pct` allows 0–100), so a bad value can't quietly become a discount.
  const docDiscount = Math.min(Math.max(Number(discountPct) || 0, 0), 100);
  const grossTotal = lines.reduce((s, l) => s + lineTotal(l, 0), 0);
  const grandTotal = lines.reduce((s, l) => s + lineTotal(l, docDiscount), 0);
  // Average cost is held in base; restated at the document's rate, like prices.
  const costInDoc = rateOf(currency);
  const profit = orderProfit(lines, docDiscount, (i) => {
    const p = known.get(lines[i].productId);
    return p && costInDoc !== null ? Number(p.costPriceBase) / costInDoc : null;
  });
  const canSubmit = Boolean(customerId && lines.length > 0);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  const payload = useMemo(
    () =>
      JSON.stringify({
        customerId,
        currency,
        // Empty for a base-currency document; the service then takes the day's
        // rate, which for base is 1 by definition.
        exchangeRate: (exchangeRate || dailyRate || "").trim() || undefined,
        note: note.trim() || undefined,
        date: date.trim() || undefined,
        discountPct: discountPct.trim() || "0",
        lines: lines.map((l) => ({
          productId: l.productId,
          description: l.description,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          discountPct: l.discountPct || "0",
          taxRate: l.taxRate || "0",
        })),
      }),
    [customerId, currency, exchangeRate, dailyRate, note, date, discountPct, lines],
  );

  return (
    <TooltipProvider>
      {/* Picking a part and pricing it are two halves of one act, so the
          catalogue and the order sit side by side rather than a screenful
          apart. Each pane scrolls inside itself — see PANE_HEIGHT — so the page
          itself never scrolls and the totals never leave the screen. */}
      <form action={formAction} className="flex flex-col gap-3">
        <input type="hidden" name="payload" value={payload} />
        {edit && <input type="hidden" name="documentId" value={edit.id} />}

        {/* The header is rendered HERE, not by the page, because its buttons
            read `canSubmit`/`pending` — state that lives in this component. The
            page supplies the title and crumbs via `heading`. */}
        <PageHeader
          {...heading}
          meta={
            lines.length > 0 ? (
              <p className="text-sm tabular-nums text-muted-foreground">
                {t.total}:{" "}
                <span className="font-medium text-foreground">
                  {formatMoney(grandTotal, currency, locale)}
                </span>
              </p>
            ) : (
              heading.meta
            )
          }
          actions={
            <PageActions
              secondary={
                <Link
                  href={edit?.backHref ?? "/invoices/orders"}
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
            full-width rows at the top of the page; here they are one bar, with
            the ones that need a real editor behind a popover that shows their
            current value on its face. */}
        <DocBar>
          <DocField label={t.customer} htmlFor="customer" className="w-full sm:w-72">
            <PartySelect
              id="customer"
              value={customerId}
              onChange={setCustomerId}
              options={customers}
              placeholder={t.selectCustomer}
            />
          </DocField>

          <DocField label={dict.money.rates.fields.currency} htmlFor="currency" className="w-32">
            <CurrencySelect
              id="currency"
              value={currency}
              onChange={(e) => {
                setCurrencyOverride(e.target.value);
                setExchangeRate("");
              }}
            />
          </DocField>

          {/* RateField renders nothing when the document is already in base
              currency, so the chip only appears when there is a rate to set. */}
          {currency !== baseCurrency && (
            <DocPopover
              label={dict.money.rates.fields.rateToBase}
              summary={
                effectiveRate
                  ? // The leading 1 goes through formatNumber too, so the chip
                    // isn't half Arabic-Indic and half Latin digits.
                    `${formatNumber(1, locale)} ${currency} = ${formatNumber(effectiveRate, locale, { maximumFractionDigits: 6 })} ${baseCurrency}`
                  : undefined
              }
              filled={Boolean(effectiveRate)}
            >
              <RateField
                id="exchangeRate"
                name="exchangeRateDisplay"
                from={currency}
                to={baseCurrency}
                amount={String(grandTotal)}
                dailyRate={dailyRate}
                value={effectiveRate}
                onValueChange={setExchangeRate}
                error={err("exchangeRate")}
              />
            </DocPopover>
          )}

          <DocPopover
            label={t.documentDate}
            summary={date ? formatDate(date, { locale, calendar }) : undefined}
            filled={Boolean(date)}
          >
            <Input
              id="order-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
            <p className="mt-2 text-sm text-muted-foreground">{t.documentDateHint}</p>
            {err("date") && <p className="mt-1 text-sm text-destructive">{err("date")}</p>}
          </DocPopover>

          <DocPopover
            label={t.note}
            summary={note.trim() || undefined}
            filled={Boolean(note.trim())}
          >
            <Textarea
              id="order-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={4}
              placeholder={t.note}
            />
          </DocPopover>

          {/* What this customer bought last time. A chip rather than the banner
              it used to be: it is a prompt you consult once, not something worth
              a permanent strip across a screen that no longer scrolls. */}
          {lastOrder && (
            <DocPopover label={t.lastOrderTitle} summary={lastOrder.ref}>
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">
                  <span className="font-mono">{lastOrder.ref}</span> ·{" "}
                  {formatDate(lastOrder.date, { locale, calendar })}
                </p>
                <ul className="space-y-0.5 text-sm">
                  {lastOrder.lines.map((l, i) => (
                    <li key={i} className="tabular-nums">
                      <span className="font-medium">{l.quantity}</span>
                      <span className="mx-1 text-muted-foreground">×</span>
                      {l.label}
                    </li>
                  ))}
                </ul>
              </div>
            </DocPopover>
          )}
        </DocBar>

        <BuilderWorkspace
          tabs={{ catalogue: t.catalogue, order: t.lines, count: lines.length }}
          catalogue={
            <Panel
              title={t.catalogue}
              meta={
                !customerId ? (
                  <span className="text-xs text-warning">{t.selectCustomerFirst}</span>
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
                  <th className={cn(PRICE_COL, "text-end")}>{pc.retailPrice}</th>
                  <th className={cn(PHONE_HIDDEN, "w-20 text-end")}>{t.bulk}</th>
                  <th className={cn(PHONE_HIDDEN, "w-24 text-end")}>{t.available}</th>
                  <th className={cn(QTY_COL, "text-end")}>{t.quantity}</th>
                  <th className="w-10" />
                </CatalogueHead>
                <CatalogueBody>
                  {products.length === 0 ? (
                    <CatalogueEmpty colSpan={11}>{dict.dataTable.empty}</CatalogueEmpty>
                  ) : (
                    products.map((p) => {
                      const avail = Number(p.available);
                      const qty = draft[p.id] ?? "";
                      const invalid = qty !== "" && Number(qty) <= 0;
                      const disabled = !customerId || qty === "" || invalid;
                      const hasReservations = p.reservations.length > 0;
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
                              <button
                                type="button"
                                disabled={disabled}
                                title={t.addAtBulk}
                                onClick={() => addLine(p.id, "bulk")}
                                className="underline decoration-dotted underline-offset-4 disabled:no-underline"
                              >
                                {t.bulk} {tierLabel(p, "bulk")}
                              </button>
                              <span className={availabilityTone(avail, hasReservations)}>
                                {t.available} {avail} {unitLabel(p.unit)}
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
                          {/* Both tiers are add-buttons: clicking a figure adds
                              the line at THAT price. The ⓘ beside retail shows
                              what this customer actually paid last time. */}
                          <td className="text-end tabular-nums">
                            <span className="inline-flex items-center justify-end gap-1">
                              <button
                                type="button"
                                disabled={disabled}
                                title={t.addAtRetail}
                                onClick={() => addLine(p.id, "retail")}
                                className="rounded px-1 underline decoration-dotted underline-offset-4 hover:bg-muted disabled:cursor-not-allowed disabled:no-underline disabled:opacity-60"
                              >
                                {tierLabel(p, "retail")}
                              </button>
                              <PriceHistoryTooltip
                                entries={priceHistory?.[p.id] ?? (priceHistory ? [] : undefined)}
                                locale={locale}
                                labels={historyLabels}
                                hrefFor={(id) => `/invoices/${id}`}
                              />
                            </span>
                          </td>
                          <td className={cn(PHONE_HIDDEN, "text-end tabular-nums text-muted-foreground")}>
                            <button
                              type="button"
                              disabled={disabled}
                              title={t.addAtBulk}
                              onClick={() => addLine(p.id, "bulk")}
                              className="rounded px-1 underline decoration-dotted underline-offset-4 hover:bg-muted disabled:cursor-not-allowed disabled:no-underline disabled:opacity-60"
                            >
                              {tierLabel(p, "bulk")}
                            </button>
                          </td>
                          <td className={cn(PHONE_HIDDEN, "text-end tabular-nums")}>
                            <span className="inline-flex items-center justify-end gap-1">
                              <span className={cn("font-medium", availabilityTone(avail, hasReservations))}>
                                {avail}{" "}
                                <span className="text-xs text-muted-foreground">
                                  {unitLabel(p.unit)}
                                </span>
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
                                  <div className="space-y-0.5">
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
                                  </div>
                                  {hasReservations && (
                                    <div className="space-y-0.5 border-t border-background/20 pt-1.5">
                                      <p className="font-medium">
                                        {t.reservedTitle}: {p.reserved} {unitLabel(p.unit)}
                                      </p>
                                      <ul className="space-y-0.5 text-background/80">
                                        {p.reservations.map((r) => (
                                          <li key={r.orderId} className="tabular-nums">
                                            {r.quantity} — {r.customerName}{" "}
                                            <span className="font-mono">({r.orderRef})</span>
                                          </li>
                                        ))}
                                      </ul>
                                    </div>
                                  )}
                                </TooltipContent>
                              </Tooltip>
                            </span>
                          </td>
                          <td>
                            <Input
                              inputMode="decimal"
                              value={qty}
                              disabled={!customerId}
                              aria-label={t.quantity}
                              onChange={(e) =>
                                setDraft((d) => ({ ...d, [p.id]: e.target.value }))
                              }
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
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {lines.length}
                  </span>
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
                    extra={
                      <PotentialProfit
                        profit={profit}
                        currency={currency}
                        locale={locale}
                        missingRate={costInDoc === null}
                        t={t}
                      />
                    }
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
                warningFor={(l) =>
                  Number(l.quantity) > availableOf(l.productId) ? t.overAvailable : undefined
                }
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

/** Blue when some stock is reserved, red when none is available, green otherwise. */
function availabilityTone(available: number, reserved: boolean) {
  if (reserved) return "text-blue-600 dark:text-blue-500";
  return available <= 0 ? "text-destructive" : "text-success";
}
