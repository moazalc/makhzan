import type { Prisma } from "@/lib/generated/prisma/client";
import type { Currency, InvoiceDirection } from "@/lib/generated/prisma/enums";
import type { EditTarget } from "./components/document-builder";
import { perMainOf } from "./money-view";

type Draft = {
  id: string;
  direction: InvoiceDirection;
  customerId: string | null;
  note: string | null;
  date: Date;
  discountPct: Prisma.Decimal;
  currency: Currency;
  rateToMain: Prisma.Decimal | null;
  shownCurrency: Currency | null;
  shownRate: Prisma.Decimal | null;
  lines: {
    productId: string | null;
    description: string;
    quantity: Prisma.Decimal;
    unitPrice: Prisma.Decimal;
    discountPct: Prisma.Decimal;
    taxRate: Prisma.Decimal;
  }[];
};

/**
 * A saved draft, as the document screen opens it: in the currency it was looked
 * at in. One from before documents were kept in the main currency opens in its
 * own; a purchase is converted when it is saved, a sale stays as it was agreed.
 */
export function editTargetOf(doc: Draft, kind: EditTarget["kind"], main: Currency, backHref: string): EditTarget {
  const inMain = doc.currency === main;
  const currency = inMain ? (doc.shownCurrency ?? main) : doc.currency;
  return {
    id: doc.id,
    kind,
    customerId: doc.customerId ?? "",
    note: doc.note ?? "",
    date: doc.date.toISOString().slice(0, 10),
    discountPct: doc.discountPct.toString(),
    currency,
    perMain: inMain ? (doc.shownRate?.toString() ?? "") : perMainOf(doc),
    owedIn: !inMain && doc.direction === "SALE" ? doc.currency : undefined,
    backHref,
    lines: doc.lines
      .filter((l) => l.productId)
      .map((l) => ({
        productId: l.productId as string,
        description: l.description,
        quantity: l.quantity.toString(),
        unitPrice: l.unitPrice.toString(),
        mainPrice: inMain && currency !== main ? l.unitPrice.toString() : undefined,
        discountPct: l.discountPct.toString(),
        taxRate: l.taxRate.toString(),
      })),
  };
}
