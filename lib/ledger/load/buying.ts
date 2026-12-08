import { Prisma, type Invoice, type StockMovement } from "@/lib/generated/prisma/client";
import {
  adjustLandedCost,
  enterLandedCost,
  landedCostPayment,
  landedShareUsd,
  receiveGoods,
  splitPurchaseSubtotal,
  validateVendorInvoice,
} from "../rules/purchases";
import { manualStockMovement } from "../rules/stock";
import { cents } from "../rules/lines";
import { RuleError } from "../rules/types";
import type { Fill, LoadCtx, Loaded, Loader, SourceType } from "../source";
import { before, measured } from "./fill";
import { invoiceUsd } from "./selling";

// ---------------------------------------------------------------------------
// Fact loaders for the buying side and stock (books 2d, Task 4): vendor
// invoices, receipts with goods in transit, landed costs and their payments,
// and hand-made or imported stock movements.
// ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;
const ZERO = new Prisma.Decimal(0);

/**
 * A stock movement's USD unit cost. Stored wins. Otherwise (Decision 1) the
 * replay's average for the product at that movement, else the product's
 * current USD cost; each fill is reported. Null when none is known.
 */
export async function stockCostUsd(
  tx: Tx,
  m: Pick<StockMovement, "id" | "productId" | "unitCostUsd">,
  ctx: LoadCtx,
  fills: Fill[],
): Promise<Prisma.Decimal | null> {
  if (m.unitCostUsd !== null) return m.unitCostUsd;
  const avg = ctx.avgUsdBefore?.(m.id);
  if (avg) {
    fills.push({ kind: "StockMovement", id: m.id, what: `unitCostUsd ${avg.toString()} (average at the time)` });
    return avg;
  }
  const p = await tx.product.findUnique({ where: { id: m.productId }, select: { costPriceUsd: true } });
  if (p?.costPriceUsd) {
    fills.push({ kind: "StockMovement", id: m.id, what: `unitCostUsd ${p.costPriceUsd.toString()} (product cost)` });
    return p.costPriceUsd;
  }
  return null;
}

export async function loadVendorInvoice(
  inv: Invoice & { lines: { productId: string | null; lineSubtotal: Prisma.Decimal }[] },
  ctx: LoadCtx,
): Promise<Loaded> {
  const fills: Fill[] = [];
  const u = await invoiceUsd(inv, ctx, fills);
  return {
    fills,
    entry: validateVendorInvoice({
      invoiceId: inv.id, date: inv.date, vendorId: inv.customerId, currency: inv.currency,
      exchangeRate: inv.exchangeRate, usdRate: u.usdRate, total: inv.total,
      subtotalUsd: u.subtotalUsd, taxTotalUsd: u.taxTotalUsd, totalUsd: u.totalUsd, lines: inv.lines,
    }),
  };
}

async function landedLineUsd(
  l: { id: string; amount: Prisma.Decimal; amountBase: Prisma.Decimal; currency: Invoice["currency"]; exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null; amountUsd: Prisma.Decimal | null },
  ctx: LoadCtx,
  fills: Fill[],
) {
  return measured({ ...l, base: l.amountBase, usd: l.amountUsd }, ctx, fills, "LandedCostLine", l.id);
}

/**
 * Decision 9: on the receipt that brings every order line to fully received,
 * what is left in transit for the order's vendor invoice before it: the goods
 * share, plus its landed costs as they stood then, less what the order's
 * earlier receipts and late landed-cost adjustments moved.
 */
