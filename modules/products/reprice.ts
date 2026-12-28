import "server-only";
import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { DEFAULT_MAIN_CURRENCY } from "@/lib/currencies";
import { command } from "@/lib/command";
import { enforce } from "@/lib/rbac/enforce";
import { getSettings } from "@/modules/settings/service";
import { receivableOf } from "@/modules/invoices/service";
import { decimalToString } from "@/lib/format";
import {
  effectivePolicy,
  isRepriceable,
  marginFromPrice,
  priceDrift,
  suggestPrices,
  type MarginPolicy,
} from "./pricing";

// ---------------------------------------------------------------------------
// Repricing — turning a changed cost into changed prices, deliberately.
//
// The shape this module exists to enforce: a receipt changes COST and nothing
// else. Prices move only when a human applies them. That separation is the
// whole reason the shipment tab is a review screen rather than a side effect of
// receiving goods — a fat-fingered exchange rate should reach a person before
// it reaches a customer quote.
//
// One row-building function serves every entry point (a shipment, a filtered
// selection, the drift count) because they differ only in WHICH products they
// ask about. The shipment tab is the general screen with its filter pre-set;
// making them two implementations is how the two quietly stop agreeing.
// ---------------------------------------------------------------------------

/** Why a product cannot be repriced — surfaced instead of silently skipped. */
export type SkipReason = "NO_COST" | "LOCKED";

export type RepriceRow = {
  productId: string;
  ref: string;
  label: string;
  labelEn: string | null;
  alternativeNumber: string | null;
  oemNumber: string | null;
  /** The brand, for the column that lets a reader scan by make. */
  manufacturer: string | null;
  manufacturerEn: string | null;
  currency: string;
  /** Moving weighted-average cost in USD. Null when never purchased. */
  costPriceMain: string | null;
/** How many units of this product the shipment actually delivered. */
  receivedQuantity: string | null;
  /**
   * What the vendor charged per unit — THE SAME FIGURE THE ITEMS TAB SHOWS,
   * in the ORDER's currency (see `purchaseCurrency`), taken from
   * `receivableOf` rather than recomputed.
   *
   * It was briefly shown converted into base, which is where the confusion came
   * from: a $23 part read as "207" on a screen full of dinars, correct and
   * unrecognisable at the same time. A number that already exists on another tab
   * has exactly one right value here, and it is that one.
   */
  purchaseUnitPrice: string | null;
  /** The currency `purchaseUnitPrice` is in — the order's, not the books'. */
  purchaseCurrency: string | null;
  /**
   * What one unit of this shipment ended up costing, ALL IN, in USD: the
   * vendor's price plus its share of freight and customs. This is
   * `receiptLine.unitCostMain` as stored — the figure that went into the
   * weighted average. Null when the receipt predates USD costs.
   *
   * Shown beside `purchaseUnitPrice`, the pair reads as the sentence the buyer
   * thinks in: "I paid $23 a unit, and by the time it was on the shelf it had
   * cost me $25.40."
   *
   * It differs from `costPriceMain` whenever the product has been bought
   * before: this is what THIS container cost, that is the blend to date.
   */
  purchaseUnitCostMain: string | null;
  /** Live prices, in the product's own currency (USD once repriced). */
  sellPrice: string | null;
  retailPrice: string | null;
  /** The policy in force — the product's own, else the app default. */
  bulkMarginPct: string;
  retailMarginPct: string;
  /** True when the figure above came from the app default, not the product. */
  usingDefaultBulk: boolean;
  usingDefaultRetail: boolean;
  /** What the policy says the prices should be. Null when not repriceable. */
  suggestedSellPrice: string | null;
  suggestedRetailPrice: string | null;
  /** Prices disagree with the policy — the row wants attention. */
  drifted: boolean;
  skip: SkipReason | null;
};

const productSelect = {
  id: true,
  ref: true,
  label: true,
  labelEn: true,
  alternativeNumber: true,
  oemNumber: true,
  manufacturer: { select: { name: true, nameEn: true } },
  currency: true,
  costPriceMain: true,
  sellPrice: true,
  retailPrice: true,
  bulkMarginPct: true,
  retailMarginPct: true,
  priceLocked: true,
} satisfies Prisma.ProductSelect;

