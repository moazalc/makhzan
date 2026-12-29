"use client";

import { useActionState, useState } from "react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { CURRENCIES } from "@/lib/currencies";
import type { Currency, RateType } from "@/lib/generated/prisma/enums";
import type { MoneyFormState } from "../actions";
import { RateInput } from "./rate-input";

type Action = (state: MoneyFormState, formData: FormData) => Promise<MoneyFormState>;

// Record a rate. Deliberately an append form, not an edit form: the table
// beneath it is history. A new rate means the market moved; a typo is fixed
// from the table's Correct button instead (see modules/money/service.ts).
export function ExchangeRateForm({
  action,
  currencies,
  mainCurrency,
  known,
  today,
}: {
  action: Action;
  /** Every currency but the main one, which is 1 by definition. */
  currencies: Currency[];
  mainCurrency: Currency;
  /** The rate in force per currency, into the main one: which way round to ask. */
  known: Record<string, Record<RateType, string | null>>;
  /** "YYYY-MM-DD" computed on the server, so the default isn't the browser's day. */
  today: string;
}) {
  const dict = useDict();
  const t = dict.money.rates;
  const [currency, setCurrency] = useState<Currency>(currencies[0]);
  const [type, setType] = useState<RateType>("CASH");
  const [state, formAction, pending] = useActionState<MoneyFormState, FormData>(action, {});

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  if (currencies.length === 0) {
    return <p className="text-sm text-muted-foreground">{t.noForeignCurrencies}</p>;
  }

  return (
    <form action={formAction} className="space-y-4" key={state.ok ? "saved" : "editing"}>
      {formError && <ErrorBanner>{formError}</ErrorBanner>}
      {state.ok && (
        <p className="rounded-md border bg-muted px-3 py-2 text-sm text-success">{t.saved}</p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Field id="currency" label={t.fields.currency} error={err("currency")}>
          <Select
            id="currency"
            name="currency"
            value={currency}
            onChange={(e) => setCurrency(e.target.value as Currency)}
            required
          >
            {CURRENCIES.filter((c) => currencies.includes(c.code)).map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}
              </option>
            ))}
          </Select>
        </Field>

        <Field id="type" label={t.fields.type} hint={t.typeHint} error={err("type")}>
          <Select id="type" name="type" value={type} onChange={(e) => setType(e.target.value as RateType)}>
            <option value="CASH">{t.typeCash}</option>
            <option value="BANK">{t.typeBank}</option>
          </Select>
        </Field>

        <Field
          id="effectiveFrom"
          label={t.fields.effectiveFrom}
          hint={t.dateHint}
          error={err("effectiveFrom")}
        >
          <Input
            id="effectiveFrom"
            name="effectiveFrom"
            type="date"
            defaultValue={today}
            required
          />
        </Field>

        <RateInput
          key={currency}
          label={t.fields.rate}
          currency={currency}
          mainCurrency={mainCurrency}
          known={known[currency]?.[type] ?? known[currency]?.CASH ?? null}
          error={err("rate")}
        />

        <Field id="note" label={t.fields.note} error={err("note")}>
          <Input id="note" name="note" placeholder={t.notePlaceholder} />
        </Field>
      </div>

      <Button type="submit" disabled={pending}>
        {pending ? t.saving : t.save}
      </Button>
    </form>
  );
}