async function transitLeftUsd(
  tx: Tx,
  receipt: { id: string; orderId: string },
  ctx: LoadCtx,
  fills: Fill[],
): Promise<Prisma.Decimal | null> {
  const order = await tx.order.findUniqueOrThrow({
    where: { id: receipt.orderId },
    include: {
      lines: { select: { productId: true, quantity: true } },
      invoice: { include: { lines: { select: { productId: true, lineSubtotal: true } } } },
      receipts: { where: { status: "VALIDATED" }, include: { lines: true } },
    },
  });
  const inv = order.invoice;
  if (!inv || inv.type !== "INVOICE" || inv.status === "DRAFT" || inv.status === "CANCELLED") return null;

  const key = (r: { receivedAt: Date | null; createdAt: Date; id: string }) =>
    [r.receivedAt?.getTime() ?? 0, r.createdAt.getTime(), r.id] as const;
  const cmp = (a: ReturnType<typeof key>, b: ReturnType<typeof key>) =>
    a[0] - b[0] || a[1] - b[1] || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0);
  const receipts = [...order.receipts].sort((a, b) => cmp(key(a), key(b)));
  const at = receipts.findIndex((r) => r.id === receipt.id);
  if (at < 0) return null;

  const ordered = new Map<string, Prisma.Decimal>();
  for (const l of order.lines) if (l.productId) ordered.set(l.productId, (ordered.get(l.productId) ?? ZERO).plus(l.quantity));
  const received = new Map<string, Prisma.Decimal>();
  for (const r of receipts.slice(0, at + 1)) {
    for (const l of r.lines) received.set(l.productId, (received.get(l.productId) ?? ZERO).plus(l.quantity));
  }
  for (const [productId, qty] of ordered) if ((received.get(productId) ?? ZERO).lt(qty)) return null;
  // A later receipt would also complete the order only if this one did not.
  if (at > 0) {
    const prior = new Map<string, Prisma.Decimal>();
    for (const r of receipts.slice(0, at)) for (const l of r.lines) prior.set(l.productId, (prior.get(l.productId) ?? ZERO).plus(l.quantity));
    if ([...ordered].every(([p, q]) => (prior.get(p) ?? ZERO).gte(q))) return null;
  }

  const u = await invoiceUsd(inv, ctx, fills);
  if (u.subtotalUsd === null) return null;
  let left = splitPurchaseSubtotal(u.subtotalUsd, inv.lines).goodsUsd;
  const landed = await tx.landedCostLine.findMany({ where: { landedCost: { invoiceId: inv.id } } });
  for (const l of landed) {
    const m = await landedLineUsd(l, ctx, fills);
    if (m.usd === null) return null;
    left = left.plus(m.usd);
  }
  // Books 3d: the landed total as it stood when this receipt was written (a
  // change made after it is taken back off), less what the adjustments made
  // before it already moved out of transit. Landed-cost writes and receipts
  // take the same invoice lock, so createdAt orders them; a tie (not expected)
  // counts the adjustment as after the receipt.
  const adjustments = await tx.landedCostAdjustment.findMany({
    where: { invoiceId: inv.id },
    select: { createdAt: true, deltaUsd: true, transitUsd: true },
  });
  const self = receipts[at];
  for (const a of adjustments) {
    left = a.createdAt.getTime() >= self.createdAt.getTime() ? left.minus(a.deltaUsd) : left.minus(a.transitUsd);
  }
  for (const r of receipts.slice(0, at)) {
    for (const l of r.lines) {
      if (l.unitCostUsd === null) return null;
      left = left.minus(cents(l.quantity.times(l.unitCostUsd)));
    }
  }
  return left;
}

const loadReceipt: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const r = await tx.receipt.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { id: "asc" } } } });
  if (r.status !== "VALIDATED" || !r.receivedAt) throw new RuleError("INVALID_FACTS", `receipt ${id} is not validated`);
  return {
    fills,
    entry: receiveGoods({
      receiptId: r.id, date: r.receivedAt,
      lines: r.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitCostUsd: l.unitCostUsd })),
      transitLeftUsd: await transitLeftUsd(tx, r, ctx, fills),
    }),
  };
};

const loadLandedCost: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const lc = await tx.landedCost.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { id: "asc" } } } });
  const lines = [];
  for (const l of lc.lines) {
    const m = await landedLineUsd(l, ctx, fills);
    lines.push({ amount: l.amount, currency: l.currency, exchangeRate: l.exchangeRate, usdRate: m.usdRate, amountUsd: m.usd });
  }
  return { fills, entry: enterLandedCost({ landedCostId: lc.id, date: lc.date, lines }) };
};

/**
 * A late landed cost's adjustment (books 3d). Reads the stored split and does no
 * recomputing. The order was fully received exactly when the adjustment posted a
 * remainder; with no remainder, both cases give the same entry.
 */
const loadLandedCostAdjustment: Loader = async (tx, id) => {
  const a = await tx.landedCostAdjustment.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { id: "asc" } } } });
  return {
    fills: [],
    entry: adjustLandedCost({
      adjustmentId: a.id, date: a.date,
      lines: a.lines.map((l) => ({ productId: l.productId, stockUsd: l.stockUsd, cogsUsd: l.cogsUsd })),
      remainderUsd: a.remainderUsd, fullyReceived: !a.remainderUsd.isZero(), transitUsd: a.transitUsd,
    }),
  };
};

