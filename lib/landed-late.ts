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
  netUnitMain: D;
  /** the product's current USD average, null when unknown */
  costPriceMain: D | null;
};

export type LateSplitLine = {
  productId: string;
  receivedQty: D;
  /** H */
  onHandQty: D;
  /** S */
  productOnHand: D;
  shareMain: D;
  stockMain: D;
  cogsMain: D;
  avgBeforeMain: D | null;
  avgAfterMain: D | null;
};

export type LateSplit = {
  lines: LateSplitLine[];
  remainderMain: D;
  transitMain: D;
  fullyReceived: boolean;
};

/**
 * Splits `deltaMain` of landed cost over the received products in proportion to
 * R × n. When the order is fully received the whole delta leaves transit and
 * the remainder (free-text lines' share, rounding) is returned; otherwise only
 * the product shares leave and the remainder stays in transit.
 */
export function splitLateLanded(a: {
  deltaMain: D;
  subtotalMain: D;
  products: LateProduct[];
  fullyReceived: boolean;
}): LateSplit {
  const lines: LateSplitLine[] = a.products.map((p) => {
    const share = a.subtotalMain.isZero()
      ? ZERO
      : cents(p.received.times(p.netUnitMain).times(a.deltaMain).div(a.subtotalMain));
    const S = p.stock;
    const onHandStock = S.lt(0) ? ZERO : S;
    const H = p.received.lt(onHandStock) ? p.received : onHandStock;

    let stockMain = ZERO;
    let avgAfterMain = p.costPriceMain;
    if (H.gt(0) && p.costPriceMain !== null && p.received.gt(0)) {
      stockMain = cents(share.times(H).div(p.received));
      if (stockMain.isNegative()) {
        const cap = S.times(p.costPriceMain).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
        if (stockMain.abs().gt(cap)) stockMain = cap.negated();
      }
      avgAfterMain = round6(p.costPriceMain.plus(stockMain.div(S)));
      if (avgAfterMain.isNegative()) avgAfterMain = ZERO;
    }
    return {
      productId: p.productId,
      receivedQty: p.received,
      onHandQty: H,
      productOnHand: S,
      shareMain: share,
      stockMain,
      cogsMain: share.minus(stockMain),
      avgBeforeMain: p.costPriceMain,
      avgAfterMain,
    };
  });

  const shares = lines.reduce((s, l) => s.plus(l.shareMain), ZERO);
  if (a.fullyReceived) {
    return { lines, remainderMain: a.deltaMain.minus(shares), transitMain: a.deltaMain, fullyReceived: true };
  }
  return { lines, remainderMain: ZERO, transitMain: shares, fullyReceived: false };
}
