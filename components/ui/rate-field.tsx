"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { useDict, useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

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
const DAY = 86_400_000;

export function RateField({
  id,
  name,
  from,
  to,
  amount,
  dailyRate,
  since = null,
  bankRate = null,
  value,
  onValueChange,
  error,
  bar = false,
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
  /** When that rate was entered, so a stale one is seen before it is used. */
  since?: string | null;
  /** The bank (مصرف) rate, offered beside the cash one when there is one. */
  bankRate?: { rate: string; since: string | null } | null;
  /** Canonical rate: `1 from = value to`. */
  value: string;
  /** Receives the CANONICAL rate, whichever direction the user typed in. */
  onValueChange: (next: string) => void;
  error?: string;
  /**
   * One line, for a document's bar. With no `value` it is only offering: the box
   * is empty, and typing or tapping a rate is what starts using it.
   */
  bar?: boolean;
}) {
  const { locale, calendar } = useI18n();
  const dict = useDict();
  const t = dict.money.rates;

  // Explicit user choice; null means "follow the auto-pick below".
  const [flip, setFlip] = useState<boolean | null>(null);
  // What is literally in the box. Null means "mirror `value`", which is how an
  // externally-driven change (currency switch, dialog reopen) takes effect.
  const [text, setText] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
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
    const canonical = flipped ? invert(next, 15) : next;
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

  // The two named rates, to tap. A name is lit when its number is the one in the
  // box. Bank stays in sight, switched off, when nobody has entered it: a button
  // that is simply not there reads as a feature that is missing.
  const named = dailyRate !== null
    ? [
        { key: "CASH", label: t.typeCash, rate: dailyRate, since },
        { key: "BANK", label: t.typeBank, rate: bankRate?.rate ?? null, since: bankRate?.since ?? null },
      ]
    : [];
  const picked = named.find((n) => n.rate !== null && sameNumber(Number(n.rate), rate)) ?? null;
  const shownSince = picked ? picked.since : since;
  const far = (n: number) => n > 0 && Math.abs(rate - n) / n > 0.2;
  const deviates = daily !== null && daily > 0 && rate > 0 && far(daily) && !picked;
  // Show the day's rate the way the user is currently reading rates.
  const dailyShown = dailyRate === null ? null : flipped ? invert(dailyRate) : dailyRate;

  const num = (v: string | number) =>
    formatNumber(String(v), locale, { maximumFractionDigits: 6 });

  const names = named.map((n) => (
    <Button
      key={n.key}
      type="button"
      size="sm"
      variant={n === picked ? "secondary" : "outline"}
      aria-pressed={n === picked}
      disabled={n.rate === null}
      onClick={() => {
        if (n.rate === null) return;
        setText(null);
        onValueChange(n.rate);
      }}
    >
      {n.label} {n.rate !== null && <Expr>{num(flipped ? invert(n.rate) : n.rate)}</Expr>}
    </Button>
  ));
  const noBank = named.length > 0 && !bankRate && <p className="text-muted-foreground text-xs">{t.noBank}</p>;
  const warning = deviates && dailyShown !== null && (
    <p className="text-warning text-xs">
      {fill(t.deviationWarning, {
        daily: (
          <Expr>
            {num(dailyShown)} {quoted}
          </Expr>
        ),
      })}
    </p>
  );
  const age =
    dailyRate === null ? (
      <p className="text-muted-foreground text-xs">{t.typeIt}</p>
    ) : (
      shownSince && (
        <p className="text-muted-foreground text-xs">
          {t.latestFrom.replace("{date}", formatDate(shownSince, { locale, calendar }))}
        </p>
      )
    );
  const problem = error && <p className="text-destructive text-sm">{error}</p>;

  if (bar) {
    return (
      <div className="min-w-0 space-y-1">
        <Label htmlFor={id} className="text-muted-foreground text-xs font-normal">
          {t.fields.rate}
        </Label>
        <div className="flex flex-wrap items-center gap-2">
          <bdi dir="ltr" className="flex items-center gap-1.5 text-sm whitespace-nowrap tabular-nums">
            {num(1)} {unit} =
            <Input
              id={id}
              type="text"
              inputMode="decimal"
              dir="ltr"
              className="w-20 text-end tabular-nums"
              autoComplete="off"
              placeholder={dailyShown === null ? undefined : num(dailyShown)}
              value={shown}
              onChange={(e) => setShown(e.target.value)}
            />
            {quoted}
          </bdi>
          {names}
          {/* Today's rate needs no date; an older one says so before it is picked. */}
          {(dailyRate === null || (shownSince && now - Date.parse(shownSince) > DAY)) && age}
          {noBank}
        </div>
        {warning}
        {problem}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* A question, not an equation. `1 USD = ? LYD` reads as an instruction to
          nobody, and in Arabic the bidi algorithm reorders it into gibberish;
          asking "how many LYD to one USD?" says what to type in either language. */}
      <div className="flex items-start justify-between gap-2">
        <Label htmlFor={id} className="pt-1 leading-snug font-normal">
          {fill(t.prompt, { quoted: <Code>{quoted}</Code>, unit: <Code>{unit}</Code> })}
        </Label>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="shrink-0"
          aria-label={t.switchDirection}
          title={t.switchDirection}
          onClick={toggle}
        >
          <ArrowLeftRight className="size-4" />
        </Button>
      </div>

      {/* The unit sits beside the box rather than in the label alone, so the
          number on screen is never a bare figure of unknown denomination. */}
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type="text"
          inputMode="decimal"
          // Forced LTR: a decimal number is an LTR run whatever the page
          // direction, and letting it inherit RTL misplaces the decimal point.
          dir="ltr"
          className="flex-1 text-end tabular-nums"
          autoComplete="off"
          value={shown}
          onChange={(e) => setShown(e.target.value)}
        />
        <Code className="text-muted-foreground shrink-0 text-sm">{quoted}</Code>
      </div>
      {names.length > 0 && <div className="flex flex-wrap gap-2">{names}</div>}
      {noBank}
      {/* The form posts the canonical rate regardless of which way it was typed. */}
      <input type="hidden" name={name} value={value} />

      {/* What the typed rate actually means, as labelled rows instead of a wall
          of equations: the reading in the other direction (so the rate is
          unambiguous whichever side it was entered from), then the figure this
          document will actually carry. */}
      {rate > 0 && shownNum > 0 && (
        <dl className="bg-muted/50 space-y-1 rounded-md px-3 py-2 text-xs">
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-muted-foreground">{t.inverse}</dt>
            <dd>
              <Expr>
                {num(1)} {quoted} = {num(invert(shown))} {unit}
              </Expr>
            </dd>
          </div>
          {Number(amount) > 0 && Number.isFinite(converted) && (
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-muted-foreground">{t.convertsTo}</dt>
              <dd className="text-end">
                <Expr className="font-medium">{formatMoney(converted, to, locale)}</Expr>
                <div className="text-muted-foreground text-[11px]">
                  <Expr>
                    {formatMoney(amount, from, locale)} {flipped ? "÷" : "×"} {num(shown)}
                  </Expr>
                </div>
              </dd>
            </div>
          )}
        </dl>
      )}

      {warning}
      {age}
      {problem}
    </div>
  );
}

