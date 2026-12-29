"use client";

import { useState } from "react";
import { useMainCurrency } from "@/components/providers/i18n-provider";
import { useDailyRate } from "@/components/providers/rates-provider";
import { RateField } from "@/components/ui/rate-field";

/**
 * What the one rate of a payment is between (lib/deal-rate.ts): the record's
 * currency into the account's, or into the main one when they are the same.
 */
export function dealPair(currency: string, accountCurrency: string, main: string) {
  return { from: currency, to: currency === accountCurrency ? main : accountCurrency };
}

/**
 * The one rate box of a money form, prefilled with the rate on file for the
 * form's date. Shows nothing when everything is in the main currency.
 */
export function DealRateField({
  id,
  currency,
  accountCurrency,
  amount,
  date,
  initial = "",
  error,
}: {
  id: string;
  /** What the record (bill, salary, loan) is in. "" while nothing is picked yet. */
  currency: string;
  /** What the account it is paid from or into holds. */
  accountCurrency: string;
  /** In `currency`; drives the converted figure. */
  amount: string;
  date?: string;
  /** The rate a record being edited already has. */
  initial?: string;
  error?: string;
}) {
  const { from, to } = dealPair(currency, accountCurrency, useMainCurrency());
  const daily = useDailyRate(from, to, date);
  // Kept with the pair it was typed for: another account means another rate.
  const pair = `${from}>${to}`;
  const [typed, setTyped] = useState<{ pair: string; rate: string } | null>(null);
  if (!currency) return null;
  const value = typed?.pair === pair ? typed.rate : initial || daily?.rate || "";
  return (
    <RateField
      id={id}
      name="rate"
      from={from}
      to={to}
      amount={amount}
      dailyRate={daily?.rate ?? null}
      since={daily?.since}
      bankRate={daily?.bank}
      value={value}
      onValueChange={(rate) => setTyped({ pair, rate })}
      error={error}
    />
  );
}
