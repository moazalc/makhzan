"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { HandCoins } from "lucide-react";
import { useI18n, useMainCurrency } from "@/components/providers/i18n-provider";
import { useRatesOn } from "@/components/providers/rates-provider";
import { dealPair } from "@/components/ui/deal-rate-field";
import { RateField } from "@/components/ui/rate-field";
import { crossRate } from "@/lib/cross-rate";
import { formatMoney } from "@/lib/format";
import { toast } from "@/components/ui/toast";
import { ErrorBanner } from "@/components/ui/error-banner";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NoteField } from "@/components/ui/note-field";
import {
  PaymentPaperworkFields,
  usePaymentPaperwork,
} from "@/modules/banking/components/payment-paperwork";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { payLandedCostAction, type DialogFormState } from "../actions";
import type { LandedCostLineRow } from "../service";
import type { MoneyAccount as PaymentAccount } from "@/modules/banking/components/money-dialog";
import { accountOptionLabel } from "@/modules/banking/colors";

// Each cost on a shipment is settled its own way. The sea freight is invoiced in
// dollars by the shipping line and paid out of the dollar account; the customs
// duty is in dinars and comes out of the dinar account; the clearing agent is as
// often as not paid by the vendor on our behalf, which is not a payment at all
// but a debt moving onto their آجل. One dialog row per cost, so all three can
// happen in the same submission.
//
// Each row asks for one rate, and only when something is not in the main
// currency. It is what this payment was worth; the cost itself keeps the rate it
// was entered at.
export function PayLandedCostDialog({
  landedCostId,
  invoiceId,
  lines,
  accounts,
  vendorName,
}: {
  landedCostId: string;
  invoiceId: string;
  lines: LandedCostLineRow[];
  accounts: PaymentAccount[];
  /** The invoice's vendor, for the "they paid it for us" option. */
  vendorName: string | null;
}) {
  const { dict, locale } = useI18n();
  const t = dict.purchases.landedCosts;
  const action = payLandedCostAction.bind(null, landedCostId, invoiceId);
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(action, {});
  const handled = useRef(false);
  const paperwork = usePaymentPaperwork();
  const main = useMainCurrency();
  const [date, setDate] = useState("");
  const rates = useRatesOn(date);

  // Only costs with something still owed are worth showing — a fully-settled
  // freight bill is history, not a decision.
  const open_lines = useMemo(() => lines.filter((l) => Number(l.remaining) > 0), [lines]);

  // Per-cost state, keyed by line id. `on` is the row's own checkbox: everything
  // still owed starts ticked, because "pay the lot" is the common case and the
  // per-cost control exists for when it isn't.
  const [rows, setRows] = useState<Record<string, Row>>(() => seed(open_lines, accounts, main));

  const handleOpenChange = (next: boolean) => {
    if (next) setRows(seed(open_lines, accounts, main));
    setOpen(next);
  };

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      // The payment is saved; the bank slip (if one was picked) follows it.
      paperwork.afterPost(state.posted, (stored) => {
        setOpen(false);
        toast.success(t.paySuccess);
        if (!stored) toast.error(dict.attachments.uploadFailed);
      });
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, state.posted, t.paySuccess, paperwork, dict.attachments.uploadFailed]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.invoices.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  const set = (id: string, patch: Partial<Row>) =>
    setRows((p) => ({ ...p, [id]: { ...p[id], ...patch } }));

  const currencyOf = (r: Row, l: LandedCostLineRow) =>
    accounts.find((a) => a.id === r.accountId)?.currency ?? l.currency;
  /** The row's rate: what was typed for this pair, else the one on file. */
  const rateFor = (l: LandedCostLineRow) => {
    const r = rows[l.id];
    const { from, to } = dealPair(l.currency, currencyOf(r, l), main);
    const daily = crossRate(rates, from, to);
    const pair = `${from}>${to}`;
    return { from, to, pair, daily, value: r.typed?.pair === pair ? r.typed.rate : (daily?.rate ?? "") };
  };

  const picked = open_lines.filter((l) => rows[l.id]?.on && Number(rows[l.id]?.amount) > 0);
  const overFor = (l: LandedCostLineRow) => Number(rows[l.id]?.amount ?? 0) > Number(l.remaining);
  const anyOver = open_lines.some((l) => rows[l.id]?.on && overFor(l));
  // A cash row with no account picked can't post. A vendor row needs no account,
  // but does need a vendor to owe.
  const missingAccount = picked.some((l) => rows[l.id].method === "CASH" && !rows[l.id].accountId);
  const canSubmit = picked.length > 0 && !anyOver && !missingAccount && !pending && !paperwork.uploading;

  // What actually leaves each account, so the total at the bottom is the figure
  // the user will see on their statement rather than a base-currency abstraction.
  const cashTotals = new Map<string, number>();
  for (const l of picked) {
    const r = rows[l.id];
    if (r.method !== "CASH") continue;
    const acct = accounts.find((a) => a.id === r.accountId);
    if (!acct) continue;
    const out = Number(r.amount) * (acct.currency === l.currency ? 1 : Number(rateFor(l).value));
    cashTotals.set(acct.currency, (cashTotals.get(acct.currency) ?? 0) + out);
  }
  const vendorTotals = new Map<string, number>();
  for (const l of picked) {
    if (rows[l.id].method !== "VENDOR") continue;
    vendorTotals.set(l.currency, (vendorTotals.get(l.currency) ?? 0) + Number(rows[l.id].amount));
  }

  const settlements = JSON.stringify(
    picked.map((l) => ({
      landedCostLineId: l.id,
      amount: rows[l.id].amount,
      method: rows[l.id].method,
      ...(rows[l.id].method === "CASH" && {
        accountId: rows[l.id].accountId,
        rate: rateFor(l).value,
      }),
    })),
  );

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <HandCoins />
        {t.pay}
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t.payTitle}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          <input type="hidden" name="settlements" value={settlements} />

          {formError && (
            <ErrorBanner>{formError}</ErrorBanner>
          )}

          <p className="text-sm text-muted-foreground">{t.payHint}</p>

          <ul className="space-y-3">
            {open_lines.map((l) => {
              const r = rows[l.id];
              if (!r) return null;
              const over = overFor(l);
              const deal = rateFor(l);
              return (
                <li
                  key={l.id}
                  className={cn(
                    "space-y-3 rounded-lg p-3 ring-1 transition-colors",
                    r.on ? "ring-foreground/15" : "ring-foreground/5 opacity-60",
                  )}
                >
                  <div className="flex items-start gap-2">
                    <Checkbox
                      id={`lcp-on-${l.id}`}
                      checked={r.on}
                      onCheckedChange={(v) => set(l.id, { on: v === true })}
                    />
                    <div className="min-w-0 flex-1">
                      <Label htmlFor={`lcp-on-${l.id}`} className="font-medium">
                        {l.label}
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        {l.categoryName} · {t.payRemaining}{" "}
                        <span className="tabular-nums">
                          {formatMoney(l.remaining, l.currency, locale)}
                        </span>
                      </p>
                    </div>
                  </div>

                  {r.on && (
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="space-y-1">
                        <Label htmlFor={`lcp-amt-${l.id}`} className="text-xs">
                          {t.payAmount} ({l.currency})
                        </Label>
                        <Input
                          id={`lcp-amt-${l.id}`}
                          inputMode="decimal"
                          autoComplete="off"
                          className={cn("tabular-nums", over && "border-destructive")}
                          value={r.amount}
                          onChange={(e) => set(l.id, { amount: e.target.value })}
                        />
                        {over && <p className="text-xs text-destructive">{t.payOver}</p>}
                      </div>

                      <div className="space-y-1">
                        <Label htmlFor={`lcp-method-${l.id}`} className="text-xs">
                          {t.payMethod}
                        </Label>
                        <Select
                          id={`lcp-method-${l.id}`}
                          value={r.method}
                          onChange={(e) =>
                            set(l.id, { method: e.target.value === "VENDOR" ? "VENDOR" : "CASH" })
                          }
                        >
                          <option value="CASH">{t.payMethodCash}</option>
                          {vendorName && <option value="VENDOR">{t.payMethodVendor}</option>}
                        </Select>
                      </div>

                      <div className="space-y-1">
                        {r.method === "CASH" ? (
                          <>
                            <Label htmlFor={`lcp-acct-${l.id}`} className="text-xs">
                              {t.payAccount}
                            </Label>
                            <Select
                              id={`lcp-acct-${l.id}`}
                              value={r.accountId}
                              onChange={(e) => set(l.id, { accountId: e.target.value })}
                            >
                              <option value="">—</option>
                              {accounts.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {accountOptionLabel(a)}
                                </option>
                              ))}
                            </Select>
                          </>
                        ) : (
                          <>
                            <Label className="text-xs">{t.payMethodVendor}</Label>
                            <p className="pt-2 text-xs text-muted-foreground">
                              {t.payVendorHint.replace("{vendor}", vendorName ?? "")}
                            </p>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                  {r.on && r.method === "CASH" && r.accountId && (
                    <RateField
                      id={`lcp-rate-${l.id}`}
                      name={`rate-${l.id}`}
                      from={deal.from}
                      to={deal.to}
                      amount={r.amount}
                      dailyRate={deal.daily?.rate ?? null}
                      since={deal.daily?.since}
                      bankRate={deal.daily?.bank}
                      value={deal.value}
                      onValueChange={(rate) => set(l.id, { typed: { pair: deal.pair, rate } })}
                    />
                  )}
                </li>
              );
            })}
          </ul>

          {open_lines.length === 0 && (
            <p className="text-sm text-muted-foreground">{t.payNothingOwed}</p>
          )}

          {(cashTotals.size > 0 || vendorTotals.size > 0) && (
            <div className="space-y-1 rounded-lg bg-muted/40 p-3 text-sm">
              {[...cashTotals].map(([cur, amt]) => (
                <div key={`c-${cur}`} className="flex justify-between gap-4">
                  <span className="text-muted-foreground">{t.payLeavingAccounts}</span>
                  <span className="font-medium tabular-nums">
                    {formatMoney(amt, cur, locale)}
                  </span>
                </div>
              ))}
              {[...vendorTotals].map(([cur, amt]) => (
                <div key={`v-${cur}`} className="flex justify-between gap-4">
                  <span className="text-muted-foreground">{t.payOntoVendor}</span>
                  <span className="font-medium tabular-nums">
                    {formatMoney(amt, cur, locale)}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="lcp-date">{t.date}</Label>
            <Input
              id="lcp-date"
              name="date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>

          <NoteField id="lcp-note" />

          <PaymentPaperworkFields
            id="lcp"
            file={paperwork.file}
            onPickFile={paperwork.setFile}
            disabled={pending || paperwork.uploading}
            error={err("externalRef")}
          />

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={!canSubmit}>
              {t.paySubmit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Row = {
  on: boolean;
  amount: string;
  method: "CASH" | "VENDOR";
  accountId: string;
  /** The rate typed, and the two currencies it was typed for. */
  typed?: { pair: string; rate: string };
};

// Everything still owed, ticked, prefilled with the full remaining amount and
// pointed at the first account that can actually pay it — so "pay the whole
// shipment as it stands" is one click, exactly as it was before rows existed.
//
// An account in the cost's OWN currency is preferred over a main one: paying a
// dollar bill in dollars needs no conversion at all, which is the answer that
// can't be wrong.
function seed(
  lines: LandedCostLineRow[],
  accounts: PaymentAccount[],
  main: string,
): Record<string, Row> {
  return Object.fromEntries(
    lines.map((l) => [
      l.id,
      {
        on: true,
        amount: l.remaining,
        method: "CASH" as const,
        accountId:
          (
            accounts.find((a) => a.currency === l.currency) ??
            accounts.find((a) => a.currency === main)
          )?.id ?? "",
      },
    ]),
  );
}
