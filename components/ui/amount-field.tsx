"use client";

import { useDict } from "@/components/providers/i18n-provider";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// The amount input shared by every "register payment" dialog, with a "Full
// amount" shortcut under it.
//
// The full figure is already prefilled, so the shortcut isn't there for the
// first keystroke — it's the way BACK to settling in full after the user has
// typed a partial figure over it, without having to re-read the remaining off
// the page behind the dialog. Hidden while the field already holds the full
// amount, so it never offers a no-op, and hidden when there is no known full
// amount to offer.
//
// Controlled on purpose: several callers already derive something from the
// amount (a cross-currency cash preview, say), and one owner of the value beats
// two sources of truth.
export function AmountField({
  id,
  name,
  label,
  full,
  value,
  onValueChange,
  hint,
  error,
}: {
  id: string;
  name: string;
  label: string;
  // The whole outstanding figure as a plain decimal string, exactly as it will
  // be submitted. "" or "0" means there's nothing to offer.
  full: string;
  value: string;
  onValueChange: (next: string) => void;
  hint?: string;
  error?: string;
}) {
  const dict = useDict();
  const showFull = Number(full) > 0 && value.trim() !== full;

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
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
      {(hint || showFull) && (
        <div className="flex items-start justify-between gap-3">
          <p className="text-xs text-muted-foreground">{hint}</p>
          {showFull && (
            <button
              type="button"
              onClick={() => onValueChange(full)}
              className="shrink-0 text-xs font-medium text-primary underline-offset-2 hover:underline"
            >
              {dict.common.fullAmount}
            </button>
          )}
        </div>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