type ProductRow = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

/** What one shipment contributed for one product. */
type ShipmentCost = {
  quantity: Prisma.Decimal;
  /** The vendor's net unit price, in the ORDER's currency. */
  purchaseUnitPrice: Prisma.Decimal;
  purchaseCurrency: string;
  /** All-in cost of a unit on this shipment, USD. Null = unknown (old receipt). */
  purchaseUnitCostMain: Prisma.Decimal | null;
};

type Defaults = MarginPolicy & { /** What the cost is in, and every price once applied. */ main: Currency };

function toRow(
  p: ProductRow,
  defaults: Defaults,
  shipment: ShipmentCost | null,
): RepriceRow {
  // The policy a row OPENS with, in order of what it actually tells you:
  //
  //   1. The product's own margin — someone decided this.
  //   2. Failing that, the margin its CURRENT price already implies — nobody
  //      wrote it down, but it is what the business is really making today.
  //   3. Failing that (no price yet), the app default.
  //
  // Step 2 is what stops the screen opening on nonsense. Without it, a
  // catalogue priced by hand for years opens claiming a 0% margin and proposing
  // to reprice every part down to cost — and pressing Apply while changing
  // nothing would have rewritten the whole price list. Reviewing without
  // editing must be a no-op, and this is what makes it one.
  //
  // Only a USD-listed product has a price comparable with the USD cost. An
  // LYD-listed one has a dinar price: dividing it by a dollar cost would imply
  // a margin of several hundred percent, so it falls through to the default.
  const inMain = p.currency === defaults.main;
  const implied: MarginPolicy = {
    bulkMarginPct: (inMain ? marginFromPrice(p.costPriceMain, p.sellPrice) : null) ?? defaults.bulkMarginPct,
    retailMarginPct:
      (inMain ? marginFromPrice(p.costPriceMain, p.retailPrice) : null) ?? defaults.retailMarginPct,
  };
  const policy = effectivePolicy(p, implied);
  // Locked is checked BEFORE repriceability so a market-priced part reads as a
  // deliberate exception rather than as a data problem.
  const skip: SkipReason | null = p.priceLocked
    ? "LOCKED"
    : !isRepriceable(p)
      ? "NO_COST"
      : null;

  const suggested = skip == null ? suggestPrices(p.costPriceMain!, policy, true) : null;

  return {
    productId: p.id,
    ref: p.ref,
    label: p.label,
    labelEn: p.labelEn,
    alternativeNumber: p.alternativeNumber,
    oemNumber: p.oemNumber,
    manufacturer: p.manufacturer?.name ?? null,
    manufacturerEn: p.manufacturer?.nameEn ?? null,
    currency: p.currency,
    costPriceMain: p.costPriceMain ? decimalToString(p.costPriceMain) : null,
    receivedQuantity: shipment ? decimalToString(shipment.quantity) : null,
    purchaseUnitPrice: shipment ? decimalToString(shipment.purchaseUnitPrice) : null,
    purchaseCurrency: shipment?.purchaseCurrency ?? null,
    purchaseUnitCostMain: shipment?.purchaseUnitCostMain
      ? decimalToString(shipment.purchaseUnitCostMain)
      : null,
    sellPrice: p.sellPrice ? decimalToString(p.sellPrice) : null,
    retailPrice: p.retailPrice ? decimalToString(p.retailPrice) : null,
    bulkMarginPct: decimalToString(policy.bulkMarginPct),
    retailMarginPct: decimalToString(policy.retailMarginPct),
    usingDefaultBulk: p.bulkMarginPct == null,
    usingDefaultRetail: p.retailMarginPct == null,
    suggestedSellPrice: suggested ? decimalToString(suggested.sellPrice) : null,
    suggestedRetailPrice: suggested ? decimalToString(suggested.retailPrice) : null,
    // An LYD-listed product always wants repricing: its prices are in the
    // wrong currency whatever their numbers say.
    drifted: suggested ? !inMain || priceDrift(p, suggested) : false,
    skip,
  };
}