// --- Bidirectional text -----------------------------------------------------
//
// Currency codes and arithmetic are Latin-script LTR runs. Dropped into an
// Arabic paragraph without isolation, the bidi algorithm reorders them across
// the surrounding words — "1 USD = 9 LYD" comes out as "9 LYD = USD 1" and the
// field stops meaning anything. `<bdi>` isolates the run; `dir="ltr"` fixes its
// internal order regardless of which character happens to come first.

/** An ISO code inside prose — isolated, but keeping the paragraph's styling. */
function Code({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <bdi dir="ltr" className={className}>
      {children}
    </bdi>
  );
}

/** A whole arithmetic expression: isolated, LTR, and lined up digit-for-digit. */
function Expr({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <bdi dir="ltr" className={cn("inline-block tabular-nums", className)}>
      {children}
    </bdi>
  );
}

/**
 * `String.replace` for placeholders whose values are elements, not strings —
 * needed because every value substituted into these sentences is an LTR run
 * that has to carry its own isolation with it.
 */
function fill(template: string, values: Record<string, React.ReactNode>): React.ReactNode[] {
  return template.split(/(\{\w+\})/).map((part, i) => {
    const key = /^\{(\w+)\}$/.exec(part)?.[1];
    return <Fragment key={i}>{key && key in values ? values[key] : part}</Fragment>;
  });
}

/** The same rate, whichever way round it was typed. */
function sameNumber(a: number, b: number): boolean {
  return a > 0 && Math.abs(a - b) <= a * 1e-9;
}

/**
 * 1/x as a string. Ten significant digits, then trimmed by Number: short enough
 * not to show float noise (7.3, not 7.2999999999927). What the form submits keeps
 * fifteen, so a rate typed as 7.5 is stored as exactly that.
 */
function invert(value: string, digits = 10): string {
  const n = Number(value);
  if (!value.trim() || !Number.isFinite(n) || n <= 0) return "";
  return String(Number((1 / n).toPrecision(digits)));
}