const loadLandedCostPayment: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const p = await tx.landedCostPayment.findUniqueOrThrow({
    where: { id },
    include: {
      landedCostLine: true,
      cashTxn: { include: { account: { select: { currency: true } } } },
      creditEntry: true,
    },
  });
  const line = p.landedCostLine;
  if (!line) throw new RuleError("INVALID_FACTS", `landed-cost payment ${id} names no line`);
  const lm = await landedLineUsd(line, ctx, fills);
  if (lm.usd === null) throw new RuleError("MISSING_USD", "LandedCostLine.amountUsd");
  const earlier = await tx.landedCostPayment.findMany({ where: { landedCostLineId: line.id, ...before(p) }, select: { lineAmount: true } });
  const paidBefore = earlier.reduce((s, r) => s.plus(r.lineAmount), ZERO);
  const bookedUsd = landedShareUsd({ lineAmount: line.amount, lineAmountUsd: lm.usd, paidBefore, paying: p.lineAmount });
  const pm = await measured({ currency: line.currency, exchangeRate: p.exchangeRate, usdRate: p.usdRate, base: p.amountBase, usd: p.amountUsd }, ctx, fills, "LandedCostPayment", id);

  let paidFrom: Parameters<typeof landedCostPayment>[0]["paidFrom"];
  let date: Date;
  if (p.cashTxn) {
    const t = p.cashTxn;
    const cm = await measured({ currency: t.account.currency, exchangeRate: t.exchangeRate, usdRate: t.usdRate }, ctx, fills, "AccountTransaction", t.id);
    paidFrom = { method: "CASH", bankAccountId: t.accountId, currency: t.account.currency, amount: t.amountDelta.abs(), exchangeRate: t.exchangeRate, usdRate: cm.usdRate };
    date = t.valueDate;
  } else if (p.creditEntry) {
    const e = p.creditEntry;
    const em = await measured({ currency: e.currency, exchangeRate: e.exchangeRate, usdRate: e.usdRate }, ctx, fills, "CreditEntry", e.id);
    paidFrom = { method: "VENDOR", vendorId: e.counterpartyId, currency: e.currency, amount: e.amountDelta.abs(), exchangeRate: e.exchangeRate, usdRate: em.usdRate };
    date = e.valueDate;
  } else {
    throw new RuleError("INVALID_FACTS", `landed-cost payment ${id} has no cash row or credit entry`);
  }
  return {
    fills,
    entry: landedCostPayment({
      paymentId: p.id, date, lineAmount: p.lineAmount, lineCurrency: line.currency,
      lineExchangeRate: line.exchangeRate, lineUsdRate: lm.usdRate, bookedUsd, amountUsd: pm.usd, paidFrom,
    }),
  };
};

const MANUAL_TYPES = ["INITIAL", "PURCHASE_IN", "ADJUSTMENT"] as const;

const loadStockMovement: Loader = async (tx, id, ctx) => {
  const fills: Fill[] = [];
  const m = await tx.stockMovement.findUniqueOrThrow({ where: { id } });
  if (m.sourceType !== null && m.sourceType !== "MANUAL") throw new RuleError("INVALID_FACTS", `${id} belongs to ${m.sourceType}`);
  const type = MANUAL_TYPES.find((t) => t === m.type);
  if (!type) throw new RuleError("INVALID_FACTS", `${id} is a ${m.type} movement`);
  return {
    fills,
    entry: manualStockMovement({
      movementId: m.id, date: m.createdAt, productId: m.productId, type, reasonCode: m.reasonCode,
      qtyDelta: m.qtyDelta, unitCostUsd: await stockCostUsd(tx, m, ctx, fills),
    }),
  };
};

export const BUYING_LOADERS: Partial<Record<SourceType, Loader>> = {
  RECEIPT: loadReceipt,
  LANDED_COST: loadLandedCost,
  LANDED_COST_ADJUSTMENT: loadLandedCostAdjustment,
  LANDED_COST_PAYMENT: loadLandedCostPayment,
  STOCK_MOVEMENT: loadStockMovement,
};
