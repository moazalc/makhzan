"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { useDict, useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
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
//
// --- Direction -------------------------------------------------------------
//
// The VALUE this field submits is always canonical: `1 from = value to`. That is
// what `resolveRate` in lib/fx.ts expects and nothing downstream changed.
//
// What the user TYPES is a display choice. A dinar invoice settled from a dollar
// account is canonically "1 LYD = 0.111111 USD", and nobody thinks in that
// number — they think "the dollar is nine". So the field can be flipped, and it
// STARTS on whichever side reads ≥ 1, which picks the human direction on its own
// for every pair we handle. Typing on the flipped side stores 1/x, which at the
// column's six decimals costs about a hundredth of a dinar per nine thousand —
// far below the rounding already in play, and worth it to never type 0.1111 again.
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
  /** Canonical rate: `1 from = value to`. */
  value: string;
  /** Receives the CANONICAL rate, whichever direction the user typed in. */
  onValueChange: (next: string) => void;
  error?: string;
}) {
  const { locale } = useI18n();
  const dict = useDict();
  const t = dict.money.rates;

  // Explicit user choice; null means "follow the auto-pick below".
  const [flip, setFlip] = useState<boolean | null>(null);
  // What is literally in the box. Null means "mirror `value`", which is how an
  // externally-driven change (currency switch, dialog reopen) takes effect.
  const [text, setText] = useState<string | null>(null);
  // The last canonical value WE emitted, so we can tell our own echo apart from
  // a genuine outside change and avoid clobbering what is being typed.
  const emitted = useRef<string | null>(null);

  useEffect(() => {
    if (value !== emitted.current) setText(null);
  }, [value]);

  if (from === to) return null;

  // Auto-pick: quote whichever side is the bigger number. `1 USD = 9 LYD`, never
  // `1 LYD = 0.111 USD`.
  const reference = Number(value) || Number(dailyRate) || 0;
  const flipped = flip ?? (reference > 0 && reference < 1);

  // Labels/units follow the direction: flipped means "1 to = ? from".
  const unit = flipped ? to : from;
  const quoted = flipped ? from : to;

  const shown = text ?? (flipped ? invert(value) : value);

  const setShown = (next: string) => {
    setText(next);
    const canonical = flipped ? invert(next) : next;
    emitted.current = canonical;
    onValueChange(canonical);
  };

  const toggle = () => {
    // Carry the current number across the flip so the box shows the same rate
    // read the other way, rather than emptying.
    setText(invert(shown));
    setFlip(!flipped);
  };

  const rate = Number(value); // always canonical
  const shownNum = Number(shown);
  const daily = dailyRate === null ? null : Number(dailyRate);
  const converted = Number(amount) * rate;

  const deviates =
    daily !== null && daily > 0 && rate > 0 && Math.abs(rate - daily) / daily > 0.2;
  // Show the day's rate the way the user is currently reading rates.
  const dailyShown = dailyRate === null ? null : flipped ? invert(dailyRate) : dailyRate;

  const num = (v: string | number) =>
    formatNumber(String(v), locale, { maximumFractionDigits: 6 });

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>
          {t.fields.rateToBase} · 1 {unit} = ? {quoted}
        </Label>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t.switchDirection}
          title={t.switchDirection}
          onClick={toggle}
        >
          <ArrowLeftRight className="size-4" />
        </Button>
      </div>
      <Input
        id={id}
        type="text"
        inputMode="decimal"
        className="text-end tabular-nums"
        autoComplete="off"
        value={shown}
        onChange={(e) => setShown(e.target.value)}
      />
      {/* The form posts the canonical rate regardless of which way it was typed. */}
      <input type="hidden" name={name} value={value} />

      {/* Both readings, always — so the rate is unambiguous no matter which side
          it was entered from. */}
      {shownNum > 0 && rate > 0 && (
        <p className="text-xs text-muted-foreground tabular-nums">
          1 {unit} = {num(shown)} {quoted} · 1 {quoted} = {num(invert(shown))} {unit}
        </p>
      )}

      {/* The whole point of the field: the number the document will actually
          carry, in plain text, before it is saved. */}
      {Number.isFinite(converted) && rate > 0 && (
        <p className="text-xs text-muted-foreground tabular-nums">
          {flipped
            ? `${formatMoney(amount || "0", from, locale)} ÷ ${num(shown)}`
            : `${formatMoney(amount || "0", from, locale)} × ${num(shown)}`}{" "}
          = {formatMoney(converted, to, locale)}
        </p>
      )}

      {deviates && dailyShown !== null && (
        <p className="text-xs text-warning">
          {t.deviationWarning.replace("{daily}", num(dailyShown))}
        </p>
      )}
      {dailyRate === null && <p className="text-xs text-muted-foreground">{t.missing}</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

/**
 * 1/x as a display string. Ten significant digits, then trimmed by Number —
 * enough to round-trip a sane rate, short enough not to render float noise
 * (0.1111111111 rather than 0.11111111111111112).
 */
function invert(value: string): string {
  const n = Number(value);
  if (!value.trim() || !Number.isFinite(n) || n <= 0) return "";
  return String(Number((1 / n).toPrecision(10)));
}
