// ---------------------------------------------------------------------------
// What pressing Apply on the pricing screen would actually change.
//
// Pure and client-safe: the table uses it to count and mark the changes before
// anything is sent, and to decide WHAT is sent. It used to submit every row the
// filter loaded — up to a thousand, including rows on other pages and rows the
// search box had hidden — so fixing three parts on page one also repriced every
// out-of-step part on the pages nobody looked at. Now a row is submitted only
// when this says it changes, and the footer shows the count before the press.
// ---------------------------------------------------------------------------

export type TierDraft = { margin: string; price: string };

export type TierChange = {
  /** The live price, or null when the part has none yet. */
  from: number | null;
  /** The price Apply would set, or null when the box is empty or not a number. */
  to: number | null;
  changed: boolean;
};

export type RowChange = {
  bulk: TierChange;
  retail: TierChange;
  /** Either tier's price moves, or a margin was edited. */
  changed: boolean;
  /** Net direction, for the "N up · N down" summary. */
  direction: "up" | "down" | "mixed" | "none";
  /**
   * Applying moves the product into USD from another currency. Its old and new
   * prices are in different currencies, so neither is "up" or "down" from the
   * other: the direction is "none" and the screen draws no arrow.
   */
  crossCurrency: boolean;
};

const num = (v: string | null | undefined): number | null => {
  if (v == null) return null;
  const t = v.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

/** Two prices are the same price at two decimals — 130 and "130.00" agree. */
const samePrice = (a: number, b: number) => Math.round(a * 100) === Math.round(b * 100);

function tier(current: string | null, draft: TierDraft, seedMargin: string): TierChange {
  const from = num(current);
  const to = num(draft.price);
  const priceMoves = to !== null && (from === null || !samePrice(from, to));
  // A margin retyped to the value the price already produces still changes the
  // RULE stored on the product, which is what the next container is priced by.
  const marginEdited = num(draft.margin) !== null && num(draft.margin) !== num(seedMargin);
  return { from, to, changed: priceMoves || (to !== null && marginEdited) };
}

export function rowChange(
  row: {
    sellPrice: string | null;
    retailPrice: string | null;
    bulkMarginPct: string;
    retailMarginPct: string;
    skip: string | null;
    /** Applying moves the product to the main currency, so that alone is a change. */
    currency?: string;
  },
  draft: { bulkMargin: string; retailMargin: string; bulkPrice: string; retailPrice: string },
  mainCurrency: string,
): RowChange {
  const none: TierChange = { from: num(row.sellPrice), to: null, changed: false };
  if (row.skip != null) {
    return {
      bulk: none,
      retail: { ...none, from: num(row.retailPrice) },
      changed: false,
      direction: "none",
      crossCurrency: false,
    };
  }
  const crossCurrency = row.currency != null && row.currency !== mainCurrency;
  const bulk = tier(row.sellPrice, { margin: draft.bulkMargin, price: draft.bulkPrice }, row.bulkMarginPct);
  const retail = tier(
    row.retailPrice,
    { margin: draft.retailMargin, price: draft.retailPrice },
    row.retailMarginPct,
  );
  const sign = (c: TierChange) =>
    c.from === null || c.to === null || samePrice(c.from, c.to) ? 0 : Math.sign(c.to - c.from);
  const signs = [sign(bulk), sign(retail)].filter((s) => s !== 0);
  const direction =
    crossCurrency || signs.length === 0
      ? "none"
      : signs.every((s) => s > 0)
        ? "up"
        : signs.every((s) => s < 0)
          ? "down"
          : "mixed";
  const toMain = crossCurrency && (bulk.to !== null || retail.to !== null);
  return { bulk, retail, changed: bulk.changed || retail.changed || toMain, direction, crossCurrency };
}