async function loadDefaults(): Promise<Defaults> {
  const settings = await getSettings();
  return {
    main: settings.mainCurrency,
    bulkMarginPct: new Prisma.Decimal(settings.defaultBulkMarginPct),
    retailMarginPct: new Prisma.Decimal(settings.defaultRetailMarginPct),
  };
}

/**
 * The products a purchase invoice actually brought in, with their pricing.
 *
 * Driven off RECEIPTS, not off the order's lines: goods that were ordered but
 * not yet received have changed no cost, so pricing them here would be pricing
 * a guess. A partially-received PO shows only what has landed.
 */
export async function getShipmentPricing(invoiceId: string): Promise<RepriceRow[]> {
  await enforce("products:read");

  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    select: { orderId: true, direction: true },
  });
  if (!invoice?.orderId || invoice.direction !== "PURCHASE") return [];

  // The ORDER is the source for what the vendor charged. `receivableOf` is the
  // same function the receipt flow costs goods with, so the price shown here is
  // by construction the price on the Items tab — not a second computation that
  // agrees with it today and drifts from it later.
  const order = await prisma.order.findUnique({
    where: { id: invoice.orderId },
    select: {
      currency: true,
      discountPct: true,
      lines: {
        select: {
          productId: true,
          quantity: true,
          unitPrice: true,
          discountPct: true,
          taxRate: true,
        },
      },
      receipts: {
        where: { status: "VALIDATED" },
        select: { lines: { select: { productId: true, quantity: true, unitCostMain: true } } },
      },
    },
  });
  if (!order) return [];

  const receivable = receivableOf(order.lines, order.receipts, order.discountPct);

  // The all-in unit cost in USD, taken straight from `receiptLine.unitCostMain`
  // (stored already uplifted, and the figure that went into the weighted
  // average). Weighted by quantity across receipts, because a second
  // instalment can land at a different rate. Lines with no USD cost (receipts
  // from before it was recorded) are left out of the cost average but still
  // count toward the quantity received.
  const zero = new Prisma.Decimal(0);
  const qty = new Map<string, Prisma.Decimal>();
  const costedQty = new Map<string, Prisma.Decimal>();
  const costedValue = new Map<string, Prisma.Decimal>();
  for (const receipt of order.receipts) {
    for (const l of receipt.lines) {
      qty.set(l.productId, (qty.get(l.productId) ?? zero).plus(l.quantity));
      if (l.unitCostMain == null) continue;
      costedQty.set(l.productId, (costedQty.get(l.productId) ?? zero).plus(l.quantity));
      costedValue.set(
        l.productId,
        (costedValue.get(l.productId) ?? zero).plus(l.unitCostMain.times(l.quantity)),
      );
    }
  }

  const shipmentCosts = new Map<string, ShipmentCost>();
  for (const [productId, q] of qty) {
    if (q.greaterThan(0)) {
      const cq = costedQty.get(productId);
      shipmentCosts.set(productId, {
        quantity: q,
        purchaseUnitPrice: receivable.get(productId)?.unitCost ?? zero,
        purchaseCurrency: order.currency,
        purchaseUnitCostMain:
          cq && cq.greaterThan(0)
            ? costedValue.get(productId)!.dividedBy(cq).toDecimalPlaces(2)
            : null,
      });
    }
  }

  const ids = [...shipmentCosts.keys()];
  if (ids.length === 0) return [];
  const [defaults, products] = await Promise.all([
    loadDefaults(),
    prisma.product.findMany({
      where: { id: { in: ids } },
      select: productSelect,
      orderBy: { ref: "asc" },
    }),
  ]);
  return products.map((p) => toRow(p, defaults, shipmentCosts.get(p.id) ?? null));
}

export type RepriceScope = {
  q?: string;
  categoryId?: string;
  manufacturerId?: string;
  /** Only rows whose prices disagree with their own policy. */
  driftedOnly?: boolean;
};

/**
 * The most products one repricing screen will load.
 *
 * The screen cannot paginate — every row carries a margin the user may have
 * typed, and Apply has to submit rows they never scrolled to, so a page of
 * rows would silently drop the rest. That makes the query unbounded by design,
 * which is fine at catalogue scale and not fine forever. So it is bounded here
 * instead, and the page SAYS it was bounded rather than quietly serving a
 * prefix of the catalogue as if it were all of it.
 */
