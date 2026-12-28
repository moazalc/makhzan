"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "@/components/ui/toast";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  FormActions,
  FormError,
  FormGrid,
} from "@/components/layout/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDailyRate } from "@/components/providers/rates-provider";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { quoteRate } from "@/lib/cross-rate";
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
  initialFromId,
}: {
  accounts: AccountOption[];
  /** The account the transfer leaves from, when opened from that account's page. */
  initialFromId?: string;
}) {
  const { dict, locale } = useI18n();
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
  const [fromAmount, setFromAmount] = useState("");
  // What arrived, once typed; until then the rate on file suggests it.
  const [typedTo, setTypedTo] = useState<string | null>(null);
  // Controlled only to survive the form reset React 19 runs after a failed submit.
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");

  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const fromCur = byId.get(fromId)?.currency;
  const toCur = byId.get(toId)?.currency;

  // Two currencies is an exchange: what was given, what was received, and the
  // rate that makes. Nobody is asked for the rate itself.
  const exchange = !!fromCur && !!toCur && fromCur !== toCur;
  const daily = useDailyRate(fromCur ?? "", toCur ?? "", date);
  const given = Number(fromAmount);
  const suggested =
    exchange && daily && given > 0 ? (given * Number(daily.rate)).toFixed(2) : "";
  const toAmount = typedTo ?? suggested;
  const rate = given > 0 ? Number(toAmount) / given : 0;
  const quote = (r: number) => quoteRate(fromCur ?? "", toCur ?? "", r, locale);
  const farOff = daily && rate > 0 && Math.abs(rate - Number(daily.rate)) / Number(daily.rate) > 0.2;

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
            onChange={(e) => {
              setFromId(e.target.value);
              setTypedTo(null);
            }}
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
            onChange={(e) => {
              setToId(e.target.value);
              setTypedTo(null);
            }}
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
            {exchange ? t.transfer.given : t.transfer.amount}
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
        {exchange && (
          <div className="space-y-2">
            <Label htmlFor="toAmount">
              {t.transfer.received} ({toCur})
            </Label>
            <Input
              id="toAmount"
              name="toAmount"
              type="text"
              inputMode="decimal"
              className="text-end tabular-nums"
              autoComplete="off"
              value={toAmount}
              onChange={(e) => setTypedTo(e.target.value)}
            />
            {rate > 0 && (
              <p className="text-sm text-muted-foreground">
                {t.transfer.rate}: <bdi dir="ltr">{quote(rate)}</bdi>
              </p>
            )}
            {farOff && (
              <p className="text-warning text-xs">
                {t.transfer.farOff} <bdi dir="ltr">{quote(Number(daily.rate))}</bdi>
              </p>
            )}
            {err("toAmount") && <p className="text-sm text-destructive">{err("toAmount")}</p>}
          </div>
        )}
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
          {exchange ? t.transfer.exchange : t.transfer.submit}
        </Button>
        <Link href="/banking/transfers" className={cn(buttonVariants({ variant: "outline" }))}>
          {dict.common.cancel}
        </Link>
      </FormActions>
    </form>
  );
}
