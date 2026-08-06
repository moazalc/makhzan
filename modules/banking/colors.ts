import type { BankAccountColor } from "@/lib/generated/prisma/client";

// The account recognition palette — the ONLY place a colour is defined. Adding
// a colour means adding the enum value in banking.prisma and one row here;
// nothing else hardcodes a swatch.
//
// Two renderings per colour, because accounts are picked in two very different
// widgets:
//   • `dot` — Tailwind classes for a real swatch (list rows, the form picker,
//     the detail header). Fixed palette shades, legible on both themes.
//   • `emoji` — a coloured circle glyph for native `<option>` labels. Native
//     selects don't render markup, so this is the only way colour survives in
//     a picker; it also degrades to something meaningful in plain text (an
//     export, a screen reader, a browser with no emoji font).
//
// Class strings are written out in full so Tailwind's scanner sees them.

export const ACCOUNT_COLORS = [
  "RED",
  "ORANGE",
  "YELLOW",
  "GREEN",
  "BLUE",
  "PURPLE",
  "BROWN",
  "GRAY",
] as const satisfies readonly BankAccountColor[];

export type AccountColorSpec = {
  dot: string;
  emoji: string;
  label: { en: string; ar: string };
};

export const ACCOUNT_COLOR_SPEC: Record<BankAccountColor, AccountColorSpec> = {
  RED: { dot: "bg-red-500", emoji: "🔴", label: { en: "Red", ar: "أحمر" } },
  ORANGE: { dot: "bg-orange-500", emoji: "🟠", label: { en: "Orange", ar: "برتقالي" } },
  YELLOW: { dot: "bg-yellow-400", emoji: "🟡", label: { en: "Yellow", ar: "أصفر" } },
  GREEN: { dot: "bg-green-500", emoji: "🟢", label: { en: "Green", ar: "أخضر" } },
  BLUE: { dot: "bg-blue-500", emoji: "🔵", label: { en: "Blue", ar: "أزرق" } },
  PURPLE: { dot: "bg-purple-500", emoji: "🟣", label: { en: "Purple", ar: "بنفسجي" } },
  BROWN: { dot: "bg-amber-800", emoji: "🟤", label: { en: "Brown", ar: "بني" } },
  GRAY: { dot: "bg-slate-400", emoji: "⚪", label: { en: "Gray", ar: "رمادي" } },
};

/** Narrows the loose string a query/form hands back to a palette entry. */
export function accountColorSpec(
  color: string | null | undefined,
): AccountColorSpec | null {
  if (!color) return null;
  return ACCOUNT_COLOR_SPEC[color as BankAccountColor] ?? null;
}

/**
 * The label for one `<option>` in an account picker: colour glyph, name, and
 * currency. Colourless accounts get no glyph rather than a placeholder, so an
 * unpainted list still reads as a clean column of names.
 */
export function accountOptionLabel(account: {
  name: string;
  currency?: string | null;
  color?: string | null;
}): string {
  const spec = accountColorSpec(account.color);
  const prefix = spec ? `${spec.emoji} ` : "";
  const suffix = account.currency ? ` (${account.currency})` : "";
  return `${prefix}${account.name}${suffix}`;
}
