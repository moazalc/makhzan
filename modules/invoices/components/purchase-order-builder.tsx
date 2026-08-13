"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Plus, Trash2, Search, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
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
import { formatMoney } from "@/lib/format";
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
import type { EditTarget } from "./order-builder";
import { PriceHistoryTooltip, type PriceHistoryEntry } from "./price-history-tooltip";

export type VendorOption = { id: string; code: string; name: string; currency: string };

// Row shape flows from the server action's return type (kept in lockstep with the
// service without importing the server-only module). Same shape as the sale
// picker, so the fields line up — we just read `costPriceBase` instead of sell price.
type PurchaseProduct = Awaited<
  ReturnType<typeof searchPurchasableProductsAction>
>["rows"][number];

type Line = {
  productId: string;
  description: string;
  quantity: string;
  unitPrice: string;
  discountPct: string;
  taxRate: string;
};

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
// sell price. Shared logic (search/line math) lives in the service layer.
export function PurchaseOrderBuilder({
  heading,
  vendors,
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
  vendors: VendorOption[];
  initialProducts: PurchaseProduct[];
  initialTotal: number;
  pageSize: number;
  locale: Locale;
  /** The books' currency — `costPriceBase` is denominated in it, and the rate
   *  below converts the document INTO it. */
  baseCurrency: string;
  /** Today's rate per currency code, for prefilling. Null where none is on file. */
  dailyRates: Record<string, string | null>;
  edit?: EditTarget;
  extraProducts?: PurchaseProduct[]; // products already on the draft — see OrderBuilder
}) {
  const dict = useDict();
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

  const [vendorId, setVendorId] = useState(edit?.customerId ?? "");
  const [note, setNote] = useState(edit?.note ?? "");
  const [discountPct, setDiscountPct] = useState(edit?.discountPct ?? "0");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [lines, setLines] = useState<Line[]>(edit?.lines ?? []);
  const [currencyOverride, setCurrencyOverride] = useState<string | null>(
    edit?.currency ?? null,
  );
  const [exchangeRate, setExchangeRate] = useState(edit?.exchangeRate ?? "");

  // --- Server-side product search + pagination -----------------------------
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [products, setProducts] = useState<PurchaseProduct[]>(initialProducts);
  const [total, setTotal] = useState(initialTotal);
  const [loading, setLoading] = useState(false);
  const [known, setKnown] = useState<Map<string, PurchaseProduct>>(
    () => new Map([...initialProducts, ...extraProducts].map((p) => [p.id, p])),
  );
  const reqId = useRef(0);
  const firstRun = useRef(true);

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
  const [priceHistory, setPriceHistory] = useState<
    Record<string, PriceHistoryEntry[]> | undefined
  >(undefined);
  const pageIds = useMemo(() => products.map((p) => p.id).join(","), [products]);
  useEffect(() => {
    if (!vendorId || !pageIds) {
      setPriceHistory(undefined);
      return;
    }
    let active = true;
    getPriceHistoryAction({
      partyId: vendorId,
      productIds: pageIds.split(","),
      direction: "PURCHASE",
    })
      .then((h) => {
        if (active) setPriceHistory(h);
      })
      .catch(() => {
        if (active) setPriceHistory(undefined);
      });
    return () => {
      active = false;
    };
  }, [vendorId, pageIds]);

  const historyLabels = {
    trigger: t.priceHistoryInfo,
    title: t.priceHistoryTitle,
    empty: t.noPriceHistory,
    was: t.priceWas,
  };

  // The vendor's currency is a SUGGESTION, not a lock — see OrderBuilder.
  const suggested = vendors.find((v) => v.id === vendorId)?.currency ?? baseCurrency;
  const currency = currencyOverride ?? suggested;
  const dailyRate = dailyRates[currency] ?? null;

  const inLine = (productId: string) => lines.some((l) => l.productId === productId);

  const addLine = (productId: string) => {
    const p = known.get(productId);
    const qty = draft[productId];
    if (!p || !qty || Number(qty) <= 0) return;
    setLines((prev) => {
      const i = prev.findIndex((l) => l.productId === productId);
      const line: Line = {
        productId,
        description: p.label,
        quantity: qty,
        // Buying prefills from cost, not sell price — but only when the order is
        // in base currency, because `costPriceBase` IS base. Prefilling a dinar
        // cost into a dollar unit-price field is exactly the class of mistake
        // Phase 3.5 exists to stop, so an FX order starts the price at 0 and the
        // buyer types what the vendor actually quoted.
        unitPrice: (currency === baseCurrency && p.costPriceBase) || "0",
        discountPct: "0",
        taxRate: p.taxRate || "0",
      };
      if (i >= 0) {
        const copy = [...prev];
        copy[i] = { ...copy[i], quantity: qty };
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

  // Clamped for the preview only — the server rejects anything outside 0–100.
  const docDiscount = Math.min(Math.max(Number(discountPct) || 0, 0), 100);
  const grossTotal = lines.reduce((s, l) => s + lineTotal(l, 0), 0);
  const grandTotal = lines.reduce((s, l) => s + lineTotal(l, docDiscount), 0);
  const canSubmit = Boolean(vendorId && lines.length > 0);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  const payload = useMemo(
    () =>
      JSON.stringify({
        customerId: vendorId, // the counterparty column is shared (holds the vendor)
        currency,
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
    [vendorId, currency, exchangeRate, dailyRate, note, discountPct, lines],
  );

  return (
    <form action={formAction} className="space-y-8">
      <input type="hidden" name="payload" value={payload} />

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
      {edit && <input type="hidden" name="documentId" value={edit.id} />}

      {formError && (
        <ErrorBanner>{formError}</ErrorBanner>
      )}

      {/* Vendor */}
      <div className="max-w-md space-y-2">
        <Label htmlFor="vendor">{t.vendor}</Label>
        <Select id="vendor" value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
          <option value="" disabled>
            {t.selectVendor}
          </option>
          {vendors.map((v) => (
            <option key={v.id} value={v.id}>
              {v.code} · {v.name} ({v.currency})
            </option>
          ))}
        </Select>
      </div>

      {/* Currency + rate. Prefilled from the vendor, editable — see OrderBuilder. */}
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

      {/* Note sits with the other document-level fields, above the lines and the
          picker — at the bottom nobody scrolled far enough to see it. */}
      <div className="max-w-xl space-y-2">
        <Label htmlFor="po-note">{t.note}</Label>
        <Textarea id="po-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
      </div>

      {/* Selected lines */}
      <section className="space-y-3">
        {/* The total moved into the totals block below, which owns the
            discount input and the derived discount amount. */}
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
                  return (
                    <tr key={line.productId} className="border-t border-foreground/5">
                      <td className="px-3 py-2">
                        <span className="font-mono text-xs text-muted-foreground">{p?.ref}</span>{" "}
                        {p?.label ?? line.description}
                      </td>
                      <td className="px-2 py-1.5">
                        <Input
                          inputMode="decimal"
                          value={line.quantity}
                          onChange={(e) => patchLine(line.productId, { quantity: e.target.value })}
                          className="text-end tabular-nums"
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

        {/* Document-level discount + totals. On the purchase side this also
            lowers the cost the goods are received at, since the receipt derives
            its unit cost from these line nets. */}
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
            {vendorId ? t.pickHint : t.selectVendorFirst}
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

        {/* Capped and scrolled internally, sticky header — see OrderBuilder. */}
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
                <th className="px-3 py-2 text-end font-medium">{t.price}</th>
                <th className="px-3 py-2 text-end font-medium">{t.onHand}</th>
                <th className="w-40 px-3 py-2 text-end font-medium">{t.quantity}</th>
                <th className="w-12 px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {products.map((p) => {
                const qty = draft[p.id] ?? "";
                const invalid = qty !== "" && Number(qty) <= 0;
                const disabled = !vendorId || qty === "" || invalid;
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
                    {/* Moving-average cost, with the ⓘ showing what this vendor
                        actually charged on the last few invoices. */}
                    <td className="px-3 py-2 text-end tabular-nums text-muted-foreground">
                      <span className="inline-flex items-center justify-end gap-1.5">
                        {formatMoney(p.costPriceBase, baseCurrency, locale)}
                        <PriceHistoryTooltip
                          entries={priceHistory?.[p.id] ?? (priceHistory ? [] : undefined)}
                          locale={locale}
                          labels={historyLabels}
                          hrefFor={(id) => `/invoices/purchases/${id}`}
                        />
                      </span>
                    </td>
                    <td className="px-3 py-2 text-end tabular-nums text-muted-foreground">
                      {p.onHand} <span className="text-xs">{unitLabel(p.unit)}</span>
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        inputMode="decimal"
                        value={qty}
                        disabled={!vendorId}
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
                  <td colSpan={10} className="px-3 py-8 text-center text-muted-foreground">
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
  );
}
