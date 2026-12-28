import "server-only";
import { worthAtDocument } from "@/lib/main-money";
import {
  Prisma,
  type CreditDirection,
  type Currency,
} from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { money } from "@/lib/fx";

/**
 * How much this party has been given, and given us, in discounts (خصومات).
 *
 * ## Why this is not part of the statement
 *
 * A discount reduces an invoice's total BEFORE any of it becomes a receivable
 * or a payable — `lineAmounts` folds both the line and the document percentage
 * into every line's net, so the ledger only ever sees the discounted figure.
 * Every number on the statement is therefore already net of discount, and
 * posting discount rows into the credit ledger would count the concession
 * twice.
 *
 * So this is a SEPARATE panel sourced from invoices, sitting next to the
 * statement rather than inside it, and the UI says as much. What it answers is
 * the question the statement genuinely cannot: "how much have I conceded to
 * this vendor this year, and how much have they conceded to me?" — the invoice
 * KPI cards already show a discount per document, but per-party over a period
 * is not something the app could report until now.
 *
 * ## What counts
 *
 * Both levels of discount, together: the total is `gross − subtotal`, where
 * gross is Σ(qty × price) at undiscounted list price. Line percentages and the
 * whole-document percentage both live inside that difference, which is the only
 * way to count them that cannot double-count or miss one — and it reuses the
 * derivation the printed invoice's discount row already uses
 * (`grossBeforeDocDiscount` / `docDiscountAmountOf` in the invoices service),
 * rounding each line the same way so the two can never disagree.
 *
 * DRAFT invoices are excluded — a discount nobody has committed to is not a
 * concession — and so are CANCELLED ones, which were reversed.
 *
 * ## Why credit notes are excluded
 *
 * Late discounts given after an invoice was issued (#21) ARE counted: they have
 * their own rows (`InvoiceDiscount`), so unlike a credit note there is nothing
 * to guess about.
 *
 * A credit note is a return or a correction, not a discount, and counting them
 * here would inflate the figure with returned goods. The awkward case is real
 * and deliberate: `Invoice.returnToStock` exists partly to cover a credit note
 * raised AS a post-hoc discount, and nothing in the data distinguishes that
 * from a return. Counting them all would be wrong far more often than right, so
 * they are left out and the UI states the scope rather than pretending it is
 * the whole truth.
 */

export type DiscountPosition = {
  currency: Currency;
  /** Σ(qty × unit price) at list price, before any discount. */
  gross: Prisma.Decimal;
  /** The money conceded: `gross − net`. Both discount levels are inside it. */
  discount: Prisma.Decimal;
  /** The invoices' stored `subtotal` — what was actually billed, pre-tax. */
  net: Prisma.Decimal;
  /** `gross` and `discount` in the main currency at each invoice's own rate; null when one is unknown. */
  grossMain: Prisma.Decimal | null;
  discountMain: Prisma.Decimal | null;
  /** How many invoices are behind the figure, so a big number has a size. */
  invoiceCount: number;
};

export type PartyDiscounts = {
  from: Date | null;
  to: Date;
  /** Discounts WE gave, on sales invoices. */
  given: DiscountPosition[];
  /** Discounts the party gave US, on purchase invoices. */
  received: DiscountPosition[];
};

export type PartyDiscountsParams = {
  partyId: string;
  /** Inclusive. Null means "from the beginning". */
  from?: Date | null;
  /** Inclusive; the whole of this day counts. Defaults to today. */
  to?: Date | null;
  /**
   * Restrict to these currencies. Empty/absent means all of them.
   *
   * The card sits under the statement and reads the SAME toolbar, so it has to
   * honour the same filters — a statement narrowed to USD sitting above a
   * discounts card still showing dinars is one screen contradicting itself.
   */
  currency?: Currency[];
  /**
   * One side of the ledger, in the statement's own vocabulary: a SALE invoice
   * posts a RECEIVABLE and a PURCHASE invoice posts a PAYABLE, so the toolbar's
   * direction filter maps straight onto invoice direction.
   */
  direction?: CreditDirection | null;
};

const DIRECTION_OF: Record<CreditDirection, "SALE" | "PURCHASE"> = {
  RECEIVABLE: "SALE",
  PAYABLE: "PURCHASE",
};

const ZERO = new Prisma.Decimal(0);

function endOfDay(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(23, 59, 59, 999);
  return copy;
}

/**
 * Undiscounted list value of a set of lines.
 *
 * Rounded PER LINE, matching `lineAmounts` and `grossBeforeDocDiscount`: the
 * stored `subtotal` is a sum of per-line rounded nets, so a gross computed at
 * full precision would differ from it by stray cents that would then show up as
 * a phantom discount on an invoice that had none.
 */
function grossOf(
  lines: { quantity: Prisma.Decimal; unitPrice: Prisma.Decimal }[],
): Prisma.Decimal {
  return lines.reduce((sum, line) => sum.plus(money(line.quantity.times(line.unitPrice))), ZERO);
}

