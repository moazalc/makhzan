"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { useDict, useMainCurrency } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  FormActions,
  FormError,
  FormGrid,
} from "@/components/layout/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DealRateField } from "@/components/ui/deal-rate-field";
import { Select } from "@/components/ui/select";
import { PartySelect } from "@/components/ui/party-select";
import { CurrencyField } from "@/components/ui/currency-select";
import { cn } from "@/lib/utils";
import { createLoanAction, type FormState } from "../actions";
import type { AccountOption } from "./transfer-form";
import { accountOptionLabel } from "@/modules/banking/colors";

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
  const [currency, setCurrency] = useState<string>(useMainCurrency());
  const [counterpartyId, setCounterpartyId] = useState("");
  const [principal, setPrincipal] = useState("");
  const [date, setDate] = useState("");

  // Only accounts in the chosen currency can carry the cash leg.
  const cashAccounts = accounts.filter((a) => a.currency === currency);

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
          <Label htmlFor="counterpartyId">{t.loan.counterparty}</Label>
          <PartySelect
            id="counterpartyId"
            name="counterpartyId"
            value={counterpartyId}
            onChange={setCounterpartyId}
            options={counterparties}
            invalid={Boolean(err("counterpartyId"))}
          />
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
        <CurrencyField id="currency" name="currency" label={t.loan.currency}
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
          />
        <div className="space-y-2">
          <Label htmlFor="principal">{t.loan.principal}</Label>
          <Input
            id="principal"
            name="principal"
            type="text"
            inputMode="decimal"
            className="text-end tabular-nums"
            autoComplete="off"
            value={principal}
            onChange={(e) => setPrincipal(e.target.value)}
          />
          {err("principal") && (
            <p className="text-sm text-destructive">{err("principal")}</p>
          )}
        </div>
      </FormGrid>

      <div className="space-y-2">
        <Label htmlFor="accountId">{t.loan.account}</Label>
        <Select id="accountId" name="accountId" defaultValue="">
          <option value="">—</option>
          {cashAccounts.map((a) => (
            <option key={a.id} value={a.id}>
              {accountOptionLabel(a)}
            </option>
          ))}
        </Select>
        <p className="text-xs text-muted-foreground">{t.loan.accountHint}</p>
      </div>

      <FormGrid>
        <div className="space-y-2">
          <Label htmlFor="date">{t.loan.date}</Label>
          <Input id="date" name="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <DealRateField
          id="rate"
          currency={currency}
          accountCurrency={currency}
          amount={principal}
          date={date}
          error={err("rate")}
        />
      </FormGrid>

      <div className="space-y-2">
        <Label htmlFor="note">{t.loan.note}</Label>
        <Textarea id="note" name="note" rows={2} />
      </div>

      <FormActions>
        <Button type="submit" disabled={pending}>
          {t.loan.submit}
        </Button>
        <Link href="/banking/loans" className={cn(buttonVariants({ variant: "outline" }))}>
          {dict.common.cancel}
        </Link>
      </FormActions>
    </form>
  );
}
