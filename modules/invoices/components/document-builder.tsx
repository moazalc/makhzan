"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useCalendar, useCurrencies, useDict, useMainCurrency } from "@/components/providers/i18n-provider";
import { useRatesOn } from "@/components/providers/rates-provider";
import { PageActions, PageHeader, type PageHeading } from "@/components/layout/page";
import { AmountField } from "@/components/ui/amount-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { CurrencySelect } from "@/components/ui/currency-select";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { PartySelect } from "@/components/ui/party-select";
import { RateField } from "@/components/ui/rate-field";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { TooltipProvider } from "@/components/ui/tooltip";
import { crossRate } from "@/lib/cross-rate";
import { formatDate, formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import { cn } from "@/lib/utils";
import { BuilderWorkspace, DocBar, DocField, DocPopover, Panel } from "@/components/builder/workspace";
import {
  createOrderAction,
  createPurchaseOrderAction,
  getLastOrderAction,
  sellAtCounterAction,
  updateInvoiceAction,
  updateOrderAction,
  updatePurchaseOrderAction,
  updateVendorInvoiceAction,
  type FormState,
} from "../actions";
import { mainCostIn, orderProfit } from "../order-profit";
import { CataloguePanel, type Tier } from "./catalogue-panel";
import { LineList, LineTotals, PotentialProfit, type BuilderLine } from "./document-lines";
import { useCatalogue, type CatalogueProduct } from "./use-catalogue";

// ---------------------------------------------------------------------------
// The one screen for a counter sale, a sale and a purchase, new or being
// corrected. They differ in who is on the other side and what submitting does;
// finding parts, pricing them and the exchange rate are the same everywhere.
//
// Money: the document is kept in the main currency. `currency` is what the
// prices are looked at and typed in, at the cash or the bank rate. At the
// counter it is also what the customer pays in.
// ---------------------------------------------------------------------------

export type DocumentKind = "counter" | "sale" | "purchase";
export type PartyOption = { id: string; code: string; name: string };
export type WarehouseOption = { id: string; name: string };
export type AccountOption = { id: string; name: string; currency: string };

/**
 * `unitPrice` is what the box shows, in the currency looked at. `mainPrice` is
 * the same price in the main currency when it is known exactly (a list price, a
 * saved line); a price typed in dinars has none, and is converted instead.
 */
type Line = BuilderLine & { mainPrice?: string };

/** The draft being corrected. */
export type EditTarget = {
  id: string;
  kind: "order" | "invoice";
  customerId: string;
  note: string;
  /** `YYYY-MM-DD`, so an edit doesn't silently re-date the document to today. */
  date?: string;
  discountPct: string;
  /** What it is looked at in. */
  currency: string;
  /** The rate it was last saved with ("1 main = N"), so an edit doesn't silently re-rate it. */
  perMain: string;
  /** Set on an old sale draft agreed in another currency: it stays in it. */
  owedIn?: string;
  lines: Line[];
  backHref: string;
};

/** Mirrors MAX_ROUNDING in the service: past this the cash is a discount. */
const MAX_ROUNDING = 0.01;

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Mirrors `lineAmounts` in the service, which stays authoritative: the
 * document's discount multiplies each line on top of its own, then tax.
 */
function lineTotal(l: BuilderLine, docDiscountPct: number): number {
  const net =
    (Number(l.quantity) || 0) *
    (Number(l.unitPrice) || 0) *
    (1 - (Number(l.discountPct) || 0) / 100) *
    (1 - docDiscountPct / 100);
  return net * (1 + (Number(l.taxRate) || 0) / 100);
}

function actionFor(kind: DocumentKind, edit?: EditTarget) {
  if (kind === "counter") return sellAtCounterAction;
  if (kind === "purchase") {
    if (!edit) return createPurchaseOrderAction;
    return edit.kind === "invoice" ? updateVendorInvoiceAction : updatePurchaseOrderAction;
  }
  if (!edit) return createOrderAction;
  return edit.kind === "invoice" ? updateInvoiceAction : updateOrderAction;
}

const LIST_HREF = { counter: "/invoices", sale: "/invoices/orders", purchase: "/invoices/purchases/orders" };

export function DocumentBuilder({
  kind,
  heading,
  parties = [],
  warehouses = [],
  accounts = [],
  initialProducts,
  initialTotal,
  extraProducts = [],
  pageSize,
  locale,
  edit,
  initialPartyId,
  initialQuery = "",
}: {
  kind: DocumentKind;
  /** Rendered here, not by the page: its buttons read this screen's state. */
  heading: PageHeading;
  /** Customers or suppliers. The counter has none. */
  parties?: PartyOption[];
  /** The counter's shelves and drawers. */
  warehouses?: WarehouseOption[];
  accounts?: AccountOption[];
  initialProducts: CatalogueProduct[];
  initialTotal: number;
  /** Products already on the draft, which may be on no page of the search. */
  extraProducts?: CatalogueProduct[];
  pageSize: number;
  locale: Locale;
  edit?: EditTarget;
  initialPartyId?: string;
  /** `initialProducts` must already be this search's first page. */
  initialQuery?: string;
}) {
  const counter = kind === "counter";
  const buying = kind === "purchase";
  const dict = useDict();
  const calendar = useCalendar();
  const main: string = useMainCurrency();
  const company: string[] = useCurrencies();
  const sale = dict.invoices.form;
  const t = buying ? dict.purchases.form : sale;
  const ct = dict.invoices.counter;
  const partyLabels = buying
    ? { label: dict.purchases.form.vendor, choose: dict.purchases.form.selectVendor, first: dict.purchases.form.selectVendorFirst }
    : { label: sale.customer, choose: sale.selectCustomer, first: sale.selectCustomerFirst };

  const [state, formAction, pending] = useActionState<FormState, FormData>(actionFor(kind, edit), {});
  const errors = dict.invoices.errors as Record<string, string>;
  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    return code && (errors[code] ?? code);
  };

  const [partyId, setPartyId] = useState(edit?.customerId ?? initialPartyId ?? "");
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? "");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [walkInName, setWalkInName] = useState("");
  const [walkInPhone, setWalkInPhone] = useState("");
  const [note, setNote] = useState(edit?.note ?? "");
  // Empty means today, which is what the service takes it as.
  const [date, setDate] = useState(edit?.date ?? "");
  const [discountPct, setDiscountPct] = useState(edit?.discountPct ?? "0");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [stored, setLines] = useState<Line[]>(edit?.lines ?? []);
  // The line just added: the order pane scrolls to it and tints it.
  const [lastAdded, setLastAdded] = useState<string | null>(null);
  const [typedCash, setTypedCash] = useState<string | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const catalogue = useCatalogue({
    buying,
    partyId: counter ? null : partyId || null,
    initialProducts,
    initialTotal,
    extraProducts,
    initialQuery,
  });
  const { known } = catalogue;

  // --- Currency and rate ---------------------------------------------------
  const owed = edit?.owedIn ?? main;
  const kept = owed !== main;
  const [currency, setCurrency] = useState(edit?.currency ?? (counter ? (accounts[0]?.currency ?? main) : main));
  /** Null: the day's cash rate. */
  const [typedRate, setTypedRate] = useState<string | null>(edit?.perMain || null);
  const rates = useRatesOn(date || undefined);
  const crossing = currency !== main;
  // At the counter, only currencies there is a drawer for can be paid in.
  const choices = counter ? [...new Set(accounts.map((a) => a.currency))] : company;
  const others = choices.filter((c) => c !== main);
  /** The currency the rate box is about, also while the prices are in the main one. */
  const other = crossing ? currency : (others.find((c) => crossRate(rates, main, c)) ?? others[0]);
  const daily = other ? crossRate(rates, main, other) : null;
  const effectiveRate = (typedRate ?? daily?.rate ?? "").trim();
  const rate = crossing ? Number(effectiveRate) || 0 : 1;

  /** A line's price in the currency the document is kept in: what is saved and owed. */
  const savedPriceOf = (l: Line) =>
    !crossing || kept ? l.unitPrice : (l.mainPrice ?? (rate > 0 ? (Number(l.unitPrice) / rate).toFixed(2) : "0"));
  // A price known in the main currency follows the rate; a typed one stays as typed.
  const lines = stored.map((l) =>
    crossing && l.mainPrice !== undefined ? { ...l, unitPrice: (Number(l.mainPrice) * rate).toFixed(2) } : l,
  );

  const lookAtIn = (next: string, nextRate: string | null = null) => {
    if (next !== currency) {
      setLines(
        lines.map((l) => {
          const price = savedPriceOf(l);
          return { ...l, unitPrice: price, mainPrice: next === main ? undefined : price };
        }),
      );
      setCurrency(next);
      if (counter) setAccountId(accounts.find((a) => a.currency === next)?.id ?? "");
    }
    setTypedRate(nextRate);
    setTypedCash(null);
  };

  // --- Prices --------------------------------------------------------------
  /** What a tap puts on the line. Null when a rate is missing: never a silent 1. */
  const priceOf = (p: CatalogueProduct, tier: Tier): Pick<Line, "unitPrice" | "mainPrice"> | null => {
    let inMain: string | undefined;
    if (tier === "cost") {
      inMain = mainCostIn(p.costPriceMain, 1)?.toFixed(2);
    } else {
      const listed = (tier === "bulk" ? p.sellPrice : p.retailPrice) || "0";
      // A part listed in the currency looked at: that figure, not one converted twice.
      if (p.currency === currency) return { unitPrice: listed, mainPrice: undefined };
      if (p.currency === main) inMain = listed;
      else {
        const cross = crossRate(rates, p.currency, main);
        inMain = cross ? (Number(listed) * Number(cross.rate)).toFixed(2) : undefined;
      }
    }
    if (inMain === undefined) return null;
    if (!crossing) return { unitPrice: inMain, mainPrice: undefined };
    return { unitPrice: (Number(inMain) * rate).toFixed(2), mainPrice: kept ? undefined : inMain };
  };
  const priceLabel = (p: CatalogueProduct, tier: Tier) => {
    const price = rate > 0 ? priceOf(p, tier) : null;
    return price ? formatMoney(price.unitPrice, currency, locale) : "—";
  };

  // --- Lines ---------------------------------------------------------------
  // Adding a part that is already on the document adds to its quantity. Its price
  // changes only when a price was tapped, so one agreed by hand is not lost.
  const addLine = (productId: string, tier?: Tier) => {
    const p = known.get(productId);
    const quantity = draft[productId] || "1";
    if (!p || !(Number(quantity) > 0)) return;
    // No price to be had: it goes on at 0. A gap is seen; a wrong figure is not.
    const price = priceOf(p, tier ?? (buying ? "cost" : "retail")) ?? { unitPrice: "0", mainPrice: undefined };
    setLines((prev) =>
      prev.some((l) => l.productId === productId)
        ? prev.map((l) =>
            l.productId === productId
              ? {
                  ...l,
                  quantity: String(Number((Number(l.quantity) + Number(quantity)).toFixed(6))),
                  ...(tier && price),
                }
              : l,
          )
        : [
            ...prev,
            { productId, description: p.label, quantity, ...price, discountPct: "0", taxRate: p.taxRate || "0" },
          ],
    );
    setDraft((d) => ({ ...d, [productId]: "" }));
    setLastAdded(productId);
    setTypedCash(null);
    // Back to the search with its text selected: the next part is one lookup away.
    searchRef.current?.select();
  };
  const patchLine = (productId: string, patch: Partial<Line>) => {
    setTypedCash(null);
    setLines((prev) =>
      prev.map((l) =>
        l.productId === productId
          ? { ...l, ...patch, ...(patch.unitPrice !== undefined && { mainPrice: undefined }) }
          : l,
      ),
    );
  };
  const removeLine = (productId: string) => {
    setTypedCash(null);
    setLines((prev) => prev.filter((l) => l.productId !== productId));
  };

  // --- Stock ---------------------------------------------------------------
  // The counter sells off one shelf, a sale from what nobody has reserved, and a
  // purchase only wants to know what is there.
  const stockOf = (p: CatalogueProduct) => {
    if (buying) return { quantity: Number(p.onHand), tone: "text-muted-foreground" };
    const quantity = counter
      ? Number(p.warehouses.find((w) => w.id === warehouseId)?.quantity ?? 0)
      : Number(p.available);
    if (!counter && p.reservations.length > 0) return { quantity, tone: "text-blue-600 dark:text-blue-500" };
    return { quantity, tone: quantity <= 0 ? "text-destructive" : "text-success" };
  };
  const shortOf = (l: BuilderLine) => {
    if (buying) return undefined;
    const p = known.get(l.productId);
    const there = p ? stockOf(p).quantity : 0;
    if (Number(l.quantity) <= there) return undefined;
    return counter ? ct.notOnThisShelf.replace("{n}", String(there)) : sale.overAvailable;
  };

  // --- Totals --------------------------------------------------------------
  // Clamped for the preview only; the server refuses anything outside 0–100.
  const docDiscount = Math.min(Math.max(Number(discountPct) || 0, 0), 100);
  const gross = lines.reduce((s, l) => s + lineTotal(l, 0), 0);
  const grand = lines.reduce((s, l) => s + lineTotal(l, docDiscount), 0);
  const saved = lines.reduce((s, l) => s + lineTotal({ ...l, unitPrice: savedPriceOf(l) }, docDiscount), 0);
  const grandMain = kept ? (rate > 0 ? grand / rate : 0) : saved;
  const profit = orderProfit(lines, docDiscount, (i) => {
    const p = known.get(lines[i].productId);
    return p ? mainCostIn(p.costPriceMain, rate || null) : null;
  });

  // What the customer hands over. `due` is what the service works out from the
  // dollars; he is asked for the total he was shown, which can be a few cents off.
  const due = cents(cents(grandMain) * rate);
  const tooFar = (n: number) => Math.abs(cents(n - due)) > due * MAX_ROUNDING;
  const asked = tooFar(cents(grand)) ? due : cents(grand);
  const cash = typedCash === null ? asked : Number(typedCash) || 0;
  const roundedBy = cents(cash - asked);

  const canSubmit =
    lines.length > 0 && rate > 0 && (counter ? Boolean(warehouseId && accountId) && !tooFar(cash) : Boolean(partyId));

  const payload = JSON.stringify({
    ...(counter
      ? {
          warehouseId,
          accountId,
          rate: crossing ? effectiveRate : undefined,
          collected: cents(cash - due) === 0 ? undefined : String(cash),
          walkInName: walkInName.trim(),
          walkInPhone: walkInPhone.trim(),
        }
      : {
          customerId: partyId,
          currency: owed,
          perMain: kept ? effectiveRate || undefined : undefined,
          shown: crossing && !kept ? { currency, rate: effectiveRate } : undefined,
          date: date.trim() || undefined,
        }),
    note: note.trim() || undefined,
    discountPct: discountPct.trim() || "0",
    lines: lines.map((l) => ({
      productId: l.productId,
      description: l.description,
      quantity: l.quantity,
      unitPrice: savedPriceOf(l),
      discountPct: l.discountPct || "0",
      taxRate: l.taxRate || "0",
    })),
  });

  const formError = err("_form");
  const lastOrder = useLastOrder(kind === "sale" && !edit ? partyId : "");

  return (
    <TooltipProvider>
      <form action={formAction} className="flex flex-col gap-3">
        <input type="hidden" name="payload" value={payload} />
        {edit && <input type="hidden" name="documentId" value={edit.id} />}

        <PageHeader
          {...heading}
          meta={
            // Always there, at zero too: turning up with the first part it would
            // push the list down under the next tap.
            lines.length > 0 || !heading.meta ? (
              <p className="text-sm tabular-nums text-muted-foreground">
                {t.total}:{" "}
                <span className="font-medium text-foreground">{formatMoney(grand, currency, locale)}</span>
                {crossing && rate > 0 && <> ≈ {formatMoney(grandMain, main, locale)}</>}
              </p>
            ) : (
              heading.meta
            )
          }
          actions={
            <PageActions
              secondary={
                <Link href={edit?.backHref ?? LIST_HREF[kind]} className={cn(buttonVariants({ variant: "outline" }))}>
                  {dict.common.cancel}
                </Link>
              }
              primary={
                <>
                  <Button type="submit" variant={counter ? "outline" : "default"} disabled={!canSubmit || pending}>
                    {counter ? ct.submit : edit ? t.saveChanges : t.submit}
                  </Button>
                  {counter && (
                    <Button type="submit" name="then" value="print" disabled={!canSubmit || pending}>
                      {ct.submitPrint}
                    </Button>
                  )}
                </>
              }
            />
          }
        />

        {formError && <ErrorBanner>{formError}</ErrorBanner>}

        <DocBar>
          {counter ? (
            <DocField label={ct.warehouse} htmlFor="warehouse" className="w-full sm:w-48">
              <Select id="warehouse" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </Select>
            </DocField>
          ) : (
            <DocField label={partyLabels.label} htmlFor="party" className="w-full sm:w-72">
              <PartySelect
                id="party"
                value={partyId}
                onChange={setPartyId}
                options={parties}
                placeholder={partyLabels.choose}
              />
            </DocField>
          )}

          {(choices.length > 1 || kept) && (
            <DocField
              label={counter ? ct.paidIn : dict.money.rates.fields.currency}
              htmlFor="currency"
              className="w-32"
            >
              <CurrencySelect
                id="currency"
                only={counter ? choices : undefined}
                value={currency}
                disabled={kept}
                onChange={(e) => lookAtIn(e.target.value)}
              />
            </DocField>
          )}

          {/* Always here when there is another currency. While the prices are in
              the main one it only offers: picking a rate shows them in the other. */}
          {other && (
            <RateField
              bar
              id="rate"
              name="rateDisplay"
              from={main}
              to={other}
              amount=""
              dailyRate={daily?.rate ?? null}
              since={daily?.since}
              bankRate={daily?.bank}
              value={crossing ? effectiveRate : ""}
              onValueChange={(next) => lookAtIn(other, next)}
              error={err("perMain")}
            />
          )}

          {counter && (
            <DocField label={ct.account} htmlFor="account" className="w-full sm:w-48">
              <Select id="account" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                {accounts
                  .filter((a) => a.currency === currency)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </Select>
            </DocField>
          )}

          {counter ? (
            <DocPopover
              label={ct.customerDetails}
              summary={[walkInName.trim(), walkInPhone.trim()].filter(Boolean).join(" · ") || undefined}
              filled={Boolean(walkInName.trim() || walkInPhone.trim())}
            >
              <div className="space-y-3">
                <p className="text-xs text-muted-foreground">{ct.customerDetailsHint}</p>
                <Input
                  value={walkInName}
                  onChange={(e) => setWalkInName(e.target.value)}
                  placeholder={ct.customerName}
                  aria-label={ct.customerName}
                  autoComplete="off"
                />
                <Input
                  value={walkInPhone}
                  onChange={(e) => setWalkInPhone(e.target.value)}
                  placeholder={ct.customerPhone}
                  aria-label={ct.customerPhone}
                  inputMode="tel"
                  autoComplete="off"
                />
              </div>
            </DocPopover>
          ) : (
            <DocPopover
              label={t.documentDate}
              summary={date ? formatDate(date, { locale, calendar }) : undefined}
              filled={Boolean(date)}
            >
              <Input id="document-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              <p className="mt-2 text-sm text-muted-foreground">{t.documentDateHint}</p>
              {err("date") && <p className="mt-1 text-sm text-destructive">{err("date")}</p>}
            </DocPopover>
          )}

          <DocPopover label={t.note} summary={note.trim() || undefined} filled={Boolean(note.trim())}>
            <Textarea
              id="document-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={4}
              placeholder={t.note}
            />
          </DocPopover>

          {lastOrder && (
            <DocPopover label={sale.lastOrderTitle} summary={lastOrder.ref}>
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">
                  <span className="font-mono">{lastOrder.ref}</span> · {formatDate(lastOrder.date, { locale, calendar })}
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
          // The cash box stands under the counter's totals.
          tall={counter && lines.length > 0}
          tabs={{ catalogue: t.catalogue, order: t.lines, count: lines.length }}
          catalogue={
            <CataloguePanel
              catalogue={catalogue}
              buying={buying}
              pageSize={pageSize}
              locale={locale}
              searchRef={searchRef}
              hint={
                !counter && !partyId ? (
                  <span className="text-xs text-warning">{partyLabels.first}</span>
                ) : (
                  <span className="text-xs text-muted-foreground">{counter ? ct.pickHint : t.pickHint}</span>
                )
              }
              enabled={counter || Boolean(partyId)}
              stockLabel={buying ? t.onHand : sale.available}
              stockOf={stockOf}
              priceLabel={priceLabel}
              draft={draft}
              onDraft={(id, quantity) => setDraft((d) => ({ ...d, [id]: quantity }))}
              onAdd={addLine}
              isOn={(id) => lines.some((l) => l.productId === id)}
            />
          }
          order={
            <Panel
              title={t.lines}
              meta={
                lines.length > 0 && <span className="text-xs text-muted-foreground tabular-nums">{lines.length}</span>
              }
              footer={
                lines.length > 0 && (
                  <LineTotals
                    gross={gross}
                    grand={grand}
                    discountPct={discountPct}
                    onDiscountChange={(next) => {
                      setDiscountPct(next);
                      setTypedCash(null);
                    }}
                    currency={currency}
                    locale={locale}
                    discountError={err("discountPct")}
                    extra={
                      !buying && (
                        <>
                          <PotentialProfit
                            profit={profit}
                            currency={currency}
                            locale={locale}
                            missingRate={!(rate > 0)}
                            t={sale}
                          />
                          {counter && (
                            <div className="border-t pt-3">
                              <AmountField
                                id="cash-taken"
                                name="cashDisplay"
                                label={`${ct.collected} (${currency})`}
                                full={asked > 0 ? asked.toFixed(2) : ""}
                                value={typedCash ?? asked.toFixed(2)}
                                onValueChange={setTypedCash}
                                hint={
                                  roundedBy !== 0
                                    ? `${ct.rounding} ${formatMoney(roundedBy, currency, locale)}`
                                    : ct.collectedHint
                                }
                                error={tooFar(cash) ? dict.invoices.errors.ROUNDING_TOO_LARGE : undefined}
                              />
                            </div>
                          )}
                        </>
                      )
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
                warningFor={shortOf}
                currency={currency}
                locale={locale}
                lastAdded={lastAdded}
                t={{ ...t, product: t.pickProducts }}
              />
            </Panel>
          }
        />
      </form>
    </TooltipProvider>
  );
}

type LastOrder = NonNullable<Awaited<ReturnType<typeof getLastOrderAction>>>;

/** What this customer bought last time; nothing without a customer. */
function useLastOrder(customerId: string): LastOrder | null {
  const [found, setFound] = useState<{ customerId: string; order: LastOrder | null } | null>(null);
  useEffect(() => {
    if (!customerId) return;
    let active = true;
    getLastOrderAction(customerId).then((order) => {
      if (active) setFound({ customerId, order });
    });
    return () => {
      active = false;
    };
  }, [customerId]);
  return customerId && found?.customerId === customerId ? found.order : null;
}
