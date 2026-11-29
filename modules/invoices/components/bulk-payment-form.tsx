"use client";

import { useActionState, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "@/components/ui/toast";
import { useI18n } from "@/components/providers/i18n-provider";
import { formatDate, formatMoney } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { fill } from "@/components/dashboard/format";
import { Select } from "@/components/ui/select";
import { PartySelect } from "@/components/ui/party-select";
import {
  TABLE,
  TABLE_FRAME,
  TABLE_HEAD,
  TD,
  TH,
  TR,
} from "@/components/data-table/table-chrome";
import { cn } from "@/lib/utils";
import {
  loadOpenInvoicesAction,
  registerBulkPaymentAction,
  type BulkPaymentState,
} from "../actions";
import type { OpenInvoiceRow } from "../service";
import { accountOptionLabel } from "@/modules/banking/colors";
import {
  PaymentPaperworkFields,
  usePaymentPaperwork,
} from "@/modules/banking/components/payment-paperwork";
import { defaultPaymentRateType, paymentRatesNeedMethod } from "../payment-defaults";
import { PaymentMethodField, type PaymentRateType } from "./payment-method-field";

export type PartyOption = { id: string; code: string; name: string };
export type AccountOption = {
  id: string;
  ref: string;
  name: string;
  currency: string;
  color: string | null;
  /** CASH / CURRENT / SAVINGS — picks cash or transfer by default (Phase 1c). */
  type?: string;
};

// ONE cash movement spread over several open invoices. The service has always
// modelled this (PaymentAllocation) — this screen is the first UI to use more
// than one allocation, so the whole thing is a form over `amounts`, keyed by
// invoice id, that the action posts as a single payload.
//
// `direction` flips the whole screen between money in (customer) and money out
// (vendor); the two sides are identical apart from wording and which service
// function the action calls.
export function BulkPaymentForm({
  direction,
  parties,
  accounts,
  initialPartyId,
  canDiscount = false,
  dailyRates = {},
  dailyBankRate = null,
}: {
  direction: "SALE" | "PURCHASE";
  parties: PartyOption[];
  accounts: AccountOption[];
  /** Preselected party — "Receive payment" / "Pay" from a party's page. */
  initialPartyId?: string;
  /** May let an invoice's unpaid rest off as a late discount (`invoices:discount`). Sales only. */
  canDiscount?: boolean;
  /** Today's cash rate per currency — what a USD debt paid in dinars shows cash at. */
  dailyRates?: Record<string, string | null>;
  /** Today's USD bank rate (مصرف), or null when none is entered today. */
  dailyBankRate?: string | null;
}) {
  const { dict, locale, calendar } = useI18n();
  const t = dict.invoices.bulkPayment;
  const isPurchase = direction === "PURCHASE";

  // Only a party that is actually in the list — a stale link to an archived
  // one opens the form empty rather than on a party the select cannot show.
  const [partyId, setPartyId] = useState(() =>
    initialPartyId && parties.some((p) => p.id === initialPartyId) ? initialPartyId : "",
  );
  const [invoices, setInvoices] = useState<OpenInvoiceRow[]>([]);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  // Invoices whose unpaid rest is let off as a late discount, as on the
  // single-invoice payment dialog.
  const [discounts, setDiscounts] = useState<Record<string, boolean>>({});
  const [accountId, setAccountId] = useState("");
  const [rateType, setRateType] = useState<PaymentRateType>("CASH");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [loading, startLoading] = useTransition();

  const action = registerBulkPaymentAction.bind(null, direction);
  const [state, formAction, pending] = useActionState<BulkPaymentState, FormData>(action, {});
  const router = useRouter();
  const paperwork = usePaymentPaperwork();
  const handled = useRef(false);

  useEffect(() => {
    if (!state.ok || !state.redirectTo || handled.current) return;
    handled.current = true;
    const to = state.redirectTo;
    paperwork.afterPost(state.posted, (stored) => {
      if (!stored) toast.error(dict.attachments.uploadFailed);
      router.push(to);
    });
  }, [state, paperwork, router, dict.attachments.uploadFailed]);

  const num = (v: string | undefined) => Number(v ?? "") || 0;

  // Picking a party replaces the whole allocation set — amounts from the
  // previous party's invoices would post against documents no longer on screen.
  const pickParty = (id: string) => {
    setPartyId(id);
    setAmounts({});
    setDiscounts({});
    setInvoices([]);
    if (!id) return;
    startLoading(async () => {
      setInvoices(await loadOpenInvoicesAction(id, direction));
    });
  };

  // A preselected party's invoices are loaded once, on arrival — the same load
  // `pickParty` does when the party is chosen by hand.
  const [preselected] = useState(partyId);
  useEffect(() => {
    if (!preselected) return;
    startLoading(async () => {
      setInvoices(await loadOpenInvoicesAction(preselected, direction));
    });
  }, [preselected, direction]);

  const allocated = useMemo(
    () => invoices.filter((i) => num(amounts[i.id]) > 0),
    [invoices, amounts],
  );
  const total = allocated.reduce((s, i) => s + num(amounts[i.id]), 0);

  // One cash leg means one account, and an account holds one currency — so the
  // picked invoices must agree on currency. The service would reject a mismatch
  // anyway (CURRENCY_MISMATCH); catching it here keeps the account list honest.
  const currencies = new Set(allocated.map((i) => i.currency));
  const mixed = currencies.size > 1;
  const currency = currencies.size === 1 ? [...currencies][0] : undefined;
  // A customer's USD debt is also payable in dinars, cash or transfer (Phase 1c);
  // every other pair stays same-currency on this screen.
  const eligible = currency
    ? accounts.filter(
        (a) => a.currency === currency || (!isPurchase && paymentRatesNeedMethod(currency, a.currency)),
      )
    : accounts;
  const accountCurrency = accounts.find((a) => a.id === accountId)?.currency;
  const needsMethod =
    !isPurchase && !!currency && !!accountCurrency && paymentRatesNeedMethod(currency, accountCurrency);
  // The cash rate for the pair, from the two currencies' rates against base.
  const cashRate = (() => {
    if (!currency || !accountCurrency) return null;
    const from = dailyRates[currency];
    const to = dailyRates[accountCurrency];
    if (!from || !to || Number(to) === 0) return null;
    return String(Number(from) / Number(to));
  })();
  const bankBlocked = needsMethod && rateType === "BANK" && !dailyBankRate;
  // What the total is labelled in: the allocated invoices' currency, or — before
  // anything is allocated — the one currency every open invoice shares. Never a
  // hardcoded LYD: an all-USD vendor read "LYD 0.00" here. Null when mixed.
  const openCurrencies = new Set(invoices.map((i) => i.currency));
  const totalCurrency =
    currency ?? (!mixed && openCurrencies.size === 1 ? [...openCurrencies][0] : null);

  const overFor = (i: OpenInvoiceRow) => num(amounts[i.id]) > Number(i.remaining);
  // What paying this row would leave open — the most a "rest is a discount" lets off.
  const restFor = (i: OpenInvoiceRow) =>
    Math.round((Number(i.remaining) - num(amounts[i.id])) * 100) / 100;
  const offerDiscount = (i: OpenInvoiceRow) =>
    canDiscount && !isPurchase && num(amounts[i.id]) > 0 && restFor(i) > 0;
  const anyOver = invoices.some(overFor);
  const canSubmit =
    !!partyId &&
    allocated.length > 0 &&
    !anyOver &&
    !mixed &&
    !!accountId &&
    !bankBlocked &&
    !pending &&
    !paperwork.uploading;

  const payAll = () =>
    setAmounts(Object.fromEntries(invoices.map((i) => [i.id, i.remaining])));
  const clear = () => {
    setAmounts({});
    setDiscounts({});
  };

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.invoices.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  // The whole screen posts as one JSON field, the way the order builder does —
  // an allocation array doesn't survive flat FormData.
  const payload = useMemo(
    () =>
      JSON.stringify({
        customerId: partyId,
        accountId,
        // Cash or transfer, only where it applies; the server reads the rate.
        rateType: needsMethod ? rateType : undefined,
        // The bank rate this screen showed; the server refuses a transfer
        // (BANK_RATE_CHANGED) if a newer one was entered since.
        shownRate: needsMethod && rateType === "BANK" ? dailyBankRate : undefined,
        date,
        note,
        allocations: allocated.map((i) => ({
          invoiceId: i.id,
          amount: amounts[i.id],
          discountRest: offerDiscount(i) && !!discounts[i.id],
        })),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- offerDiscount reads only these
    [partyId, accountId, needsMethod, rateType, dailyBankRate, date, note, allocated, amounts, discounts, canDiscount, isPurchase],
  );


  return (
    <form action={formAction} className="space-y-6">
      <input type="hidden" name="payload" value={payload} />

      {formError && (
        <ErrorBanner>{formError}</ErrorBanner>
      )}

      <div className="max-w-sm space-y-2">
        <Label htmlFor="bp-party">{isPurchase ? t.partyVendor : t.party}</Label>
        <PartySelect
          id="bp-party"
          value={partyId}
          onChange={pickParty}
          options={parties}
          placeholder={isPurchase ? t.selectPartyVendor : t.selectParty}
        />
      </div>

      {!partyId ? (
        <p className="text-sm text-muted-foreground">{t.selectPartyFirst}</p>
      ) : loading ? (
        <p className="text-sm text-muted-foreground">…</p>
      ) : invoices.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.noOpen}</p>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={payAll}>
              {t.payAll}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={clear}>
              {t.clear}
            </Button>
          </div>

          <div className={TABLE_FRAME}>
            <table className={TABLE}>
              <thead className={TABLE_HEAD}>
                <tr>
                  <th className={TH}>{t.cols.document}</th>
                  <th className={TH}>{t.cols.date}</th>
                  <th className={cn(TH, "text-end")}>{t.cols.total}</th>
                  <th className={cn(TH, "text-end")}>{t.cols.paid}</th>
                  <th className={cn(TH, "text-end")}>{t.cols.remaining}</th>
                  <th className={cn(TH, "text-end")}>{t.cols.amount}</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((i) => {
                  const over = overFor(i);
                  return (
                    <tr key={i.id} className={TR}>
                      <td className={TD}>
                        <span className="font-mono text-xs">{i.label}</span>
                      </td>
                      <td className={cn(TD, "text-muted-foreground")}>
                        {formatDate(i.date, { locale, calendar })}
                      </td>
                      <td className={cn(TD, "text-end tabular-nums")}>
                        {formatMoney(i.total, i.currency, locale)}
                      </td>
                      <td className={cn(TD, "text-end tabular-nums text-muted-foreground")}>
                        {formatMoney(i.paid, i.currency, locale)}
                      </td>
                      <td className={cn(TD, "text-end tabular-nums font-medium")}>
                        {formatMoney(i.remaining, i.currency, locale)}
                      </td>
                      <td className={cn(TD, "text-end")}>
                        <Input
                          type="text"
                          inputMode="decimal"
                          autoComplete="off"
                          aria-label={`${t.cols.amount} — ${i.label}`}
                          className={cn(
                            "ms-auto w-32 text-end tabular-nums",
                            over && "border-destructive",
                          )}
                          value={amounts[i.id] ?? ""}
                          onChange={(e) =>
                            setAmounts((prev) => ({ ...prev, [i.id]: e.target.value }))
                          }
                        />
                        {over && <p className="pt-1 text-xs text-destructive">{t.overRemaining}</p>}
                        {offerDiscount(i) && (
                          <Label className="justify-end gap-2 pt-1.5 text-xs font-normal">
                            <Checkbox
                              checked={!!discounts[i.id]}
                              onCheckedChange={(on) =>
                                setDiscounts((prev) => ({ ...prev, [i.id]: on }))
                              }
                            />
                            {discounts[i.id]
                              ? fill(t.restHint, { amount: formatMoney(restFor(i), i.currency, locale) })
                              : t.restIsDiscount}
                          </Label>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="border-t-2 border-border bg-muted/40">
                <tr>
                  <td className={cn(TD, "font-medium")} colSpan={5}>
                    {t.allocated}
                  </td>
                  <td className={cn(TD, "text-end font-semibold tabular-nums")}>
                    {/* Mixed currencies have no single total; the warning below says why. */}
                    {totalCurrency ? formatMoney(total, totalCurrency, locale) : "—"}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {mixed && <p className="text-sm text-destructive">{t.mixedCurrency}</p>}

          <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="bp-account">{t.account}</Label>
              <Select
                id="bp-account"
                value={accountId}
                onChange={(e) => {
                  setAccountId(e.target.value);
                  setRateType(defaultPaymentRateType(accounts.find((a) => a.id === e.target.value)?.type));
                }}
                disabled={mixed}
              >
                <option value="">—</option>
                {eligible.map((a) => (
                  <option key={a.id} value={a.id}>
                    {accountOptionLabel(a)}
                  </option>
                ))}
              </Select>
              <p className="text-xs text-muted-foreground">
                {eligible.length === 0 && currency
                  ? t.noAccount
                  : isPurchase
                    ? t.accountHintPurchase
                    : t.accountHintSale}
              </p>
            </div>

            {needsMethod && accountCurrency && (
              <div className="sm:col-span-2">
                <PaymentMethodField
                  id="bp-method"
                  value={rateType}
                  onValueChange={setRateType}
                  amount={total}
                  accountCurrency={accountCurrency}
                  cashRate={cashRate}
                  bankRate={dailyBankRate}
                />
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="bp-date">{t.date}</Label>
              <Input
                id="bp-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>

            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="bp-note">{t.note}</Label>
              <Input
                id="bp-note"
                type="text"
                autoComplete="off"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>

            <PaymentPaperworkFields
              id="bp"
              file={paperwork.file}
              onPickFile={paperwork.setFile}
              disabled={pending || paperwork.uploading}
              error={err("externalRef")}
            />
          </div>

          <div className="flex items-center gap-3">
            <Button type="submit" disabled={!canSubmit}>
              {isPurchase ? t.submitPurchase : t.submitSale}
            </Button>
            {allocated.length === 0 && (
              <p className="text-sm text-muted-foreground">{t.pickSomething}</p>
            )}
          </div>
        </>
      )}
    </form>
  );
}
