"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/providers/i18n-provider";
import { PageActions, PageHeader, type PageHeading } from "@/components/layout/page";
import { fill } from "@/components/dashboard/format";
import { formatMoney } from "@/lib/format";
import { moneyWithMain } from "@/lib/main-money-text";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select } from "@/components/ui/select";
import { RateField } from "@/components/ui/rate-field";
import { useDailyRate } from "@/components/providers/rates-provider";
import { AmountField } from "@/components/ui/amount-field";
import { toast } from "@/components/ui/toast";
import {
  TABLE,
  TABLE_FRAME,
  TABLE_HEAD,
  TD,
  TH,
  TR,
} from "@/components/data-table/table-chrome";
import {
  PaymentPaperworkFields,
  usePaymentPaperwork,
} from "@/modules/banking/components/payment-paperwork";
import { accountOptionLabel } from "@/modules/banking/colors";
import { returnLineTotal, toCents } from "@/lib/return-amounts";
import { cn } from "@/lib/utils";
import { createReturnAction, type DialogFormState } from "../actions";
import type { CreditableRow, ReturnContext } from "../service";

export type ReturnWarehouse = { id: string; ref: string; name: string };
export type ReturnAccount = { id: string; name: string; currency: string; color: string | null };

type State = DialogFormState & { redirectTo?: string };

