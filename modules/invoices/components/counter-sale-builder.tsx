"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useDict, useMainCurrency } from "@/components/providers/i18n-provider";
import { PageActions, PageHeader } from "@/components/layout/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { AmountField } from "@/components/ui/amount-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import { cn } from "@/lib/utils";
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
import { LineList, LineTotals, PotentialProfit, type BuilderLine } from "./document-lines";
import { orderProfit, mainCostIn } from "../order-profit";
import { useDailyRate, useShownRates } from "@/components/providers/rates-provider";
import { RateField } from "@/components/ui/rate-field";
import { crossRate } from "@/lib/cross-rate";
import { searchProductsAction, sellAtCounterAction, type FormState } from "../actions";

// ---------------------------------------------------------------------------
// The counter (بيع نقدي) — one screen, one button, one transaction.
//
// Deliberately NOT the order builder with a flag. That screen exists to compose
// a document for a KNOWN party: it quotes the price this customer paid last
// time, warns about stock reserved against other orders, and bills in whatever
// currency was agreed with them. None of that means anything for a stranger who
// will be gone in two minutes, and carrying it here would make the fast path
// wear the slow path's furniture.
//
// What is here instead is what a counter actually needs: find the part, take
// the money, print. The three document fields are chosen once at the start of a
// shift and then left alone.
// ---------------------------------------------------------------------------

type CounterProduct = Awaited<ReturnType<typeof searchProductsAction>>["rows"][number];
type Line = BuilderLine;

export type WarehouseOption = { id: string; name: string };
export type AccountOption = { id: string; name: string; currency: string };

/** Mirrors MAX_ROUNDING in the service. */
const MAX_ROUNDING = 0.01;

const SEARCH_DEBOUNCE_MS = 300;
/** Mirrors SELLABLE_PAGE_SIZE in the service, which drives the picker's paging. */
const PAGE_SIZE = 20;

/** Mirrors `lineAmounts` in the service, which stays authoritative. */
function lineNet(l: Line, docDiscountPct: number): number {
  const qty = Number(l.quantity) || 0;
  const price = Number(l.unitPrice) || 0;
  const disc = Number(l.discountPct) || 0;
  return qty * price * (1 - disc / 100) * (1 - docDiscountPct / 100);
}

function lineTotal(l: Line, docDiscountPct: number): number {
  return lineNet(l, docDiscountPct) * (1 + (Number(l.taxRate) || 0) / 100);
}

