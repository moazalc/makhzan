"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "@/components/ui/toast";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  FormActions,
  FormError,
  FormGrid,
} from "@/components/layout/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RateField } from "@/components/ui/rate-field";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { createTransferAction, type TransferFormState } from "../actions";
import { accountOptionLabel } from "@/modules/banking/colors";
import { PaymentPaperworkFields, usePaymentPaperwork } from "./payment-paperwork";

export type AccountOption = {
  id: string;
  ref: string;
  name: string;
  currency: string;
  color: string | null;
  isDefault: boolean;
};

export function TransferForm({
  accounts,
  dailyRates,
  initialFromId,
}: {
  accounts: AccountOption[];
  /** Today's rate per currency code, for prefilling. Null where none is on file. */
  dailyRates: Record<string, string | null>;
  /** The account the transfer leaves from, when opened from that account's page. */
  initialFromId?: string;
}) {
  const dict = useDict();
  const t = dict.banking;
  const [state, formAction, pending] = useActionState<TransferFormState, FormData>(
    createTransferAction,
    {},
  );
  const router = useRouter();
  const paperwork = usePaymentPaperwork();
  const handled = useRef(false);

  // Saved: attach the slip (if any) to both legs, then leave for the list.
  useEffect(() => {
    if (!state.ok || !state.redirectTo || handled.current) return;
    handled.current = true;
    const to = state.redirectTo;
    paperwork.afterPost(state.posted, (stored) => {
      if (!stored) toast.error(dict.attachments.uploadFailed);
      router.push(to);
    });
  }, [state, paperwork, router, dict.attachments.uploadFailed]);

  const initialFrom = accounts.find((a) => a.id === initialFromId)?.id ?? accounts[0]?.id ?? "";
  const [fromId, setFromId] = useState(initialFrom);
  const [toId, setToId] = useState(
    accounts.find((a) => a.id !== initialFrom)?.id ?? accounts[0]?.id ?? "",
  );
  // Controlled so RateField can show what the transfer actually converts to.
  const [fromAmount, setFromAmount] = useState("");
  const [rate, setRate] = useState("");
  // Controlled only to survive the form reset React 19 runs after a failed submit.
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");

  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const fromCur = byId.get(fromId)?.currency;
  const toCur = byId.get(toId)?.currency;

  // The day's cross rate between two arbitrary currencies, via base: both legs
  // are quoted against base, so from/to gives "1 from = ? to". Same derivation
  // the invoice payment dialogs use.
  const crossRate = useMemo(() => {
    if (!fromCur || !toCur || fromCur === toCur) return null;
    const a = dailyRates[fromCur];
    const b = dailyRates[toCur];
    if (!a || !b || Number(b) === 0) return null;
    return String(Number(a) / Number(b));
  }, [fromCur, toCur, dailyRates]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <form action={formAction} className="space-y-6">
      <FormError>{formError}</FormError>

      <FormGrid>
        <div className="space-y-2">
          <Label htmlFor="fromAccountId">{t.transfer.from}</Label>
          <Select
            id="fromAccountId"
            name="fromAccountId"
            value={fromId}
            onChange={(e) => setFromId(e.target.value)}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {accountOptionLabel(a)}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="toAccountId">{t.transfer.to}</Label>
          <Select
            id="toAccountId"
            name="toAccountId"
            value={toId}
            onChange={(e) => setToId(e.target.value)}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {accountOptionLabel(a)}
              </option>
            ))}
          </Select>
          {err("toAccountId") && (
            <p className="text-sm text-destructive">{err("toAccountId")}</p>
          )}
        </div>
      </FormGrid>

      <FormGrid>
        <div className="space-y-2">
          <Label htmlFor="fromAmount">
            {t.transfer.amount}
            {fromCur ? ` (${fromCur})` : ""}
          </Label>
          <Input
            id="fromAmount"
            name="fromAmount"
            type="text"
            inputMode="decimal"
            className="text-end tabular-nums"
            autoComplete="off"
            value={fromAmount}
            onChange={(e) => setFromAmount(e.target.value)}
          />
          {err("fromAmount") && (
            <p className="text-sm text-destructive">{err("fromAmount")}</p>
          )}
        </div>
        {/* Renders nothing when both accounts share a currency, and flips
            direction so a dinar→dollar move is still quoted "1 USD = 9 LYD". */}
        <RateField
          id="rate"
          name="rate"
          from={fromCur ?? ""}
          to={toCur ?? ""}
          amount={fromAmount}
          dailyRate={crossRate}
          value={rate || crossRate || ""}
          onValueChange={setRate}
          error={err("rate")}
        />
      </FormGrid>

      <FormGrid>
        <div className="space-y-2">
          <Label htmlFor="date">{t.transfer.date}</Label>
          <Input
            id="date"
            name="date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
      </FormGrid>

      <div className="space-y-2">
        <Label htmlFor="note">{t.transfer.note}</Label>
        <Textarea
          id="note"
          name="note"
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>

      <FormGrid>
        <PaymentPaperworkFields
          id="transfer"
          file={paperwork.file}
          onPickFile={paperwork.setFile}
          disabled={pending || paperwork.uploading}
          error={err("externalRef")}
        />
      </FormGrid>

      <FormActions>
        <Button type="submit" disabled={pending || paperwork.uploading || state.ok}>
          {t.transfer.submit}
        </Button>
        <Link href="/banking/transfers" className={cn(buttonVariants({ variant: "outline" }))}>
          {dict.common.cancel}
        </Link>
      </FormActions>
    </form>
  );
}