// The whole return on one screen, and Confirm posts it. Quantities are the only
// thing typed per line — price, discounts and tax come from the original line,
// because a return reverses at the rate actually charged.
//
// The money section works the figures out the way the ledger will: the return
// first comes off whatever the party owes (party-wide, in this currency), and
// only what is left over can go back as cash. Showing that up front is the
// point — a "cash back" that quietly refunded nothing was the old confusion.
export function ReturnBuilder({
  heading,
  invoiceId,
  invoiceDate,
  direction,
  currency,
  perMain,
  docDiscountPct,
  lines,
  warehouses,
  accounts,
  context,
}: {
  heading: PageHeading;
  invoiceId: string;
  /** YYYY-MM-DD; the earliest day the return may carry. */
  invoiceDate: string;
  direction: "SALE" | "PURCHASE";
  currency: string;
  /** The invoice's frozen rate, "1 main = N of its currency"; null when unknown. */
  perMain: number | null;
  /** The invoice's document-wide discount, which the return inherits. */
  docDiscountPct: string;
  lines: CreditableRow[];
  warehouses: ReturnWarehouse[];
  /** Any account; one in another currency asks for the rate. */
  accounts: ReturnAccount[];
  context: ReturnContext;
}) {
  const { dict, locale, mainCurrency } = useI18n();
  const t = dict.invoices.creditNote;
  const errors = dict.invoices.errors as Record<string, string>;
  const isPurchase = direction === "PURCHASE";
  const router = useRouter();
  const paperwork = usePaymentPaperwork();

  const action = createReturnAction.bind(null, direction);
  const [state, formAction, pending] = useActionState<State, FormData>(action, {});
  const handled = useRef(false);

  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [qty, setQty] = useState<Record<string, string>>({});
  // Where the goods moved from, so the usual case needs no picking at all. With
  // a single warehouse there is nothing to choose either.
  const [warehouse, setWarehouse] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      lines
        .filter((l) => l.productId)
        .map((l) => [
          l.lineId,
          context.lineWarehouses[l.lineId] ?? (warehouses.length === 1 ? warehouses[0]!.id : ""),
        ]),
    ),
  );
  // On by default: a return almost always means goods physically came back.
  const [returnToStock, setReturnToStock] = useState(true);
  const [settle, setSettle] = useState<"cash" | "credit">("cash");
  // The counter gives back what it took, from where it went.
  const [account, setAccount] = useState(
    accounts.find((a) => a.id === context.takenAt?.accountId)?.id ?? accounts[0]?.id ?? "",
  );
  const [rate, setRate] = useState("");
  const accountCurrency = accounts.find((a) => a.id === account)?.currency ?? currency;
  const daily = useDailyRate(currency, accountCurrency, date);
  const taken = context.takenAt?.currency === accountCurrency ? context.takenAt : null;
  const crossing = accountCurrency !== currency;
  const usedRate = taken ? taken.rate : rate || daily?.rate || "";
  // Null = follow the leftover, so editing quantities keeps the full amount.
  const [cashTyped, setCashTyped] = useState<string | null>(null);

  useEffect(() => {
    if (!state.ok || !state.redirectTo || handled.current) return;
    handled.current = true;
    const to = state.redirectTo;
    paperwork.afterPost(state.posted, (stored) => {
      toast.success(t.success);
      if (!stored) toast.error(dict.attachments.uploadFailed);
      router.push(to);
    });
  }, [state, paperwork, router, t.success, dict.attachments.uploadFailed]);
  useEffect(() => {
    if (!state.ok) handled.current = false;
  }, [state.ok]);

  const num = (v: string | undefined) => Number(v ?? "") || 0;
  const money = (v: number) => moneyWithMain(v, currency, mainCurrency, perMain, locale);

  const lineTotal = (l: CreditableRow) =>
    returnLineTotal(num(qty[l.lineId]), l.unitPrice, l.discountPct, l.taxRate, docDiscountPct);
  const goods = toCents(lines.reduce((s, l) => s + lineTotal(l), 0));
  // Its share of the invoice's later discount: goods sold at 1000 with 50 let
  // off come back at 950. The server works out the same share on confirm.
  const discountLeft = Number(context.discountLeft);
  const heldValue = Number(context.heldValue);
  const lessDiscount =
    discountLeft !== 0 && heldValue > 0 ? toCents(Math.min(goods, (goods * discountLeft) / heldValue)) : 0;
  const total = toCents(goods - lessDiscount);
  const docDiscountOn = Number(docDiscountPct) > 0;

  const picked = lines.filter((l) => num(qty[l.lineId]) > 0);
  const anyOver = lines.some((l) => num(qty[l.lineId]) > Number(l.remaining));
  const missingWarehouse =
    returnToStock && picked.some((l) => l.productId && !warehouse[l.lineId]);

  // The ledger's own arithmetic, previewed.
  const owed = Number(context.owed);
  const absorbed = Math.min(total, owed);
  const leftover = toCents(total - absorbed);
  const canPayCash = accounts.length > 0;
  const walkIn = context.isWalkIn;
  const cashChosen = leftover > 0 && canPayCash && (walkIn || settle === "cash");
  const cash = !cashChosen ? 0 : walkIn || cashTyped === null ? leftover : num(cashTyped);
  const overCash = cash > leftover;
  const keptAsCredit = toCents(leftover - cash);

  const canSubmit =
    picked.length > 0 &&
    !anyOver &&
    !missingWarehouse &&
    !(cashChosen && (!account || overCash || cash < 0 || (crossing && !usedRate))) &&
    // The counter's customer is always paid back on the spot; with no account
    // to pay from, the server would refuse the return outright.
    !(walkIn && leftover > 0 && !canPayCash) &&
    !pending &&
    !paperwork.uploading;

  const err = (field: string) => {
    const [code, detail] = state.errors?.[field] ?? [];
    if (!code) return undefined;
    const message = errors[code] ?? code;
    return detail ? message.replace("{date}", detail) : message;
  };
  const formError = err("_form");

  const payload = JSON.stringify({
    invoiceId,
    date,
    returnToStock,
    note: note.trim() || undefined,
    lines: picked.map((l) => ({
      invoiceLineId: l.lineId,
      quantity: qty[l.lineId],
      warehouseId: returnToStock ? warehouse[l.lineId] || undefined : undefined,
    })),
    // A walk-in always names the drawer, even when nothing is owed back: the
    // server insists on it for the counter's customer and pays what is due.
    refundAccountId: cashChosen || (walkIn && canPayCash) ? account : undefined,
    refundAmount: cashChosen ? String(cash) : undefined,
    refundRate: cashChosen && crossing && !taken ? usedRate : undefined,
  });

  const summary = [
    returnToStock && picked.some((l) => l.productId)
      ? isPurchase
        ? t.sumStockOut
        : t.sumStockIn
      : null,
    absorbed > 0 ? fill(t.sumAbsorbed, { amount: money(absorbed) }) : null,
    cash > 0 ? fill(isPurchase ? t.sumCashIn : t.sumCashOut, { amount: money(cash) }) : null,
    keptAsCredit > 0 ? fill(t.sumCredit, { amount: money(keptAsCredit) }) : null,
  ].filter(Boolean);

  const backHref = isPurchase ? `/invoices/purchases/${invoiceId}` : `/invoices/${invoiceId}`;
  const colSpan = returnToStock ? 6 : 5;

  return (
    <form action={formAction} className="space-y-6">
      <input type="hidden" name="payload" value={payload} />

      <PageHeader
        {...heading}
        meta={
          <p className="text-sm tabular-nums text-muted-foreground">
            {picked.length === 0 ? t.pickSomething : money(total)}
          </p>
        }
        actions={
          <PageActions
            secondary={
              <Link href={backHref} className={cn(buttonVariants({ variant: "outline" }))}>
                {dict.common.cancel}
              </Link>
            }
            primary={
              <Button type="submit" disabled={!canSubmit}>
                {t.submit}
              </Button>
            }
          />
        }
      />

      {formError && <ErrorBanner>{formError}</ErrorBanner>}

      <div className="flex flex-wrap items-end gap-4">
        <div className="space-y-2">
          <Label htmlFor="ret-date">{t.date}</Label>
          <Input
            id="ret-date"
            type="date"
            className="w-44"
            min={invoiceDate}
            max={today}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        <div className="min-w-0 flex-1 space-y-2 sm:max-w-xl">
          <Label htmlFor="ret-note">{t.note}</Label>
          <Input
            id="ret-note"
            placeholder={t.notePlaceholder}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      </div>

      <div className={TABLE_FRAME}>
        <table className={TABLE}>
          <thead className={TABLE_HEAD}>
            <tr>
              <th className={TH}>{t.cols.product}</th>
              <th className={cn(TH, "text-end")}>
                {isPurchase ? t.cols.invoicedPurchase : t.cols.invoiced}
              </th>
              <th className={cn(TH, "text-end")}>{t.cols.credited}</th>
              <th className={cn(TH, "text-end")}>{t.cols.creditable}</th>
              <th className={cn(TH, "text-end")}>{t.cols.qty}</th>
              {returnToStock && (
                <th className={TH}>{isPurchase ? t.cols.warehousePurchase : t.cols.warehouse}</th>
              )}
              <th className={cn(TH, "text-end")}>{t.cols.amount}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const remaining = Number(l.remaining);
              const over = num(qty[l.lineId]) > remaining;
              const spent = remaining <= 0;
              return (
                <tr key={l.lineId} className={cn(TR, spent && "opacity-50")}>
                  <td className={TD}>
                    {l.description}
                    <span className="ms-2 text-xs text-muted-foreground tabular-nums">
                      {money(Number(l.unitPrice))}
                    </span>
                  </td>
                  <td className={cn(TD, "text-end tabular-nums")}>{Number(l.invoiced)}</td>
                  <td className={cn(TD, "text-end tabular-nums text-muted-foreground")}>
                    {Number(l.credited)}
                  </td>
                  <td className={cn(TD, "text-end font-medium tabular-nums")}>{remaining}</td>
                  <td className={cn(TD, "text-end")}>
                    <Input
                      inputMode="decimal"
                      autoComplete="off"
                      disabled={spent}
                      aria-label={`${t.cols.qty} — ${l.description}`}
                      className={cn("ms-auto w-24 text-end tabular-nums", over && "border-destructive")}
                      value={qty[l.lineId] ?? ""}
                      onChange={(e) => setQty((p) => ({ ...p, [l.lineId]: e.target.value }))}
                    />
                    {over && <p className="pt-1 text-xs text-destructive">{t.overCredit}</p>}
                  </td>
                  {returnToStock && (
                    <td className={TD}>
                      {l.productId ? (
                        <Select
                          aria-label={`${t.cols.warehouse} — ${l.description}`}
                          disabled={spent || !num(qty[l.lineId])}
                          value={warehouse[l.lineId] ?? ""}
                          onChange={(e) =>
                            setWarehouse((p) => ({ ...p, [l.lineId]: e.target.value }))
                          }
                        >
                          <option value="">{t.selectWarehouse}</option>
                          {warehouses.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <span className="text-xs text-muted-foreground">{t.noStockLine}</span>
                      )}
                    </td>
                  )}
                  <td className={cn(TD, "text-end tabular-nums")}>{money(lineTotal(l))}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="border-t-2 border-border bg-muted/40">
            {docDiscountOn && (
              <tr>
                <td className={cn(TD, "text-xs text-muted-foreground")} colSpan={colSpan + 1}>
                  {fill(t.docDiscount, { pct: String(Number(docDiscountPct)) })}
                </td>
              </tr>
            )}
            {lessDiscount > 0 && (
              <tr>
                <td className={cn(TD, "text-muted-foreground")} colSpan={colSpan}>
                  {t.lessLateDiscount}
                </td>
                <td className={cn(TD, "text-end tabular-nums text-muted-foreground")}>
                  −{money(lessDiscount)}
                </td>
              </tr>
            )}
            <tr>
              <td className={cn(TD, "font-medium")} colSpan={colSpan}>
                {t.total}
              </td>
              <td className={cn(TD, "text-end font-semibold tabular-nums")}>{money(total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="space-y-2 rounded-lg p-4 ring-1 ring-foreground/10">
        <div className="flex items-center gap-2">
          <Checkbox
            id="ret-restock"
            checked={returnToStock}
            onCheckedChange={(v) => setReturnToStock(v === true)}
          />
          <Label htmlFor="ret-restock" className="font-medium">
            {isPurchase ? t.returnToVendor : t.returnToStock}
          </Label>
        </div>
        <p className="text-xs text-muted-foreground">
          {isPurchase ? t.returnHintPurchase : t.returnHintSale}
        </p>
        {missingWarehouse && <p className="text-sm text-destructive">{t.warehouseRequired}</p>}
      </div>

      {picked.length > 0 && (
        <div className="space-y-3 rounded-lg p-4 ring-1 ring-foreground/10">
          <p className="font-medium">{t.money}</p>
          <div className="space-y-1 text-sm">
            <div className="flex flex-wrap justify-between gap-2">
              <span className="text-muted-foreground">{isPurchase ? t.owesPurchase : t.owesSale}</span>
              <span className="tabular-nums">
                {money(owed)}{" "}
                <span className="text-muted-foreground">{locale === "ar" ? "←" : "→"}</span>{" "}
                {money(owed - absorbed)}{" "}
                <span className="text-xs text-muted-foreground">{t.afterReturn}</span>
              </span>
            </div>
            <div className="flex flex-wrap justify-between gap-2 border-t border-dashed pt-1 font-medium">
              <span>{isPurchase ? t.leftoverPurchase : t.leftoverSale}</span>
              <span className="tabular-nums">{money(leftover)}</span>
            </div>
          </div>

          {leftover === 0 ? (
            <p className="rounded-md bg-muted p-3 text-sm">
              {isPurchase ? t.absorbedPurchase : t.absorbedSale}
            </p>
          ) : !canPayCash ? (
            <p className="rounded-md bg-muted p-3 text-sm">{fill(t.noAccounts, { currency })}</p>
          ) : (
            <div className="space-y-3">
              {walkIn ? (
                <p className="text-sm text-muted-foreground">{t.walkInCash}</p>
              ) : (
                <RadioGroup
                  value={settle}
                  onValueChange={(v) => setSettle(String(v) === "credit" ? "credit" : "cash")}
                  className="space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <RadioGroupItem id="ret-cash" value="cash" className="mt-0.5" />
                    <div>
                      <Label htmlFor="ret-cash" className="font-medium">
                        {isPurchase ? t.cashPurchase : t.cashSale}
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        {isPurchase ? t.cashHintPurchase : t.cashHintSale}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <RadioGroupItem id="ret-credit" value="credit" className="mt-0.5" />
                    <div>
                      <Label htmlFor="ret-credit" className="font-medium">
                        {isPurchase ? t.creditPurchase : t.creditSale}
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        {isPurchase ? t.creditHintPurchase : t.creditHintSale}
                      </p>
                    </div>
                  </div>
                </RadioGroup>
              )}

              {cashChosen && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {!walkIn && (
                    <AmountField
                      id="ret-cash-amount"
                      name="refundAmountDisplay"
                      label={fill(t.cashAmount, { max: money(leftover) })}
                      full={String(leftover)}
                      value={cashTyped ?? String(leftover)}
                      onValueChange={setCashTyped}
                      error={overCash ? fill(t.overLeftover, { max: money(leftover) }) : undefined}
                    />
                  )}
                  <div className="space-y-2">
                    <Label htmlFor="ret-account">
                      {isPurchase ? t.refundAccountIn : t.refundAccount}
                    </Label>
                    <Select
                      id="ret-account"
                      value={account}
                      onChange={(e) => {
                        setAccount(e.target.value);
                        setRate("");
                      }}
                    >
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {accountOptionLabel(a)}
                        </option>
                      ))}
                    </Select>
                  </div>
                  {taken ? (
                    <p className="text-sm sm:col-span-2">
                      {fill(t.sameMoneyBack, {
                        amount: formatMoney(toCents(cash * Number(taken.rate)), taken.currency, locale),
                      })}
                    </p>
                  ) : (
                    crossing && (
                      <div className="sm:col-span-2">
                        <RateField
                          id="ret-rate"
                          name="ret-rate"
                          from={currency}
                          to={accountCurrency}
                          amount={String(cash)}
                          dailyRate={daily?.rate ?? null}
                          since={daily?.since}
                          bankRate={daily?.bank}
                          value={usedRate}
                          onValueChange={setRate}
                          error={err("refundRate")}
                        />
                      </div>
                    )
                  )}
                  {!walkIn && keptAsCredit > 0 && !overCash && (
                    <p className="text-xs text-muted-foreground sm:col-span-2">
                      {fill(t.restAsCredit, { amount: money(keptAsCredit) })}
                    </p>
                  )}
                  <div className="sm:col-span-2">
                    <PaymentPaperworkFields
                      id="ret"
                      file={paperwork.file}
                      onPickFile={paperwork.setFile}
                      disabled={pending || paperwork.uploading}
                      error={err("externalRef")}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          <p className="rounded-md bg-muted/60 p-3 text-sm">
            <span className="font-medium">{t.onConfirm}</span> {summary.join(locale === "ar" ? "، " : ", ")}.
          </p>
        </div>
      )}
    </form>
  );
}
