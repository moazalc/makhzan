"use client";

import { useActionState, useState } from "react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { CURRENCIES } from "@/lib/currencies";
import type { Currency } from "@/lib/generated/prisma/enums";
import type { MoneyFormState } from "../actions";

type Action = (state: MoneyFormState, formData: FormData) => Promise<MoneyFormState>;

// Record a rate. Deliberately an append form, not an edit form: the table
// beneath it is history. A new rate means the market moved; a typo is fixed
// from the table's Correct button instead (see modules/money/service.ts).
export function ExchangeRateForm({
  action,
  currencies,
  baseCurrency,
  today,
}: {
  action: Action;
  /** Non-base currencies only — the base is 1 by definition. */
  currencies: Currency[];
  baseCurrency: Currency;
  /** "YYYY-MM-DD" computed on the server, so the default isn't the browser's day. */
  today: string;
}) {
  const dict = useDict();
  const t = dict.money.rates;
  const [currency, setCurrency] = useState<Currency>(currencies[0]);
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

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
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

        {/* Only the dollar has a bank rate; any other currency submits CASH. */}
        {currency === "USD" ? (
          <Field id="type" label={t.fields.type} hint={t.typeHint} error={err("type")}>
            <Select id="type" name="type" defaultValue="CASH">
              <option value="CASH">{t.typeCash}</option>
              <option value="BANK">{t.typeBank}</option>
            </Select>
          </Field>
        ) : (
          <input type="hidden" name="type" value="CASH" />
        )}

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

        <Field
          id="rateToBase"
          label={t.fields.rateToBase}
          hint={t.rateHint.replace("{base}", baseCurrency)}
          error={err("rateToBase")}
        >
          <Input
            id="rateToBase"
            name="rateToBase"
            inputMode="decimal"
            placeholder="9.40"
            required
          />
        </Field>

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