export function CounterSaleBuilder({
  warehouses,
  accounts,
  initialProducts,
  initialTotal,
  locale,
}: {
  warehouses: WarehouseOption[];
  accounts: AccountOption[];
  initialProducts: CounterProduct[];
  initialTotal: number;
  locale: Locale;
}) {
  const dict = useDict();
  // The sale is always in the main currency; only the money taken may be another.
  const currency = useMainCurrency();
  const t = dict.invoices.counter;
  const ob = dict.invoices.form;
  const pc = dict.products.columns;

  const [state, formAction, pending] = useActionState<FormState, FormData>(
    sellAtCounterAction,
    {},
  );

  // The shift's settings. Both are required by the schema, so both are seeded
  // with the only sensible default — the first of each — rather than an empty
  // option the counter has to clear before it can sell anything.
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? "");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const paidIn = accounts.find((a) => a.id === accountId)?.currency ?? currency;
  const payCurrencies = [...new Set(accounts.map((a) => a.currency))];
  const [walkInName, setWalkInName] = useState("");
  const [walkInPhone, setWalkInPhone] = useState("");
  const [note, setNote] = useState("");
  const [discountPct, setDiscountPct] = useState("0");
  // One rate for the sale, opened on the latest; and the cash, when rounded.
  const [typedRate, setTypedRate] = useState("");
  const [typedCash, setTypedCash] = useState<string | null>(null);
  const daily = useDailyRate(currency, paidIn);
  const rate = paidIn === currency ? "1" : typedRate || daily?.rate || "";
  const rates = useShownRates();

  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [lastAdded, setLastAdded] = useState<string | null>(null);

  // --- Catalogue search ----------------------------------------------------
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [products, setProducts] = useState<CounterProduct[]>(initialProducts);
  const [total, setTotal] = useState(initialTotal);
  const [loading, setLoading] = useState(false);
  const [known, setKnown] = useState<Map<string, CounterProduct>>(
    () => new Map(initialProducts.map((p) => [p.id, p])),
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

  // --- Currency ------------------------------------------------------------
  // Every part is priced in the sale's currency. One still listed in another
  // (from before the company had a main currency) is converted at the latest
  // rate, and shows a dash rather than a wrong figure when there is none.
  const inSaleCurrency = (amount: string, from: string): string | null => {
    const n = Number(amount);
    if (!amount || !Number.isFinite(n)) return null;
    if (from === currency) return amount;
    const cross = crossRate(rates, from, currency);
    return cross && (n * Number(cross.rate)).toFixed(2);
  };

  const listPriceOf = (p: CounterProduct, tier: "retail" | "bulk") =>
    (tier === "bulk" ? p.sellPrice : p.retailPrice) || "0";
  const priceOf = (p: CounterProduct, tier: "retail" | "bulk") =>
    inSaleCurrency(listPriceOf(p, tier), p.currency);

  const tierLabel = (p: CounterProduct, tier: "retail" | "bulk") => {
    const converted = priceOf(p, tier);
    return converted == null ? "—" : formatMoney(converted, currency, locale);
  };

  // --- Lines ---------------------------------------------------------------
  const inLine = (productId: string) => lines.some((l) => l.productId === productId);

  const addLine = (productId: string, tier: "retail" | "bulk") => {
    const p = known.get(productId);
    const quantity = draft[productId];
    if (!p || !quantity || Number(quantity) <= 0) return;
    // The counter sells at RETAIL by default and bulk on request — the reverse
    // of the order screen, because the person in front of you is buying one.
    // No rate on file for one of the two currencies → the part still goes on
    // the sale, priced 0, for the clerk to fill in: an empty price is a visible
    // gap, a wrong one is not.
    const unitPrice = priceOf(p, tier) ?? "0";
    setLines((prev) => {
      const existing = prev.find((l) => l.productId === productId);
      if (existing) {
        return prev.map((l) =>
          l.productId === productId
            ? { ...l, quantity: String(Number(l.quantity) + Number(quantity)) }
            : l,
        );
      }
      return [
        ...prev,
        {
          productId,
          description: p.label,
          quantity,
          unitPrice,
          discountPct: "0",
          taxRate: p.taxRate ?? "0",
        },
      ];
    });
    setDraft((d) => ({ ...d, [productId]: "" }));
    setLastAdded(productId);
  };

  // Adding puts the caret back in the search box with its text selected, so the
  // next part is one lookup away: type a ref, tab to quantity, Enter, type the
  // next ref. That loop IS the counter — it is why the search sits at the top
  // of its own pane rather than at the bottom of the page.
  const addAndResume = (productId: string, tier: "retail" | "bulk") => {
    addLine(productId, tier);
    searchRef.current?.select();
  };

  const patchLine = (productId: string, patch: Partial<Line>) => {
    setLines((prev) => prev.map((l) => (l.productId === productId ? { ...l, ...patch } : l)));
  };
  const removeLine = (productId: string) => {
    setLines((prev) => prev.filter((l) => l.productId !== productId));
  };

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const docDiscount = Number(discountPct) || 0;
  const gross = lines.reduce((s, l) => s + lineTotal(l, 0), 0);
  const grandTotal = lines.reduce((s, l) => s + lineTotal(l, docDiscount), 0);
  const profit = orderProfit(lines, docDiscount, (i) => {
    const p = known.get(lines[i].productId);
    return p ? mainCostIn(p.costPriceMain, 1) : null;
  });

  // What the customer hands over. Rounding the coins is his to agree at the
  // counter; anything bigger is a price or a discount, and says so.
  const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  const due = cents(cents(grandTotal) * (Number(rate) || 0));
  const cash = typedCash === null ? due : Number(typedCash) || 0;
  const roundedBy = cents(cash - due);
  const overRounded = Math.abs(roundedBy) > due * MAX_ROUNDING;

  // The counter is selling off ONE shelf, so "is there enough" is a question
  // about that shelf, not about the company's total holding. Answering it with
  // the global figure is how a sale gets to the last step and fails there.
  const onThisShelf = (productId: string) => {
    const p = known.get(productId);
    const w = p?.warehouses.find((w) => w.id === warehouseId);
    return w ? Number(w.quantity) : 0;
  };

  const payload = JSON.stringify({
    warehouseId,
    accountId,
    rate: paidIn === currency ? undefined : rate,
    collected: roundedBy === 0 ? undefined : String(cash),
    discountPct: discountPct || "0",
    walkInName: walkInName.trim(),
    walkInPhone: walkInPhone.trim(),
    note: note.trim(),
    lines,
  });

  const err = (field: string) => state.errors?.[field]?.[0];
  const formError = state.errors?._form?.[0];
  const errorText = formError
    ? ((dict.invoices.errors as Record<string, string>)[formError] ?? formError)
    : null;
  const canSubmit =
    lines.length > 0 &&
    Boolean(warehouseId) &&
    Boolean(accountId) &&
    Number(rate) > 0 &&
    !overRounded;

  const lineLabels = {
    quantity: ob.quantity,
    price: ob.price,
    discount: ob.discount,
    tax: ob.tax,
    lineTotal: ob.lineTotal,
    remove: ob.remove,
    noLines: ob.noLines,
    product: ob.pickProducts,
  };

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="payload" value={payload} />

      <PageHeader
        title={t.title}
        subtitle={t.subtitle}
        meta={
          lines.length > 0 ? (
            <p className="text-sm tabular-nums text-muted-foreground">
              {ob.total}:{" "}
              <span className="font-medium text-foreground">
                {formatMoney(grandTotal, currency, locale)}
              </span>
              {paidIn !== currency && due > 0 && (
                <span className="ms-2">
                  · {t.collect}{" "}
                  <span className="font-medium text-foreground">{formatMoney(cash, paidIn, locale)}</span>
                </span>
              )}
            </p>
          ) : undefined
        }
        actions={
          <PageActions
            secondary={
              <Link href="/invoices" className={cn(buttonVariants({ variant: "outline" }))}>
                {dict.common.cancel}
              </Link>
            }
            primary={
              <Button type="submit" disabled={!canSubmit || pending}>
                {t.submit}
              </Button>
            }
          />
        }
      />

      {errorText && <ErrorBanner>{errorText}</ErrorBanner>}

      <DocBar>
        {/* Chosen once a shift, but never assumed: the goods leave a specific
            shelf and the cash lands in a specific drawer, and getting either
            wrong is a correction somebody has to make by hand later. */}
        <DocField label={t.warehouse} htmlFor="counter-warehouse" className="w-full sm:w-56">
          <Select
            id="counter-warehouse"
            value={warehouseId}
            onChange={(e) => setWarehouseId(e.target.value)}
          >
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </Select>
        </DocField>

        {payCurrencies.length > 1 && (
          <DocField label={t.paidIn} htmlFor="counter-paid-in" className="w-full sm:w-32">
            <Select
              id="counter-paid-in"
              value={paidIn}
              onChange={(e) => {
                setAccountId(accounts.find((a) => a.currency === e.target.value)?.id ?? "");
                setTypedRate("");
                setTypedCash(null);
              }}
            >
              {payCurrencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </DocField>
        )}

        <DocField label={t.account} htmlFor="counter-account" className="w-full sm:w-56">
          <Select
            id="counter-account"
            value={accountId}
            onChange={(e) => {
              setAccountId(e.target.value);
              setTypedCash(null);
            }}
          >
            {accounts.filter((a) => a.currency === paidIn).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
        </DocField>

        {/* Optional, and behind a chip rather than on the face of the bar —
            most walk-ins do not give a name, and a field sitting open in the
            middle of the fast path is a field that gets filled with "x". */}
        <DocPopover
          label={t.customerDetails}
          summary={[walkInName.trim(), walkInPhone.trim()].filter(Boolean).join(" · ") || undefined}
          filled={Boolean(walkInName.trim() || walkInPhone.trim())}
        >
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">{t.customerDetailsHint}</p>
            <Input
              value={walkInName}
              onChange={(e) => setWalkInName(e.target.value)}
              placeholder={t.customerName}
              aria-label={t.customerName}
              autoComplete="off"
            />
            <Input
              value={walkInPhone}
              onChange={(e) => setWalkInPhone(e.target.value)}
              placeholder={t.customerPhone}
              aria-label={t.customerPhone}
              inputMode="tel"
              autoComplete="off"
            />
          </div>
        </DocPopover>

        <DocPopover label={ob.note} summary={note.trim() || undefined} filled={Boolean(note.trim())}>
          <Textarea
            id="counter-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={4}
            placeholder={ob.note}
          />
        </DocPopover>
      </DocBar>

      <BuilderWorkspace
        // The rate and the cash box stand under the lines.
        tall={paidIn !== currency && lines.length > 0}
        tabs={{ catalogue: ob.catalogue, order: ob.lines, count: lines.length }}
        catalogue={
          <Panel
            title={ob.catalogue}
            meta={<span className="text-xs text-muted-foreground">{t.pickHint}</span>}
            toolbar={
              <CatalogueSearch
                inputRef={searchRef}
                value={q}
                onValueChange={setQ}
                placeholder={ob.searchPlaceholder}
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
                labels={{ prev: ob.prev, next: ob.next }}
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
                <th className={cn(PRICE_COL, "text-end")}>{pc.retailPrice}</th>
                <th className={cn(PHONE_HIDDEN, "w-20 text-end")}>{ob.bulk}</th>
                <th className={cn(PHONE_HIDDEN, "w-24 text-end")}>{ob.available}</th>
                <th className={cn(QTY_COL, "text-end")}>{ob.quantity}</th>
              </CatalogueHead>
              <CatalogueBody>
                {products.length === 0 ? (
                  <CatalogueEmpty colSpan={9}>{dict.dataTable.empty}</CatalogueEmpty>
                ) : (
                  products.map((p) => {
                    const here = onThisShelf(p.id);
                    const qty = draft[p.id] ?? "";
                    const disabled = qty === "" || Number(qty) <= 0;
                    return (
                      <CatalogueRow key={p.id} selected={inLine(p.id)}>
                        <td className={cn(PHONE_HIDDEN, "font-mono text-xs text-muted-foreground")}>{p.ref}</td>
                        <td className={NAME_CELL}>
                          <span className="block truncate" title={p.label}>
                            {p.label}
                          </span>
                          <SecondaryLine
                            values={[p.alternativeNumber, p.oemNumber, p.manufacturer]}
                          />
                          <PhoneLine>
                            <span className="font-mono">{p.ref}</span>
                            <PriceButton
                              disabled={disabled}
                              title={ob.addAtBulk}
                              onClick={() => addAndResume(p.id, "bulk")}
                            >
                              {ob.bulk} {tierLabel(p, "bulk")}
                            </PriceButton>
                            <span className={here <= 0 ? "text-destructive" : "text-success"}>
                              {ob.available} {here}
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
                        {/* Both tiers add the line at THAT price. Retail first,
                            because that is what a walk-in pays. */}
                        <td className="text-end tabular-nums">
                          <PriceButton
                            disabled={disabled}
                            title={ob.addAtRetail}
                            onClick={() => addAndResume(p.id, "retail")}
                          >
                            {tierLabel(p, "retail")}
                          </PriceButton>
                        </td>
                        <td className={cn(PHONE_HIDDEN, "text-end tabular-nums text-muted-foreground")}>
                          <PriceButton
                            disabled={disabled}
                            title={ob.addAtBulk}
                            onClick={() => addAndResume(p.id, "bulk")}
                          >
                            {tierLabel(p, "bulk")}
                          </PriceButton>
                        </td>
                        <td className={cn(PHONE_HIDDEN, "text-end tabular-nums")}>
                          <span
                            className={cn(
                              "font-medium",
                              here <= 0 ? "text-destructive" : "text-success",
                            )}
                          >
                            {here}
                          </span>
                        </td>
                        <td>
                          <Input
                            inputMode="decimal"
                            value={qty}
                            aria-label={ob.quantity}
                            onChange={(e) => setDraft((d) => ({ ...d, [p.id]: e.target.value }))}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                addAndResume(p.id, "retail");
                              }
                            }}
                          />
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
            title={ob.lines}
            footer={
              <LineTotals
                gross={gross}
                grand={grandTotal}
                discountPct={discountPct}
                onDiscountChange={setDiscountPct}
                currency={currency}
                locale={locale}
                discountError={err("discountPct")}
                extra={
                  <>
                    <PotentialProfit
                      profit={profit}
                      currency={currency}
                      locale={locale}
                      missingRate={false}
                      t={ob}
                    />
                    {lines.length > 0 && (
                      <div className="space-y-3 border-t pt-3">
                        <RateField
                          id="counter-rate"
                          name="counter-rate"
                          from={currency}
                          to={paidIn}
                          amount={String(cents(grandTotal))}
                          dailyRate={daily?.rate ?? null}
                          since={daily?.since}
                          bankRate={daily?.bank}
                          value={rate}
                          onValueChange={(next) => {
                            setTypedRate(next);
                            setTypedCash(null);
                          }}
                        />
                        <AmountField
                          id="counter-cash"
                          name="counter-cash"
                          label={`${t.collected} (${paidIn})`}
                          full={due > 0 ? due.toFixed(2) : ""}
                          value={typedCash ?? due.toFixed(2)}
                          onValueChange={setTypedCash}
                          hint={
                            roundedBy !== 0
                              ? `${t.rounding} ${formatMoney(roundedBy, paidIn, locale)}`
                              : t.collectedHint
                          }
                          error={overRounded ? dict.invoices.errors.ROUNDING_TOO_LARGE : undefined}
                        />
                      </div>
                    )}
                  </>
                }
                t={{
                  linesTotal: ob.linesTotal,
                  docDiscount: ob.docDiscount,
                  docDiscountHint: ob.docDiscountHint,
                  docDiscountAmount: ob.docDiscountAmount,
                  docDiscountTooLarge: ob.docDiscountTooLarge,
                  total: ob.total,
                }}
              />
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
                Number(l.quantity) > onThisShelf(l.productId)
                  ? t.notOnThisShelf.replace("{n}", String(onThisShelf(l.productId)))
                  : undefined
              }
              currency={currency}
              locale={locale}
              lastAdded={lastAdded}
              t={lineLabels}
            />
          </Panel>
        }
      />
    </form>
  );
}

/** A price that is also the button which adds the line at it. */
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
