// ---------------------------------------------------------------------------
// What an order stands to make, while it is being written.
//
// A preview, in the DOCUMENT's currency: each line's net revenue (after its own
// and the document's discount, before tax — tax is not ours) less quantity x
// the product's moving-average cost. The books recognise the real figure when
// the invoice is issued, at the cost of that day.
//
// The same rule as the sales & margin report (R3): a line whose product has no
// cost yet is left out of BOTH sides rather than counted as pure profit, and is
// reported so the reader knows the figure is partial.
// ---------------------------------------------------------------------------

/**
 * A main-currency cost restated in a document's currency, unrounded. `perMain`
 * is the document's rate, "1 main = N" (1 for a main-currency document). Null
 * when the cost or the rate is missing.
 */
export function mainCostIn(costMain: string, perMain: number | null): number | null {
  const cost = Number(costMain);
  if (!costMain || !Number.isFinite(cost)) return null;
  return perMain !== null && perMain > 0 ? cost * perMain : null;
}

export type ProfitLine = { quantity: string; unitPrice: string; discountPct: string };

export type OrderProfit = {
  /** Net revenue of the lines that have a cost. */
  revenue: number;
  cost: number;
  profit: number;
  /** Profit over the costed revenue, in percent; null when there is none. */
  marginPct: number | null;
  /** Lines left out because their product has no cost yet. */
  uncosted: number;
};

export function orderProfit(
  lines: ProfitLine[],
  docDiscountPct: number,
  /** The unit cost in the document's currency; null when unknown. */
  unitCostOf: (line: number) => number | null,
): OrderProfit {
  let revenue = 0;
  let cost = 0;
  let uncosted = 0;
  lines.forEach((l, i) => {
    const qty = Number(l.quantity) || 0;
    const unitCost = unitCostOf(i);
    if (unitCost === null || !(unitCost > 0)) {
      uncosted += 1;
      return;
    }
    revenue += qty * (Number(l.unitPrice) || 0) * (1 - (Number(l.discountPct) || 0) / 100) * (1 - docDiscountPct / 100);
    cost += qty * unitCost;
  });
  const profit = revenue - cost;
  return { revenue, cost, profit, marginPct: revenue > 0 ? (profit / revenue) * 100 : null, uncosted };
}
