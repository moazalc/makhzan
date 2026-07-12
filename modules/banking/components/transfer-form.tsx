"use client";

import { useActionState, useMemo, useState } from "react";
import Link from "next/link";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { createTransferAction, type FormState } from "../actions";

export type AccountOption = {
  id: string;
  ref: string;
  name: string;
  currency: string;
  isDefault: boolean;
};

export function TransferForm({ accounts }: { accounts: AccountOption[] }) {
  const dict = useDict();
  const t = dict.banking;
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    createTransferAction,
    {},
  );

  const [fromId, setFromId] = useState(accounts[0]?.id ?? "");
  const [toId, setToId] = useState(accounts[1]?.id ?? accounts[0]?.id ?? "");

  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const fromCur = byId.get(fromId)?.currency;
  const toCur = byId.get(toId)?.currency;
  const crossCurrency = !!fromCur && !!toCur && fromCur !== toCur;

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <form action={formAction} className="max-w-2xl space-y-6">
      {formError && (
        <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {formError}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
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
                {a.name} ({a.currency})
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
                {a.name} ({a.currency})
              </option>
            ))}
          </Select>
          {err("toAccountId") && (
            <p className="text-sm text-destructive">{err("toAccountId")}</p>
          )}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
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
          />
          {err("fromAmount") && (
            <p className="text-sm text-destructive">{err("fromAmount")}</p>
          )}
        </div>
        {crossCurrency && (
          <div className="space-y-2">
            <Label htmlFor="rate">
              {t.transfer.rate} ({fromCur}→{toCur})
            </Label>
            <Input
              id="rate"
              name="rate"
              type="text"
              inputMode="decimal"
              className="text-end tabular-nums"
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">{t.transfer.rateHint}</p>
            {err("rate") && <p className="text-sm text-destructive">{err("rate")}</p>}
          </div>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="date">{t.transfer.date}</Label>
          <Input id="date" name="date" type="date" />
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="note">{t.transfer.note}</Label>
        <Textarea id="note" name="note" rows={2} />
      </div>

      <div className="flex gap-3">
        <Button type="submit" disabled={pending}>
          {t.transfer.submit}
        </Button>
        <Link href="/banking/transfers" className={cn(buttonVariants({ variant: "outline" }))}>
          {dict.common.cancel}
        </Link>
      </div>
    </form>
  );
}