/** A running total that stays unknown once one part of it is. */
const addKnown = (sum: Prisma.Decimal | null, part: Prisma.Decimal | null) =>
  sum && part ? sum.plus(part) : null;

export async function getPartyDiscounts(
  params: PartyDiscountsParams,
): Promise<PartyDiscounts> {
  // Invoice data wherever it is rendered — including on a third party's page.
  await enforce("invoices:read");

  const from = params.from ?? null;
  const to = endOfDay(params.to ?? new Date());

  // The lines have to come back: `gross` is not stored anywhere, by design (see
  // `grossBeforeDocDiscount` — nothing stores it so the header percentage and
  // the money it took off cannot drift apart). That makes this a heavier read
  // than the statement's grouped sums, which is why it is its own query the
  // page can skip rather than something folded into `getPartyStatement`.
  const invoices = await prisma.invoice.findMany({
    where: {
      customerId: params.partyId,
      type: "INVOICE",
      status: { in: ["VALIDATED", "PARTIALLY_PAID", "PAID"] },
      date: { ...(from ? { gte: from } : {}), lte: to },
      ...(params.currency?.length ? { currency: { in: params.currency } } : {}),
      ...(params.direction ? { direction: DIRECTION_OF[params.direction] } : {}),
    },
    select: {
      direction: true,
      currency: true,
      subtotal: true,
      exchangeRate: true,
      usdRate: true,
      lines: { select: { quantity: true, unitPrice: true } },
    },
  });

  // Keyed by direction+currency: currencies never merge, here as everywhere.
  const buckets = new Map<string, DiscountPosition & { direction: "SALE" | "PURCHASE" }>();
  for (const invoice of invoices) {
    const gross = grossOf(invoice.lines);
    const discount = gross.minus(invoice.subtotal);
    // An invoice with no discount contributes nothing but its gross — it still
    // belongs in the denominator, or the effective rate would read as though
    // every invoice had been discounted.
    const key = `${invoice.direction}:${invoice.currency}`;
    const bucket = buckets.get(key) ?? {
      direction: invoice.direction,
      currency: invoice.currency,
      gross: ZERO,
      discount: ZERO,
      net: ZERO,
      grossMain: ZERO,
      discountMain: ZERO,
      invoiceCount: 0,
    };
    bucket.gross = bucket.gross.plus(gross);
    bucket.discount = bucket.discount.plus(discount);
    bucket.net = bucket.net.plus(invoice.subtotal);
    bucket.grossMain = addKnown(bucket.grossMain, worthAtDocument(gross, invoice));
    bucket.discountMain = addKnown(bucket.discountMain, worthAtDocument(discount, invoice));
    bucket.invoiceCount += 1;
    buckets.set(key, bucket);
  }

  // Late discounts (#21) are concessions too, on the sale side only. Counted by
  // the day they were given, which is when the concession was made — profit
  // books them in the invoice's month instead, but this panel answers "how much
  // did I let this customer off in this period". They come off `net` as well:
  // that is what was really billed.
  if (params.direction !== "PAYABLE") {
    const late = await prisma.invoiceDiscount.findMany({
      where: {
        cancelledAt: null,
        date: { ...(from ? { gte: from } : {}), lte: to },
        invoice: {
          customerId: params.partyId,
          ...(params.currency?.length ? { currency: { in: params.currency } } : {}),
        },
      },
      select: { amount: true, invoice: { select: { currency: true, exchangeRate: true, usdRate: true } } },
    });
    for (const row of late) {
      const key = `SALE:${row.invoice.currency}`;
      const bucket = buckets.get(key) ?? {
        direction: "SALE" as const,
        currency: row.invoice.currency,
        gross: ZERO,
        discount: ZERO,
        net: ZERO,
        grossMain: ZERO,
        discountMain: ZERO,
        invoiceCount: 0,
      };
      bucket.discount = bucket.discount.plus(row.amount);
      bucket.net = bucket.net.minus(row.amount);
      bucket.discountMain = addKnown(bucket.discountMain, worthAtDocument(row.amount, row.invoice));
      buckets.set(key, bucket);
    }
  }

  // A bucket that conceded nothing is dropped: "0.00 discount across 12
  // invoices" is a row that costs a reader a second and tells them nothing the
  // panel's absence would not.
  const side = (direction: "SALE" | "PURCHASE") =>
    [...buckets.values()]
      .filter((bucket) => bucket.direction === direction && bucket.discount.greaterThan(0))
      .map(({ direction: _direction, ...position }) => position)
      .sort((a, b) => a.currency.localeCompare(b.currency));

  return { from, to, given: side("SALE"), received: side("PURCHASE") };
}

/**
 * The concession as a percentage of list price, for display next to the money.
 *
 * Returns null rather than zero when there is no gross to divide by: a party
 * with a discount and no gross is a data problem, and printing "0%" next to a
 * non-zero figure would hide it.
 */
export function effectiveRate(position: DiscountPosition): number | null {
  if (position.gross.lessThanOrEqualTo(0)) return null;
  return position.discount.dividedBy(position.gross).times(100).toNumber();
}
