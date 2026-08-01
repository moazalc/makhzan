"use client";

import { useState } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

// The whole-document discount, enterable either way round.
//
// What the document STORES is always a percentage — that is load-bearing, not a
// UI detail: `lineAmounts` folds the document discount into every line's net, so
// the purchase cost basis, the landed-cost spread and per-line crediting all see
// it. A stored "amount off the footer" would be invisible to every one of them.
//
// But a negotiated discount is usually agreed as a NUMBER ("take 1,000 off"),
// not as a percentage, and working out 8.1% by hand to express it is exactly the
// kind of arithmetic that produces a wrong invoice. So amount is an input MODE:
// type the money, the percentage is derived and stored, and both are shown
// either way so nothing is hidden.
//
// The amount can't exceed the lines' gross — the server also refuses a
// percentage outside 0–100, which is the same rule stated the other way.
type Mode = "pct" | "amount";

export function DocumentDiscountField({
  id,
  value,
  onValueChange,
  gross,
  currency,
  label,
  hint,
  tooLargeLabel,
  error,
}: {
  id: string;
  /** The canonical percentage, as a plain decimal string. */
  value: string;
  onValueChange: (next: string) => void;
  /** Lines total BEFORE the document discount — what a typed amount is measured against. */
  gross: number;
  currency: string;
  /** Wording comes from the caller: buying mentions the cost effect, selling doesn't. */
  label: string;
  hint: string;
  tooLargeLabel: string;
  error?: string;
}) {
  const { locale } = useI18n();

  const [mode, setMode] = useState<Mode>("pct");
  // Only used in amount mode: the text being typed, so a half-entered "1," is
  // not rewritten under the cursor by a round-trip through the percentage.
  const [amountText, setAmountText] = useState<string | null>(null);

  const pct = Number(value) || 0;
  const derivedAmount = (gross * pct) / 100;
  const shownAmount = amountText ?? (pct > 0 ? String(round2(derivedAmount)) : "");

  const typedAmount = Number(shownAmount) || 0;
  const over = mode === "amount" && gross > 0 && typedAmount > gross;

  const setFromAmount = (next: string) => {
    setAmountText(next);
    const amount = Number(next) || 0;
    if (gross <= 0) return; // nothing to take a percentage of yet
    // Clamped: a 120%-of-the-order discount is a typo, and the server rejects it
    // anyway. Clamping here means the preview never shows a negative total.
    const clamped = Math.min(Math.max(amount, 0), gross);
    onValueChange(String(round6((clamped / gross) * 100)));
  };

  const switchTo = (next: Mode) => {
    setMode(next);
    // Entering amount mode seeds the box from whatever the percentage is worth
    // right now; leaving it drops the draft text so the percentage rules again.
    setAmountText(next === "amount" ? (pct > 0 ? String(round2(derivedAmount)) : "") : null);
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <Label htmlFor={id} className="font-normal text-muted-foreground">
            {label}
          </Label>
          <p className="mt-0.5 text-xs text-muted-foreground/80">{hint}</p>
        </div>
        <div className="flex items-center gap-1">
          {/* Two buttons rather than a select: there are exactly two modes and
              the current one has to be readable at a glance. */}
          <ModeButton active={mode === "pct"} onClick={() => switchTo("pct")}>
            %
          </ModeButton>
          <ModeButton active={mode === "amount"} onClick={() => switchTo("amount")}>
            {currency}
          </ModeButton>
          {mode === "pct" ? (
            <Input
              id={id}
              inputMode="decimal"
              value={value}
              onChange={(e) => onValueChange(e.target.value)}
              className="w-24 text-end tabular-nums"
              aria-invalid={error ? true : undefined}
            />
          ) : (
            <Input
              id={id}
              inputMode="decimal"
              value={shownAmount}
              onChange={(e) => setFromAmount(e.target.value)}
              className={cn("w-28 text-end tabular-nums", over && "border-destructive")}
              aria-invalid={over || error ? true : undefined}
            />
          )}
        </div>
      </div>

      {/* The other reading of the same discount — the answer to "so what is that
          in percent?" without leaving the field. */}
      {pct > 0 && (
        <p className="text-end text-xs text-muted-foreground tabular-nums">
          {formatNumber(String(round6(pct)), locale, { maximumFractionDigits: 4 })}% ·{" "}
          {formatMoney(round2(derivedAmount), currency, locale)}
        </p>
      )}
      {over && <p className="text-end text-xs text-destructive">{tooLargeLabel}</p>}
      {error && <p className="text-end text-xs text-destructive">{error}</p>}
    </div>
  );
}

function ModeButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "h-8 rounded-md px-2 text-xs font-medium transition-colors",
        active
          ? "bg-primary text-primary-foreground"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

const round2 = (n: number) => Math.round(n * 100) / 100;
/** Matches the column: Decimal(9,6). */
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
