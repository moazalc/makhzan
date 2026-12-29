"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { HandCoins, type LucideIcon } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { AmountField } from "@/components/ui/amount-field";
import { Button } from "@/components/ui/button";
import { DealRateField } from "@/components/ui/deal-rate-field";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NoteField } from "@/components/ui/note-field";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { accountOptionLabel } from "@/modules/banking/colors";
import { defaultPaymentAccountId } from "@/modules/invoices/payment-defaults";
import { PaymentPaperworkFields, usePaymentPaperwork, type PostedRow } from "./payment-paperwork";

export type MoneyAccount = { id: string; name: string; currency: string; color: string | null };

type State = { ok?: boolean; errors?: Record<string, string[]>; posted?: PostedRow | PostedRow[] };

type Props = {
  action: (prev: Pick<State, "ok" | "errors">, formData: FormData) => Promise<State>;
  /** The module's own messages for the codes its action returns. */
  errors: Record<string, string>;
  title: string;
  hint?: string;
  submit: string;
  success: string;
  /** What the record is in. Any account can pay it, at the rate typed. */
  currency: string;
  accounts: readonly MoneyAccount[];
  amountLabel: string;
  /** All that is left: prefilled, and offered again as "full amount". */
  full?: string;
  /** Prefill something other than all of it. */
  initialAmount?: string;
  accountLabel: string;
  accountHint?: string;
  /**
   * Open on this account; "" for none. Left out, on the first one in the
   * record's own currency, so paying across currencies is always a choice.
   */
  initialAccountId?: string;
  dateLabel: string;
  minDate?: string | null;
  /**
   * The rate is asked only when the account holds another currency. An invoice
   * already froze its own; other records also ask what the money was worth.
   */
  onlyWhenCrossing?: boolean;
  /** More to ask, under the amount. `block` holds the submit back. */
  extras?: (amount: string, block: (blocked: boolean) => void) => React.ReactNode;
};

/**
 * The one form for money paid or taken against one record: an invoice, a
 * refund, an expense, a salary, a loan, an advance. Amount, account, rate, date,
 * note, bank reference and slip, in that order everywhere.
 */
export function MoneyDialog({
  trigger,
  icon: Icon = HandCoins,
  triggerVariant,
  ...form
}: Props & { trigger: string; icon?: LucideIcon; triggerVariant?: "default" | "outline" }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant={triggerVariant} />}>
        <Icon />
        {trigger}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{form.title}</DialogTitle>
        </DialogHeader>
        {/* Mounted with the dialog, so each opening starts from what is owed now. */}
        <MoneyForm {...form} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function MoneyForm({
  action,
  errors,
  hint,
  submit,
  success,
  currency,
  accounts,
  amountLabel,
  full = "",
  initialAmount = full,
  accountLabel,
  accountHint,
  initialAccountId = defaultPaymentAccountId(accounts, currency),
  dateLabel,
  minDate,
  onlyWhenCrossing = false,
  extras,
  onDone,
}: Props & { onDone: () => void }) {
  const dict = useDict();
  const [state, formAction, pending] = useActionState<State, FormData>(action, {});
  const [amount, setAmount] = useState(initialAmount);
  const [accountId, setAccountId] = useState(initialAccountId);
  const [date, setDate] = useState("");
  const [blocked, setBlocked] = useState(false);
  const paperwork = usePaymentPaperwork();
  const accountCurrency = accounts.find((a) => a.id === accountId)?.currency ?? currency;

  const handled = useRef(false);
  useEffect(() => {
    if (!state.ok || handled.current) return;
    handled.current = true;
    // The payment is saved; the bank slip (if one was picked) follows it.
    paperwork.afterPost(state.posted && [state.posted].flat(), (stored) => {
      onDone();
      toast.success(success);
      if (!stored) toast.error(dict.attachments.uploadFailed);
    });
  }, [state, paperwork, onDone, success, dict.attachments.uploadFailed]);

  const err = (field: string) => {
    const [code, detail] = state.errors?.[field] ?? [];
    if (!code) return undefined;
    const message = errors[code] ?? code;
    // Some errors name the day they wanted, which is what the reader can act on.
    return detail ? message.replace("{date}", detail) : message;
  };
  const formError = err("_form");
  const busy = pending || paperwork.uploading;

  return (
    <form action={formAction} className="space-y-4">
      {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      {formError && <ErrorBanner>{formError}</ErrorBanner>}

      <AmountField
        id="money-amount"
        name="amount"
        label={`${amountLabel} (${currency})`}
        full={full}
        value={amount}
        onValueChange={setAmount}
        error={err("amount")}
      />
      {extras?.(amount, setBlocked)}

      <div className="space-y-2">
        <Label htmlFor="money-account">{accountLabel}</Label>
        <Select id="money-account" name="accountId" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          <option value="">—</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {accountOptionLabel(a)}
            </option>
          ))}
        </Select>
        {accountHint && <p className="text-xs text-muted-foreground">{accountHint}</p>}
        {err("accountId") && <p className="text-sm text-destructive">{err("accountId")}</p>}
      </div>

      {accountId && !(onlyWhenCrossing && accountCurrency === currency) && (
        <DealRateField
          id="money-rate"
          currency={currency}
          accountCurrency={accountCurrency}
          amount={amount}
          date={date}
          error={err("rate")}
        />
      )}

      <div className="space-y-2">
        <Label htmlFor="money-date">{dateLabel}</Label>
        <Input
          id="money-date"
          name="date"
          type="date"
          min={minDate ?? undefined}
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        {err("date") && <p className="text-sm text-destructive">{err("date")}</p>}
      </div>

      <NoteField id="money-note" />

      <PaymentPaperworkFields
        id="money"
        file={paperwork.file}
        onPickFile={paperwork.setFile}
        disabled={busy}
        error={err("externalRef")}
      />

      {/* Stays in reach: the form is taller than a laptop or phone screen. */}
      <DialogFooter className="sticky -bottom-6 -mx-6 -mb-6 border-t bg-popover px-6 py-3">
        <DialogClose render={<Button type="button" variant="outline" />}>{dict.common.cancel}</DialogClose>
        <Button type="submit" disabled={busy || blocked || accounts.length === 0}>
          {submit}
        </Button>
      </DialogFooter>
    </form>
  );
}
