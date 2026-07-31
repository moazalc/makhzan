"use client";

import { useDict, useI18n } from "@/components/providers/i18n-provider";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney, formatNumber } from "@/lib/format";

// The exchange-rate input shared by every money document (spec §3.5.10).
//
// One component rather than a hand-rolled rate box per form, for the same reason
// lib/fx.ts is one module: the rules — prefill from the day's rate, show the
// converted figure as you type, warn but never block on a wild rate — have to be
// the same everywhere or users learn to distrust the number.
//
// Renders NOTHING when the two currencies match. A rate field on a same-currency
// document is a field whose only possible value is 1, and offering it invites
// someone to type something else.
//
// It warns rather than blocks above a 20% deviation because the daily rate is a
// convenience default, not a market lookup: an import business negotiates a rate
// per deal, and a genuinely different rate is the normal case. The warning is
// aimed at the one mistake worth catching — 94 typed for 9.4.
export function RateField({
  id,
  name,
  from,
  to,
  amount,
  dailyRate,
  value,
  onValueChange,
  error,
}: {
  id: string;
  name: string;
  /** The currency the amount is expressed in. */
  from: string;
  /** The currency being converted into. */
  to: string;
  /** The amount being converted, as a plain decimal string — drives the preview. */
  amount: string;
  /** Today's rate on file, or null when none is recorded. */
  dailyRate: string | null;
  value: string;
  onValueChange: (next: string) => void;
  error?: string;
}) {
  const { locale } = useI18n();
  const dict = useDict();
  const t = dict.money.rates;

  if (from === to) return null;

  const rate = Number(value);
  const daily = dailyRate === null ? null : Number(dailyRate);
  const converted = Number(amount) * rate;

  const deviates =
    daily !== null && daily > 0 && rate > 0 && Math.abs(rate - daily) / daily > 0.2;

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>
        {t.fields.rateToBase} · 1 {from} = ? {to}
      </Label>
      <Input
        id={id}
        name={name}
        type="text"
        inputMode="decimal"
        className="text-end tabular-nums"
        autoComplete="off"
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
      />

      {/* The whole point of the field: the number the document will actually
          carry, in plain text, before it is saved. */}
      {Number.isFinite(converted) && rate > 0 && (
        <p className="text-xs text-muted-foreground tabular-nums">
          {formatMoney(amount || "0", from, locale)} × {formatNumber(value, locale, {
            maximumFractionDigits: 6,
          })}{" "}
          = {formatMoney(converted, to, locale)}
        </p>
      )}

      {deviates && (
        <p className="text-xs text-warning">
          {t.deviationWarning.replace(
            "{daily}",
            formatNumber(dailyRate, locale, { maximumFractionDigits: 6 }),
          )}
        </p>
      )}
      {dailyRate === null && <p className="text-xs text-muted-foreground">{t.missing}</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