export const MAX_REPRICE_CANDIDATES = 1000;

export type RepriceCandidates = {
  rows: RepriceRow[];
  /** The cap was hit — the filter reaches more products than are shown. */
  truncated: boolean;
  /** The cap in force, so the page can name it in the warning. */
  limit: number;
};

/**
 * The general screen: any selection of products, however filtered.
 *
 * This is the answer to "what about the parts that were not in this container?"
 * — the shipment tab can only ever reach what just landed, and a catalogue
 * repriced only when a part happens to be reordered is a catalogue with prices
 * from five different years in it.
 *
 * Drift is computed per row rather than in SQL because it is Decimal arithmetic
 * against a per-product policy; the catalogue is thousands of rows, not
 * millions, so the honest filter costs less than the query that would avoid it.
 *
 * Capped at MAX_REPRICE_CANDIDATES. Note the cap applies to products SCANNED,
 * not to rows returned: `driftedOnly` narrows after the Decimal comparison, so
 * a truncated scan can return far fewer rows than the cap. That is why
 * `truncated` is reported off the scan rather than off `rows.length` — the
 * warning has to fire even when the visible list looks short.
 */
export async function getRepriceCandidates(
  scope: RepriceScope = {},
): Promise<RepriceCandidates> {
  await enforce("products:read");
  const defaults = await loadDefaults();

  const where: Prisma.ProductWhereInput = { status: "ACTIVE" };
  if (scope.categoryId) where.categories = { some: { categoryId: scope.categoryId } };
  if (scope.manufacturerId) where.manufacturerId = scope.manufacturerId;
  const term = scope.q?.trim();
  if (term) {
    where.OR = [
      { label: { contains: term, mode: "insensitive" } },
      { labelEn: { contains: term, mode: "insensitive" } },
      { ref: { contains: term, mode: "insensitive" } },
      { alternativeNumber: { contains: term, mode: "insensitive" } },
      { oemNumber: { contains: term, mode: "insensitive" } },
    ];
  }

  // One over the cap, so hitting it is distinguishable from landing exactly on
  // it — the difference between "there is more" and "that was all of it".
  const scanned = await prisma.product.findMany({
    where,
    select: productSelect,
    orderBy: { ref: "asc" },
    take: MAX_REPRICE_CANDIDATES + 1,
  });
  const truncated = scanned.length > MAX_REPRICE_CANDIDATES;
  const products = truncated ? scanned.slice(0, MAX_REPRICE_CANDIDATES) : scanned;

  const rows = products.map((p) => toRow(p, defaults, null));
  return {
    rows: scope.driftedOnly ? rows.filter((r) => r.drifted && r.skip == null) : rows,
    truncated,
    limit: MAX_REPRICE_CANDIDATES,
  };
}

/**
 * How many products are priced against a policy they no longer follow.
 *
 * The safety net for the one weakness of "prices change when he presses apply":
 * forgetting to press it. Counted through the same `toRow` the list uses, so
 * the badge can never disagree with the screen it links to.
 */
export async function countPriceDrift(): Promise<number> {
  await enforce("products:read");
  const defaults = await loadDefaults();
  const products = await prisma.product.findMany({
    where: { status: "ACTIVE", priceLocked: false },
    select: productSelect,
  });
  return products.reduce((n, p) => {
    const row = toRow(p, defaults, null);
    return row.skip == null && row.drifted ? n + 1 : n;
  }, 0);
}

// --- Applying ---------------------------------------------------------------

export type RepriceItem = {
  productId: string;
  /** Percentages as the form submits them. Blank/absent keeps what is in force. */
  bulkMarginPct?: string;
  retailMarginPct?: string;
};

export type RepriceResult = {
  /** Products whose prices actually changed. */
  updated: number;
  /** Named, so the caller can say WHY nothing happened to them. */
  skipped: { productId: string; reason: SkipReason }[];
};

function parsePct(raw: string | undefined): Prisma.Decimal | null {
  if (raw == null) return null;
  const t = raw.trim();
  if (t === "") return null;
  if (!Number.isFinite(Number(t))) return null;
  return new Prisma.Decimal(t).toDecimalPlaces(3);
}

