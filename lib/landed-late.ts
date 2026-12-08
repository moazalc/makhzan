import { Prisma } from "@/lib/generated/prisma/client";
import { round6 } from "@/lib/cost-usd";
import { cents } from "@/lib/ledger/rules/lines";

// ---------------------------------------------------------------------------
// Late landed costs (books 3d): how a change to a landed cost, made after goods
// were received, is split between stock on hand and cost of goods sold.
//
// Pure on purpose, like lib/cost-usd.ts. Oldest sold first: of the R units
// received so far, H = min(R, max(S, 0)) are still on hand, the rest are sold.
// ---------------------------------------------------------------------------

type D = Prisma.Decimal;

const ZERO = new Prisma.Decimal(0);

export type LateProduct = {
  productId: string;
  /** R: quantity received so far, all validated receipts on the order */
  received: D;
  /** S: the product's stock today, all warehouses */
  stock: D;
  /** n: the PO line's net unit price in USD */
  netUnitUsd: D;
  /** the product's current USD average, null when unknown */
  costPriceUsd: D | null;
};

export type LateSplitLine = {
  productId: string;
  receivedQty: D;
  /** H */
  onHandQty: D;
  /** S */
  productOnHand: D;
  shareUsd: D;
  stockUsd: D;
  cogsUsd: D;
  avgBeforeUsd: D | null;
  avgAfterUsd: D | null;
};

export type LateSplit = {
  lines: LateSplitLine[];
  remainderUsd: D;
  transitUsd: D;
  fullyReceived: boolean;
};

/**
 * Splits `deltaUsd` of landed cost over the received products in proportion to
 * R × n. When the order is fully received the whole delta leaves transit and
 * the remainder (free-text lines' share, rounding) is returned; otherwise only
 * the product shares leave and the remainder stays in transit.
 */
export function splitLateLanded(a: {
  deltaUsd: D;
  subtotalUsd: D;
  products: LateProduct[];
  fullyReceived: boolean;
}): LateSplit {
  const lines: LateSplitLine[] = a.products.map((p) => {
    const share = a.subtotalUsd.isZero()
      ? ZERO
      : cents(p.received.times(p.netUnitUsd).times(a.deltaUsd).div(a.subtotalUsd));
    const S = p.stock;
    const onHandStock = S.lt(0) ? ZERO : S;
    const H = p.received.lt(onHandStock) ? p.received : onHandStock;

    let stockUsd = ZERO;
    let avgAfterUsd = p.costPriceUsd;
    if (H.gt(0) && p.costPriceUsd !== null && p.received.gt(0)) {
      stockUsd = cents(share.times(H).div(p.received));
      if (stockUsd.isNegative()) {
        const cap = S.times(p.costPriceUsd).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
        if (stockUsd.abs().gt(cap)) stockUsd = cap.negated();
      }
      avgAfterUsd = round6(p.costPriceUsd.plus(stockUsd.div(S)));
      if (avgAfterUsd.isNegative()) avgAfterUsd = ZERO;
    }
    return {
      productId: p.productId,
      receivedQty: p.received,
      onHandQty: H,
      productOnHand: S,
      shareUsd: share,
      stockUsd,
      cogsUsd: share.minus(stockUsd),
      avgBeforeUsd: p.costPriceUsd,
      avgAfterUsd,
    };
  });

  const shares = lines.reduce((s, l) => s.plus(l.shareUsd), ZERO);
  if (a.fullyReceived) {
    return { lines, remainderUsd: a.deltaUsd.minus(shares), transitUsd: a.deltaUsd, fullyReceived: true };
  }
  return { lines, remainderUsd: ZERO, transitUsd: shares, fullyReceived: false };
}
