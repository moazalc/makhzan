import { Prisma } from "@/lib/generated/prisma/client";

// ---------------------------------------------------------------------------
// The arithmetic that turns a cost into a price, and back.
//
// Pure and DB-free on purpose: every screen that shows a margin — the product
// form, the shipment tab, the reprice list — has to agree with the service that
// writes it, and the only way to guarantee that is one implementation both call.
//
// Two rules the rest of the module is built on:
//
//   1. Margin is a percentage OVER COST, never "of the price". At cost 100 and
//      price 130 the margin here is 30%, not the 23.08% a margin-on-revenue
//      convention would give. Cost-plus is what a parts business actually
//      prices with ("I want thirty on this"), and it is the only reading under
//      which price = cost x (1 + pct/100) inverts cleanly.
//
//   2. Cost is ALWAYS USD (Product.costPriceMain, the moving-average cost kept
//      by receipts), and so are the list prices this module produces — a
//      margin is only ever measured USD against USD. `isRepriceable` is the
//      guard, and every caller goes through it rather than re-deciding.
// ---------------------------------------------------------------------------

const dec = (v: string | number) => new Prisma.Decimal(v);

/** Money precision — the same two places every stored amount uses. */
const money = (v: Prisma.Decimal) => v.toDecimalPlaces(2);

/**
 * Shelf prices land on whole units. 149.4783 is an arithmetic result, not a
 * price anyone writes on a label, and a moving weighted-average cost produces
 * a fresh set of decimals on every receipt. Rounding here keeps a 30% policy
 * from turning into a different odd number each container.
 *
 * HALF_UP rather than banker's rounding: this is a price a human will read and
 * defend, not a figure being summed thousands of times, so the intuitive
 * direction matters more than the statistical bias.
 */
export const PRICE_ROUNDING_DP = 0;

/** The main currency is priced to the cent: 1.20 at 30% is 1.56, not 2. */
export const MAIN_PRICE_ROUNDING_DP = 2;

export function roundPrice(value: Prisma.Decimal, inMain: boolean): Prisma.Decimal {
  const dp = inMain ? MAIN_PRICE_ROUNDING_DP : PRICE_ROUNDING_DP;
  return value.toDecimalPlaces(dp, Prisma.Decimal.ROUND_HALF_UP);
}

/** Percentages are stored to three places (DECIMAL(6,3)), like taxRate. */
const pct = (v: Prisma.Decimal) => v.toDecimalPlaces(3);

/**
 * A margin can only be applied when there is a cost to apply it to. The list
 * currency of the product does not matter: applying a price moves the product to
 * the main currency (see the apply command).
 */
export function isRepriceable(input: { costPriceMain: Prisma.Decimal | null }): boolean {
  return input.costPriceMain != null && input.costPriceMain.greaterThan(0);
}

/** price = cost x (1 + pct/100), rounded to a whole unit. */
export function priceFromMargin(
  cost: Prisma.Decimal,
  marginPct: Prisma.Decimal,
  /** The price is in the main currency, as the cost always is. */
  inMain: boolean,
): Prisma.Decimal {
  return roundPrice(cost.times(dec(100).plus(marginPct)).dividedBy(100), inMain);
}

/**
 * The inverse: what margin does this price imply?
 *
 * This is what makes the price box and the margin box two views of one thing —
 * type either and the other follows — so that a hand-typed price can never
 * leave a product claiming a policy it isn't following. Returns null when there
 * is no cost to measure against; a margin over nothing is not zero, it is
 * unknown.
 *
 * Deliberately NOT rounded through `roundPrice` first: the margin should
 * describe the price that was actually typed, not the price it would have been
 * rounded to.
 */
export function marginFromPrice(
  cost: Prisma.Decimal | null,
  price: Prisma.Decimal | null,
): Prisma.Decimal | null {
  if (cost == null || price == null || cost.lessThanOrEqualTo(0)) return null;
  return pct(price.minus(cost).dividedBy(cost).times(100));
}

export type MarginPolicy = {
  bulkMarginPct: Prisma.Decimal;
  retailMarginPct: Prisma.Decimal;
};

/**
 * The policy in force for a product: its own margins, each falling back
 * independently to the app default. Independently, because a product may well
 * have a considered bulk margin and no retail one; making the pair all-or-
 * nothing would silently discard the half that was set.
 */
export function effectivePolicy(
  product: { bulkMarginPct: Prisma.Decimal | null; retailMarginPct: Prisma.Decimal | null },
  defaults: MarginPolicy,
): MarginPolicy {
  return {
    bulkMarginPct: product.bulkMarginPct ?? defaults.bulkMarginPct,
    retailMarginPct: product.retailMarginPct ?? defaults.retailMarginPct,
  };
}

export type SuggestedPrices = { sellPrice: Prisma.Decimal; retailPrice: Prisma.Decimal };

/** Both tiers at once, from one cost and one policy. */
export function suggestPrices(
  cost: Prisma.Decimal,
  policy: MarginPolicy,
  /** The price is in the main currency, as the cost always is. */
  inMain: boolean,
): SuggestedPrices {
  return {
    sellPrice: priceFromMargin(cost, policy.bulkMarginPct, inMain),
    retailPrice: priceFromMargin(cost, policy.retailMarginPct, inMain),
  };
}

/**
 * Reconcile a submitted price/margin pair into the margin to STORE.
 *
 * The product form shows both boxes and keeps them in step as you type, so a
 * submission can arrive in one of two states, and they mean different things:
 *
 *   - The pair AGREES (the margin produces this price) → he set a policy, or
 *     accepted the one that was there. Keep the margin exactly as typed: 30 is
 *     30, and re-deriving it from the rounded price would store 30.435 and show
 *     him a number he never entered.
 *   - The pair DISAGREES → he typed a price over the top of the calculation.
 *     The price is the instruction; the margin is restated to match it, so the
 *     product can never claim a policy it is not following.
 *
 * That second case is the whole answer to "what happens when he types a price
 * by hand": nothing is flagged, nothing is skipped later, and "what are we
 * making on this part?" keeps a true answer.
 *
 * Null cost → nothing to measure against, so the submitted margin stands.
 */
export function reconcileMargin(
  cost: Prisma.Decimal | null,
  price: Prisma.Decimal | null,
  submittedMargin: Prisma.Decimal | null,
  /** The price is in the main currency, as the cost always is. */
  inMain: boolean,
): Prisma.Decimal | null {
  if (cost == null || cost.lessThanOrEqualTo(0) || price == null) {
    return submittedMargin;
  }
  if (submittedMargin != null && priceFromMargin(cost, submittedMargin, inMain).equals(roundPrice(price, inMain))) {
    return submittedMargin;
  }
  return marginFromPrice(cost, price);
}

/**
 * Has this product's price fallen out of step with its own policy?
 *
 * The safety net for "he forgot to press apply": a cost moved on a receipt, the
 * prices did not follow, and without this nothing would ever say so. Compares
 * against `money()` of the stored price so a 130 and a 130.00 don't read as a
 * disagreement.
 */
export function priceDrift(
  current: { sellPrice: Prisma.Decimal | null; retailPrice: Prisma.Decimal | null },
  suggested: SuggestedPrices,
): boolean {
  const differs = (a: Prisma.Decimal | null, b: Prisma.Decimal) =>
    a == null || !money(a).equals(money(b));
  return differs(current.sellPrice, suggested.sellPrice) ||
    differs(current.retailPrice, suggested.retailPrice);
}