const repriceProductsCmd = command({
  permission: "products:update",
  audit: { action: "product.reprice", entityType: "Product" },
  async handler(ctx, input: { items: RepriceItem[] }): Promise<RepriceResult> {
    const ids = input.items.map((i) => i.productId);
    const [settingsRow, products] = await Promise.all([
      ctx.tx.appSettings.findUnique({ where: { id: "app" } }),
      ctx.tx.product.findMany({ where: { id: { in: ids } }, select: productSelect }),
    ]);
    const defaults: Defaults = {
      main: settingsRow?.mainCurrency ?? DEFAULT_MAIN_CURRENCY,
      bulkMarginPct: settingsRow?.defaultBulkMarginPct ?? new Prisma.Decimal(0),
      retailMarginPct: settingsRow?.defaultRetailMarginPct ?? new Prisma.Decimal(0),
    };
    const byId = new Map(products.map((p) => [p.id, p]));

    const skipped: RepriceResult["skipped"] = [];
    const changes: Record<string, unknown>[] = [];
    let updated = 0;

    for (const item of input.items) {
      const p = byId.get(item.productId);
      if (!p) continue;

      // Locked products are skipped even when the caller sends margins for
      // them: the lock is the user's own earlier instruction, and a bulk action
      // sweeping over it is exactly what it exists to prevent.
      if (p.priceLocked) {
        skipped.push({ productId: p.id, reason: "LOCKED" });
        continue;
      }
      if (!isRepriceable(p)) {
        skipped.push({ productId: p.id, reason: "NO_COST" });
        continue;
      }

      // A submitted percentage becomes the product's OWN policy — that is the
      // point of the screen: he sets a rule once instead of retyping numbers
      // every container. Leaving a box untouched keeps whatever was in force,
      // which for a product with no margin of its own writes the app default
      // onto it — making the implicit explicit at the moment it was reviewed.
      const inForce = effectivePolicy(p, defaults);
      const bulkMarginPct = parsePct(item.bulkMarginPct) ?? inForce.bulkMarginPct;
      const retailMarginPct = parsePct(item.retailMarginPct) ?? inForce.retailMarginPct;
      const suggested = suggestPrices(p.costPriceMain!, { bulkMarginPct, retailMarginPct }, true);

      // A no-op is not an update. Nothing is written and nothing is counted, so
      // "N products repriced" means N prices or rules actually moved — it used
      // to count every row the screen submitted, changed or not.
      const sameRule = (stored: Prisma.Decimal | null, next: Prisma.Decimal) =>
        stored != null && stored.equals(next);
      // An LYD-listed product always changes: applying moves it to USD.
      if (
        p.currency === defaults.main &&
        !priceDrift(p, suggested) &&
        sameRule(p.bulkMarginPct, bulkMarginPct) &&
        sameRule(p.retailMarginPct, retailMarginPct)
      ) {
        continue;
      }

      await ctx.tx.product.update({
        where: { id: p.id },
        data: {
          bulkMarginPct,
          retailMarginPct,
          sellPrice: suggested.sellPrice,
          retailPrice: suggested.retailPrice,
          // Prices are in USD from here on (Decision 10): the cost they were
          // derived from is dollars, so the list currency follows it.
          currency: defaults.main,
        },
      });
      updated += 1;
      changes.push({
        ref: p.ref,
        currency: { from: p.currency, to: defaults.main },
        bulkMarginPct: bulkMarginPct.toString(),
        retailMarginPct: retailMarginPct.toString(),
        sellPrice: { from: p.sellPrice?.toString() ?? null, to: suggested.sellPrice.toString() },
        retailPrice: {
          from: p.retailPrice?.toString() ?? null,
          to: suggested.retailPrice.toString(),
        },
      });
    }

    // One audit row for the whole action (see lib/audit-actions.ts): applying a
    // shipment's prices is a single decision covering many parts, and a row per
    // product would bury that it was one press of one button. The before/after
    // prices ride in meta so "who changed this price, and to what" stays
    // answerable.
    ctx.audit({ meta: { updated, skipped: skipped.length, changes } });
    return { updated, skipped };
  },
});

export function repriceProducts(items: RepriceItem[]) {
  return repriceProductsCmd({ items });
}
