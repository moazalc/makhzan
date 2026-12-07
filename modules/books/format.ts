import type { Prisma } from "@/lib/generated/prisma/client";

// A balance is debit − credit. It is shown as its size and the side it sits on
// (plan Decision 5); zero sits on neither.
export type Side = "DR" | "CR";

export function sideOf(d: Prisma.Decimal): Side | null {
  if (d.isZero()) return null;
  return d.isNegative() ? "CR" : "DR";
}
