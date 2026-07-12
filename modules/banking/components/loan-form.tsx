"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { CurrencySelect } from "@/components/ui/currency-select";
import { cn } from "@/lib/utils";
import { createLoanAction, type FormState } from "../actions";
import type { AccountOption } from "./transfer-form";

export type CounterpartyOption = { id: string; code: string; name: string };

export function LoanForm({
  counterparties,
  accounts,
}: {
  counterparties: CounterpartyOption[];
  accounts: AccountOption[];
}) {
  const dict = useDict();
  const t = dict.banking;
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    createLoanAction,
    {},
  );
  const [currency, setCurrency] = useState("LYD");

  // Only accounts in the chosen currency can carry the cash leg.
  const cashAccounts = accounts.filter((a) => a.currency === currency);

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
          <Label htmlFor="counterpartyId">{t.loan.counterparty}</Label>
          <Select id="counterpartyId" name="counterpartyId" defaultValue="">
            <option value="" disabled>
              —
            </option>
            {counterparties.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.name}
              </option>
            ))}
          </Select>
          {err("counterpartyId") && (
            <p className="text-sm text-destructive">{err("counterpartyId")}</p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="direction">{t.loan.direction}</Label>
          <Select id="direction" name="direction" defaultValue="RECEIVABLE">
            <option value="RECEIVABLE">{t.loan.directions.RECEIVABLE}</option>
            <option value="PAYABLE">{t.loan.directions.PAYABLE}</option>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="currency">{t.loan.currency}</Label>
          <CurrencySelect
            id="currency"
            name="currency"
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="principal">{t.loan.principal}</Label>
          <Input
            id="principal"
            name="principal"
            type="text"
            inputMode="decimal"
            className="text-end tabular-nums"
            autoComplete="off"
          />
          {err("principal") && (
            <p className="text-sm text-destructive">{err("principal")}</p>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="accountId">{t.loan.account}</Label>
        <Select id="accountId" name="accountId" defaultValue="">
          <option value="">—</option>
          {cashAccounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.currency})
            </option>
          ))}
        </Select>
        <p className="text-xs text-muted-foreground">{t.loan.accountHint}</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="date">{t.loan.date}</Label>
          <Input id="date" name="date" type="date" />
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="note">{t.loan.note}</Label>
        <Textarea id="note" name="note" rows={2} />
      </div>

      <div className="flex gap-3">
        <Button type="submit" disabled={pending}>
          {t.loan.submit}
        </Button>
        <Link href="/banking/loans" className={cn(buttonVariants({ variant: "outline" }))}>
          {dict.common.cancel}
        </Link>
      </div>
    </form>
  );
}
