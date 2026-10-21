"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { HandCoins, Info } from "lucide-react";
import { useI18n } from "@/components/providers/i18n-provider";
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
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { payLandedCostAction, type DialogFormState } from "../actions";
import type { LandedCostLineRow } from "../service";
import type { PaymentAccount } from "./pay-vendor-dialog";
import { accountOptionLabel } from "@/modules/banking/colors";

// Each cost on a shipment is settled its own way. The sea freight is invoiced in
// dollars by the shipping line and paid out of the dollar account; the customs
// duty is in dinars and comes out of the dinar account; the clearing agent is as
// often as not paid by the vendor on our behalf, which is not a payment at all
// but a debt moving onto their آجل. One dialog row per cost, so all three can
// happen in the same submission.
//
// The rate is NOT a field here. Each cost carries the rate it was entered at,
// that rate is already inside the product cost and inside the reported margin of
// everything since sold from this stock, and settling at a different one would
// quietly restate closed months. It's shown, with a tooltip saying where to
// change it (edit the landed cost), and that's all.
export function PayLandedCostDialog({
  landedCostId,
  invoiceId,
  baseCurrency,
  lines,
  accounts,
  vendorName,
}: {
  landedCostId: string;
  invoiceId: string;
  /** The document's own denomination — what every line converts INTO. */
  baseCurrency: string;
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

  // Only costs with something still owed are worth showing — a fully-settled
  // freight bill is history, not a decision.
  const open_lines = useMemo(() => lines.filter((l) => Number(l.remaining) > 0), [lines]);

  // Per-cost state, keyed by line id. `on` is the row's own checkbox: everything
  // still owed starts ticked, because "pay the lot" is the common case and the
  // per-cost control exists for when it isn't.
  const [rows, setRows] = useState<Record<string, Row>>(() => seed(open_lines, accounts, baseCurrency));

  const handleOpenChange = (next: boolean) => {
    if (next) setRows(seed(open_lines, accounts, baseCurrency));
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
    const out =
      acct.currency === l.currency
        ? Number(r.amount)
        : Number(r.amount) * Number(l.exchangeRate);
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
      accountId: rows[l.id].method === "CASH" ? rows[l.id].accountId : undefined,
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
              // The line's rate is the only one available, so the accounts it can
              // come out of are the ones that rate can reach: its own currency,
              // or base. Anything else would need a number nobody has agreed.
              const usable = accounts.filter(
                (a) => a.currency === l.currency || a.currency === baseCurrency,
              );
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
                    {/* The rate, stated but not editable. It's shown because a
                        dinar figure will appear below it if they pay from the
                        dinar account, and an unexplained number is worse than
                        one you can hover. */}
                    {l.currency !== baseCurrency && (
                      <TooltipProvider delay={100}>
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <span className="inline-flex shrink-0 cursor-help items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs tabular-nums text-muted-foreground" />
                            }
                          >
                            <Info className="size-3" />
                            1 {l.currency} = {Number(l.exchangeRate)} {baseCurrency}
                          </TooltipTrigger>
                          <TooltipContent className="max-w-64 text-start">
                            {t.frozenRateHint}
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    )}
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
                              {usable.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {accountOptionLabel(a)}
                                </option>
                              ))}
                            </Select>
                            {usable.length === 0 && (
                              <p className="text-xs text-destructive">{t.payNoAccount}</p>
                            )}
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
            <Input id="lcp-date" name="date" type="date" />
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

type Row = { on: boolean; amount: string; method: "CASH" | "VENDOR"; accountId: string };

// Everything still owed, ticked, prefilled with the full remaining amount and
// pointed at the first account that can actually pay it — so "pay the whole
// shipment as it stands" is one click, exactly as it was before rows existed.
//
// An account in the cost's OWN currency is preferred over a base one: paying a
// dollar bill in dollars needs no conversion at all, which is the answer that
// can't be wrong.
function seed(
  lines: LandedCostLineRow[],
  accounts: PaymentAccount[],
  base: string,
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
            accounts.find((a) => a.currency === base)
          )?.id ?? "",
      },
    ]),
  );
}
