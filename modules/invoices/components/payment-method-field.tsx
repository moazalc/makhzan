"use client";

import { useI18n } from "@/components/providers/i18n-provider";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { fill } from "@/components/dashboard/format";
import { formatMoney, formatNumber } from "@/lib/format";

export type PaymentRateType = "CASH" | "BANK";

/**
 * Cash or transfer, for a USD debt paid in dinars (Phase 1c, Decisions 4–6).
 *
 * Takes the rate field's place on that pair: the rate is not typed, the server
 * reads today's rate of the chosen type from the table. This only shows the
 * dinars it will come to, at the same daily rate. Transfer is disabled while no
 * bank rate is entered today — the server would refuse it anyway — and is NOT
 * switched to cash behind the user's back: a transfer booked at the cash rate is
 * the wrong number.
 */
export function PaymentMethodField({
  id,
  name,
  value,
  onValueChange,
  amount,
  accountCurrency,
  cashRate,
  bankRate,
}: {
  id: string;
  /** Submits as a form field under this name when given. */
  name?: string;
  value: PaymentRateType;
  onValueChange: (value: PaymentRateType) => void;
  /** The amount owed being paid, in the invoice's currency. */
  amount: number;
  accountCurrency: string;
  /** Today's cash and bank rates for the pair; null when none is on file. */
  cashRate: string | null;
  bankRate: string | null;
}) {
  const { dict, locale } = useI18n();
  const t = dict.invoices.payment;
  const rate = value === "BANK" ? bankRate : cashRate;
  const converted = rate && amount > 0 ? Math.round(amount * Number(rate) * 100) / 100 : null;

  return (
    <div className="space-y-2">
      {name && <input type="hidden" name={name} value={value} />}
      <Label>{t.method}</Label>
      <RadioGroup
        value={value}
        onValueChange={(v) => onValueChange(String(v) === "BANK" ? "BANK" : "CASH")}
        className="flex flex-wrap gap-x-6 gap-y-2"
      >
        <div className="flex items-center gap-2">
          <RadioGroupItem id={`${id}-cash`} value="CASH" />
          <Label htmlFor={`${id}-cash`} className="font-normal">
            {t.methodCash}
          </Label>
        </div>
        <div className="flex items-center gap-2">
          <RadioGroupItem id={`${id}-bank`} value="BANK" disabled={!bankRate} />
          <Label htmlFor={`${id}-bank`} className="font-normal">
            {t.methodTransfer}
          </Label>
        </div>
      </RadioGroup>
      {!bankRate && <p className="text-xs text-muted-foreground">{t.noBankRateToday}</p>}
      {converted !== null && rate && (
        <p className="text-sm tabular-nums">
          {fill(t.methodAmount, {
            amount: formatMoney(converted, accountCurrency, locale),
            rate: formatNumber(Number(rate), locale, { maximumFractionDigits: 6 }),
          })}
        </p>
      )}
    </div>
  );
}
