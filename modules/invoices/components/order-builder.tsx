"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Plus, Trash2, Search, Info, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { PageActions, PageHeader, type PageHeading } from "@/components/layout/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CurrencySelect } from "@/components/ui/currency-select";
import { DocumentDiscountField } from "@/components/ui/document-discount-field";
import { RateField } from "@/components/ui/rate-field";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import { cn } from "@/lib/utils";
import { PriceHistoryTooltip, type PriceHistoryEntry } from "./price-history-tooltip";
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

type Line = {
  productId: string;
  description: string;
  quantity: string;
  unitPrice: string;
  discountPct: string;
  taxRate: string;
};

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
}) {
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

  const [customerId, setCustomerId] = useState(edit?.customerId ?? "");
  const [note, setNote] = useState(edit?.note ?? "");
  const [discountPct, setDiscountPct] = useState(edit?.discountPct ?? "0");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [lines, setLines] = useState<Line[]>(edit?.lines ?? []);
  const [currencyOverride, setCurrencyOverride] = useState<string | null>(
    edit?.currency ?? null,
  );
  const [exchangeRate, setExchangeRate] = useState(edit?.exchangeRate ?? "");

  // --- Server-side product search + pagination -----------------------------
  const [q, setQ] = useState(""); // live input
  const [query, setQuery] = useState(""); // debounced, sent to the server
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
  const [priceHistory, setPriceHistory] = useState<
    Record<string, PriceHistoryEntry[]> | undefined
  >(undefined);
  const pageIds = useMemo(() => products.map((p) => p.id).join(","), [products]);
  useEffect(() => {
    if (!customerId || !pageIds) {
      setPriceHistory(undefined);
      return;
    }
    let active = true;
    getPriceHistoryAction({
      partyId: customerId,
      productIds: pageIds.split(","),
      direction: "SALE",
    })
      .then((h) => {
        if (active) setPriceHistory(h);
      })
      .catch(() => {
        // Informational only — a failed lookup hides the icon, it never blocks
        // the order.
        if (active) setPriceHistory(undefined);
      });
    return () => {
      active = false;
    };
  }, [customerId, pageIds]);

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
  const availableOf = (productId: string) => Number(known.get(productId)?.available ?? 0);

  const inLine = (productId: string) => lines.some((l) => l.productId === productId);

  // Which price tier the line prefills from. Both figures are shown in the
  // picker and both are clickable, so selling at bulk is a click rather than
  // retyping the number into the line — which was the only way before.
  type Tier = "retail" | "bulk";
  const priceOf = (p: OrderProduct, tier: Tier) =>
    (tier === "bulk" ? p.sellPrice : p.retailPrice) || "0";

  const addLine = (productId: string, tier: Tier = "retail") => {
    const p = known.get(productId);
    const qty = draft[productId];
    if (!p || !qty || Number(qty) <= 0) return;
    setLines((prev) => {
      const i = prev.findIndex((l) => l.productId === productId);
      const line: Line = {
        productId,
        description: p.label,
        quantity: qty,
        unitPrice: priceOf(p, tier),
        discountPct: "0",
        taxRate: p.taxRate || "0",
      };
      if (i >= 0) {
        // Re-adding tops up the quantity; the tier comes along because picking
        // "bulk" on a row already on the order is a re-price, not a no-op. A
        // price typed by hand into the line is still overwritten — the click
        // was explicit.
        const copy = [...prev];
        copy[i] = { ...copy[i], quantity: qty, unitPrice: priceOf(p, tier) };
        return copy;
      }
      return [...prev, line];
    });
    setDraft((d) => ({ ...d, [productId]: "" }));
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
    [customerId, currency, exchangeRate, dailyRate, note, discountPct, lines],
  );

  return (
    <TooltipProvider>
      <form action={formAction} className="space-y-8">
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

        {formError && (
          <ErrorBanner>{formError}</ErrorBanner>
        )}

        {/* Customer */}
        <div className="max-w-md space-y-2">
          <Label htmlFor="customer">{t.customer}</Label>
          <Select id="customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="" disabled>
              {t.selectCustomer}
            </option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.name} ({c.currency})
              </option>
            ))}
          </Select>
        </div>

        {/* Currency + rate. The currency prefills from the customer and stays
            editable; the rate field appears only when it isn't the base one. */}
        <div className="grid max-w-md gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="currency">{dict.money.rates.fields.currency}</Label>
            <CurrencySelect
              id="currency"
              value={currency}
              onChange={(e) => {
                setCurrencyOverride(e.target.value);
                setExchangeRate("");
              }}
            />
          </div>
          <RateField
            id="exchangeRate"
            name="exchangeRateDisplay"
            from={currency}
            to={baseCurrency}
            amount={String(grandTotal)}
            dailyRate={dailyRate}
            value={exchangeRate || dailyRate || ""}
            onValueChange={setExchangeRate}
            error={err("exchangeRate")}
          />
        </div>

        {/* Note sits up here with the other document-level fields, ABOVE the
            lines and the picker. At the bottom it was past a screenful of
            catalogue and nobody ever saw it. */}
        <div className="max-w-xl space-y-2">
          <Label htmlFor="order-note">{t.note}</Label>
          <Textarea id="order-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
        </div>

        {/* Last order banner — what this customer bought last time. */}
        {lastOrder && (
          <div className="rounded-lg border border-foreground/10 bg-muted/40 px-4 py-3 text-sm">
            <div className="mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="font-medium">{t.lastOrderTitle}</span>
              <span className="font-mono text-xs text-muted-foreground">{lastOrder.ref}</span>
              <span className="text-xs text-muted-foreground">
                · {new Date(lastOrder.date).toLocaleDateString(locale)}
              </span>
            </div>
            <ul className="flex flex-wrap gap-x-4 gap-y-0.5 text-muted-foreground">
              {lastOrder.lines.map((l, i) => (
                <li key={i} className="tabular-nums">
                  <span className="font-medium text-foreground">{l.quantity}</span>
                  <span className="mx-1">×</span>
                  {l.label}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Selected lines */}
        <section className="space-y-3">
          {/* The total used to sit here; it moved into the totals block below,
              which owns the discount input and the derived discount amount. */}
          <h2 className="text-sm font-semibold">{t.lines}</h2>
          {lines.length === 0 ? (
            <p className="rounded-lg border border-dashed border-foreground/15 px-3 py-6 text-center text-sm text-muted-foreground">
              {t.noLines}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-start font-medium">{t.pickProducts}</th>
                    <th className="w-24 px-3 py-2 text-end font-medium">{t.quantity}</th>
                    <th className="w-28 px-3 py-2 text-end font-medium">{t.price}</th>
                    <th className="w-20 px-3 py-2 text-end font-medium">{t.discount}</th>
                    <th className="w-20 px-3 py-2 text-end font-medium">{t.tax}</th>
                    <th className="w-32 px-3 py-2 text-end font-medium">{t.lineTotal}</th>
                    <th className="w-12 px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => {
                    const p = known.get(line.productId);
                    const over = Number(line.quantity) > availableOf(line.productId);
                    return (
                      <tr key={line.productId} className="border-t border-foreground/5">
                        <td className="px-3 py-2">
                          <span className="font-mono text-xs text-muted-foreground">{p?.ref}</span>{" "}
                          {p?.label ?? line.description}
                          {over && (
                            <span className="ms-2 text-xs text-warning">
                              {t.overAvailable}
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            inputMode="decimal"
                            value={line.quantity}
                            onChange={(e) => patchLine(line.productId, { quantity: e.target.value })}
                            className={cn("text-end tabular-nums", over && "border-warning")}
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            inputMode="decimal"
                            value={line.unitPrice}
                            onChange={(e) => patchLine(line.productId, { unitPrice: e.target.value })}
                            className="text-end tabular-nums"
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            inputMode="decimal"
                            value={line.discountPct}
                            onChange={(e) => patchLine(line.productId, { discountPct: e.target.value })}
                            className="text-end tabular-nums"
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            inputMode="decimal"
                            value={line.taxRate}
                            onChange={(e) => patchLine(line.productId, { taxRate: e.target.value })}
                            className="text-end tabular-nums"
                          />
                        </td>
                        <td className="px-3 py-2 text-end tabular-nums">
                          {formatMoney(lineTotal(line, docDiscount), currency, locale)}
                        </td>
                        <td className="px-3 py-2 text-end">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t.remove}
                            onClick={() => removeLine(line.productId)}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Document-level discount + totals. The input sits with the totals
              because that's the number it changes; every line above re-prices
              live, since the discount is folded into the lines server-side too. */}
          {lines.length > 0 && (
            <div className="flex justify-end">
              <dl className="w-full max-w-sm space-y-2 rounded-lg border border-foreground/10 bg-muted/30 px-4 py-3 text-sm">
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-muted-foreground">{t.linesTotal}</dt>
                  <dd className="tabular-nums">{formatMoney(grossTotal, currency, locale)}</dd>
                </div>
                <DocumentDiscountField
                  id="doc-discount"
                  value={discountPct}
                  onValueChange={setDiscountPct}
                  gross={grossTotal}
                  currency={currency}
                  label={t.docDiscount}
                  hint={t.docDiscountHint}
                  tooLargeLabel={t.docDiscountTooLarge}
                  error={err("discountPct")}
                />
                {docDiscount > 0 && (
                  <div className="flex items-baseline justify-between gap-4">
                    <dt className="text-muted-foreground">{t.docDiscountAmount}</dt>
                    <dd className="tabular-nums text-muted-foreground">
                      −{formatMoney(grossTotal - grandTotal, currency, locale)}
                    </dd>
                  </div>
                )}
                <div className="flex items-baseline justify-between gap-4 border-t border-foreground/10 pt-2 font-medium">
                  <dt>{t.total}</dt>
                  <dd className="tabular-nums">{formatMoney(grandTotal, currency, locale)}</dd>
                </div>
              </dl>
            </div>
          )}
        </section>

        {/* Product picker */}
        <section className="space-y-3">
          <div>
            <h2 className="text-sm font-semibold">{t.pickProducts}</h2>
            <p className="text-xs text-muted-foreground">
              {customerId ? t.pickHint : t.selectCustomerFirst}
            </p>
          </div>

          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="ps-9 pe-9"
            />
            {loading && (
              <Loader2 className="absolute end-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
            )}
          </div>

          {/* Capped and scrolled internally: a full catalogue page otherwise
              pushes the totals and the note off the bottom of the screen. The
              header row sticks so the columns stay named while you scroll —
              which needs an OPAQUE background, not the translucent muted/80. */}
          <div className="max-h-96 overflow-auto rounded-lg ring-1 ring-foreground/10">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-muted/80 text-muted-foreground backdrop-blur">
                <tr>
                  <th className="px-3 py-2 text-start font-medium">{pc.ref}</th>
                  <th className="px-3 py-2 text-start font-medium">{pc.label}</th>
                  <th className="px-3 py-2 text-start font-medium">{pc.alternativeNumber}</th>
                  <th className="px-3 py-2 text-start font-medium">{pc.oemNumber}</th>
                  <th className="px-3 py-2 text-start font-medium">{pc.manufacturer}</th>
                  <th className="px-3 py-2 text-start font-medium">{pc.carName}</th>
                  <th className="px-3 py-2 text-end font-medium">{pc.retailPrice}</th>
                  <th className="px-3 py-2 text-end font-medium">{t.bulk}</th>
                  <th className="px-3 py-2 text-end font-medium">{t.available}</th>
                  <th className="w-40 px-3 py-2 text-end font-medium">{t.quantity}</th>
                  <th className="w-12 px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {products.map((p) => {
                  const avail = Number(p.available);
                  const qty = draft[p.id] ?? "";
                  const invalid = qty !== "" && Number(qty) <= 0;
                  const disabled = !customerId || qty === "" || invalid;
                  const hasReservations = p.reservations.length > 0;
                  return (
                    <tr
                      key={p.id}
                      className={cn("border-t border-foreground/5", inLine(p.id) && "bg-muted/40")}
                    >
                      <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{p.ref}</td>
                      <td className="px-3 py-2">{p.label}</td>
                      <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                        {p.alternativeNumber ?? "—"}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                        {p.oemNumber ?? "—"}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{p.manufacturer ?? "—"}</td>
                      <td className="px-3 py-2 text-muted-foreground">{p.carName ?? "—"}</td>
                      {/* Both tiers are add-buttons: clicking a figure adds the
                          line at THAT price. The ⓘ beside each shows what this
                          customer actually paid last time. */}
                      <td className="px-3 py-2 text-end tabular-nums">
                        <span className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={disabled}
                            title={t.addAtRetail}
                            onClick={() => addLine(p.id, "retail")}
                            className="rounded px-1 underline decoration-dotted underline-offset-4 hover:bg-muted disabled:cursor-not-allowed disabled:no-underline disabled:opacity-60"
                          >
                            {formatMoney(p.retailPrice, p.currency, locale)}
                          </button>
                          <PriceHistoryTooltip
                            entries={priceHistory?.[p.id] ?? (priceHistory ? [] : undefined)}
                            locale={locale}
                            labels={historyLabels}
                            hrefFor={(id) => `/invoices/${id}`}
                          />
                        </span>
                      </td>
                      <td className="px-3 py-2 text-end tabular-nums text-muted-foreground">
                        <button
                          type="button"
                          disabled={disabled}
                          title={t.addAtBulk}
                          onClick={() => addLine(p.id, "bulk")}
                          className="rounded px-1 underline decoration-dotted underline-offset-4 hover:bg-muted disabled:cursor-not-allowed disabled:no-underline disabled:opacity-60"
                        >
                          {formatMoney(p.sellPrice, p.currency, locale)}
                        </button>
                      </td>
                      <td className="px-3 py-2 text-end tabular-nums">
                        <span className="inline-flex items-center justify-end gap-1.5">
                          <span
                            className={cn(
                              "font-medium",
                              hasReservations
                                ? "text-blue-600 dark:text-blue-500" // some stock is reserved
                                : avail <= 0
                                  ? "text-destructive" // nothing available
                                  : "text-success", // available
                            )}
                          >
                            {avail} <span className="text-xs text-muted-foreground">{unitLabel(p.unit)}</span>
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
                      <td className="px-3 py-2">
                        <Input
                          inputMode="decimal"
                          value={qty}
                          disabled={!customerId}
                          onChange={(e) => setDraft((d) => ({ ...d, [p.id]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              addLine(p.id);
                            }
                          }}
                          className={cn("text-end tabular-nums", invalid && "border-destructive")}
                          aria-invalid={invalid}
                        />
                      </td>
                      <td className="px-3 py-2 text-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t.add}
                          disabled={disabled}
                          onClick={() => addLine(p.id)}
                        >
                          <Plus className="size-4" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
                {products.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-3 py-8 text-center text-muted-foreground">
                      {dict.dataTable.empty}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span className="tabular-nums">{total}</span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label={t.prev}
                disabled={page <= 1 || loading}
                onClick={() => setPage((n) => Math.max(1, n - 1))}
              >
                <ChevronLeft className="size-4" />
              </Button>
              <span className="tabular-nums">
                {page} / {pageCount}
              </span>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label={t.next}
                disabled={page >= pageCount || loading}
                onClick={() => setPage((n) => Math.min(pageCount, n + 1))}
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>
          </div>
        </section>

      </form>
    </TooltipProvider>
  );
}
