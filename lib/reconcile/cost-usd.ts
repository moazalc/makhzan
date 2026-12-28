import { Prisma } from "@/lib/generated/prisma/client";
import {
  handCostUsd,
  landedRateUsd,
  receiptUnitUsd,
  replayCostUsd,
  type CostEvent,
  type CostReplay,
} from "@/lib/cost-usd";
import { receivableOf } from "@/lib/purchase-cost";
import { usdRateAt, type UsdRateRow } from "@/lib/measure";
import type { CheckFailure, ReconcileDb } from "./types";

// ---------------------------------------------------------------------------
// The usd-cost check (books Phase 1b). Loads the whole stock history with raw
// SQL, turns it into lib/cost-usd.ts CostEvents per product, replays them, and
// compares the replay with every USD cost the live writes stored.
//
// The loader mirrors the live writers, input for input:
//   receipt    — receivePurchaseOrder (modules/invoices/service/purchases.ts),
//                at the rates the Receipt row froze
//   validation — validateInvoiceTx (modules/invoices/service/sales.ts)
//   delivery   — deliverInvoiceTx (same file), SALE_OUT sourced "DELIVERY"
//   manual in  — receiveStock (modules/warehouses/service.ts), sourced "MANUAL"
//   hand cost  — recordHandCosts (modules/products/cost-change.ts)
//   late landed — applyLateLanded (modules/invoices/service/landed-costs.ts)
// No rule is re-implemented here: every figure comes from lib/cost-usd.ts.
//
// Raw reads only (ReconcileDb), so a backfill can run this on its own
// uncommitted writes. Numerics leave SQL as text and become Decimals here, so
// nothing passes through a float.
// ---------------------------------------------------------------------------

type D = Prisma.Decimal;
const dec = (s: string | null): D | null => (s == null ? null : new Prisma.Decimal(s));
const decOr0 = (s: string | null): D => (s == null ? new Prisma.Decimal(0) : new Prisma.Decimal(s));

type MovementRow = {
  id: string;
  productId: string;
  type: string;
  qtyDelta: string;
  unitCost: string | null;
  unitCostUsd: string | null;
  sourceType: string | null;
  sourceId: string | null;
  transferId: string | null;
  createdAt: Date;
};
type ReceiptLineRow = {
  id: string;
  receiptId: string;
  productId: string;
  quantity: string;
  unitCostUsd: string | null;
  orderId: string;
  validated: boolean;
  receivedAt: Date | null;
  exchangeRate: string;
  usdRate: string | null;
  landedRateUsd: string | null;
};
type OrderRow = {
  id: string;
  discountPct: string;
  invoiceId: string | null;
  exchangeRate: string | null;
  usdRate: string | null;
  subtotalUsd: string | null;
};
type OrderLineRow = {
  orderId: string;
  productId: string | null;
  quantity: string;
  unitPrice: string;
  discountPct: string;
  taxRate: string;
};
type DeliveryLineRow = { id: string; deliveryId: string; productId: string; unitCostUsd: string | null };
type InvoiceLineRow = {
  id: string;
  productId: string | null;
  invoiceId: string;
  expectedUnitCostUsd: string | null;
  direction: string;
  type: string;
  status: string;
  validatedAt: Date | null;
};

type CashRateRow = { effectiveFrom: Date; createdAt: Date; rateToBase: string; correctedAt: Date | null };

export type ReceiptRates = { exchangeRate: D; usdRate: D | null; landedRateUsd: D | null };

/**
 * The rates receivePurchaseOrder costs a receipt at, read off its vendor
 * invoice: the invoice's rate and usdRate, and the USD landed multiplier over
 * every landed line of that invoice. Null when there is no invoice (a receipt
 * from before receiving required one): its USD cost is unknown.
 *
 * Since 1b the receipt freezes these itself (Receipt.exchangeRate, usdRate,
 * landedRateUsd), and those are what the check reads; this is for receipts
 * written before, and for the backfill that fills their columns.
 */
export function receiptRatesFromInvoice(
  invoice: { exchangeRate: D; usdRate: D | null; subtotalUsd: D | null } | null,
  landedLineUsd: (D | null)[],
): ReceiptRates | null {
  if (invoice == null) return null;
  return {
    exchangeRate: invoice.exchangeRate,
    usdRate: invoice.usdRate,
    landedRateUsd: landedRateUsd(invoice.subtotalUsd, landedLineUsd),
  };
}

/** A receipt next to what its vendor invoice implies, for the backfill of its frozen rates. */
export type ReceiptInvoiceRates = {
  id: string;
  ref: string;
  /** Receipt.exchangeRate: 1 on receipts from before it was backfilled. */
  receiptExchangeRate: D;
  usdRate: D | null;
  landedRateUsd: D | null;
  /** null = no vendor invoice. */
  fromInvoice: ReceiptRates | null;
  invoiceExchangeRate: D | null;
};

/** Every receipt with the rates its invoice implies (receiptRatesFromInvoice). */
export async function loadReceiptInvoiceRates(db: ReconcileDb): Promise<ReceiptInvoiceRates[]> {
  const receipts = await db.$queryRaw<
    {
      id: string;
      ref: string;
      exchangeRate: string;
      usdRate: string | null;
      landedRateUsd: string | null;
      invoiceId: string | null;
      invoiceExchangeRate: string | null;
      invoiceUsdRate: string | null;
      subtotalUsd: string | null;
    }[]
  >`
    SELECT r."id", r."ref", r."exchangeRate"::text AS "exchangeRate", r."usdRate"::text AS "usdRate",
           r."landedRateUsd"::text AS "landedRateUsd", i."id" AS "invoiceId",
           i."exchangeRate"::text AS "invoiceExchangeRate", i."usdRate"::text AS "invoiceUsdRate",
           i."subtotalUsd"::text AS "subtotalUsd"
    FROM "Receipt" r LEFT JOIN "Invoice" i ON i."orderId" = r."orderId"`;
  const landed = await db.$queryRaw<{ invoiceId: string; amountUsd: string | null }[]>`
    SELECT lc."invoiceId", l."amountUsd"::text AS "amountUsd"
    FROM "LandedCostLine" l JOIN "LandedCost" lc ON lc."id" = l."landedCostId"`;
  const landedOf = new Map<string, (D | null)[]>();
  for (const l of landed) {
    const list = landedOf.get(l.invoiceId) ?? [];
    list.push(dec(l.amountUsd));
    landedOf.set(l.invoiceId, list);
  }
  return receipts.map((r) => {
    const invoiceExchangeRate = dec(r.invoiceExchangeRate);
    return {
      id: r.id,
      ref: r.ref,
      receiptExchangeRate: new Prisma.Decimal(r.exchangeRate),
      usdRate: dec(r.usdRate),
      landedRateUsd: dec(r.landedRateUsd),
      invoiceExchangeRate,
      fromInvoice:
        r.invoiceId == null
          ? null
          : receiptRatesFromInvoice(
              { exchangeRate: invoiceExchangeRate ?? new Prisma.Decimal(0), usdRate: dec(r.invoiceUsdRate), subtotalUsd: dec(r.subtotalUsd) },
              landedOf.get(r.invoiceId) ?? [],
            ),
    };
  });
}

/** The rows one load reads; the comparison reuses them. */
type Loaded = {
  events: Map<string, CostEvent[]>;
  products: { id: string; costPriceUsd: string | null }[];
  movements: MovementRow[];
  receiptLines: ReceiptLineRow[];
  deliveryLines: DeliveryLineRow[];
  invoiceLines: InvoiceLineRow[];
};

/**
 * Validation writes expected costs on SALE invoices of type INVOICE only:
 * validateInvoiceTx gates on `direction === "SALE"`, and only ordinary invoices
 * reach it (a sale credit note validates through validateCreditNoteTx, which
 * sets validatedAt but writes no expected cost).
 */
const writesExpectedCost = (l: InvoiceLineRow) => l.direction === "SALE" && l.type === "INVOICE";

async function load(db: ReconcileDb): Promise<Loaded> {
  // One query at a time: inside an interactive transaction (the backfill) they
  // share one connection.
  const products = await db.$queryRaw<{ id: string; costPriceUsd: string | null }[]>`
    SELECT "id", "costPriceUsd"::text AS "costPriceUsd" FROM "Product"`;
  const movements = await db.$queryRaw<MovementRow[]>`
    SELECT "id", "productId", "type"::text AS "type", "qtyDelta"::text AS "qtyDelta",
           "unitCost"::text AS "unitCost", "unitCostUsd"::text AS "unitCostUsd",
           "sourceType", "sourceId", "transferId", "createdAt"
    FROM "StockMovement"`;
  const receiptLines = await db.$queryRaw<ReceiptLineRow[]>`
    SELECT l."id", l."receiptId", l."productId", l."quantity"::text AS "quantity",
           l."unitCostUsd"::text AS "unitCostUsd", r."orderId",
           (r."status" = 'VALIDATED') AS "validated", r."receivedAt",
           r."exchangeRate"::text AS "exchangeRate", r."usdRate"::text AS "usdRate",
           r."landedRateUsd"::text AS "landedRateUsd"
    FROM "ReceiptLine" l JOIN "Receipt" r ON r."id" = l."receiptId"`;
  const orders = await db.$queryRaw<OrderRow[]>`
    SELECT o."id", o."discountPct"::text AS "discountPct", i."id" AS "invoiceId",
           i."exchangeRate"::text AS "exchangeRate", i."usdRate"::text AS "usdRate",
           i."subtotalUsd"::text AS "subtotalUsd"
    FROM "Order" o LEFT JOIN "Invoice" i ON i."orderId" = o."id"
    WHERE o."id" IN (SELECT "orderId" FROM "Receipt")`;
  const orderLines = await db.$queryRaw<OrderLineRow[]>`
    SELECT "orderId", "productId", "quantity"::text AS "quantity", "unitPrice"::text AS "unitPrice",
           "discountPct"::text AS "discountPct", "taxRate"::text AS "taxRate"
    FROM "OrderLine" WHERE "orderId" IN (SELECT "orderId" FROM "Receipt")`;
  const landed = await db.$queryRaw<{ invoiceId: string; amountUsd: string | null }[]>`
    SELECT lc."invoiceId", l."amountUsd"::text AS "amountUsd"
    FROM "LandedCostLine" l JOIN "LandedCost" lc ON lc."id" = l."landedCostId"`;
  const deliveryLines = await db.$queryRaw<DeliveryLineRow[]>`
    SELECT "id", "deliveryId", "productId", "unitCostUsd"::text AS "unitCostUsd" FROM "DeliveryLine"`;
  const invoiceLines = await db.$queryRaw<InvoiceLineRow[]>`
    SELECT l."id", l."productId", l."invoiceId", l."expectedUnitCostUsd"::text AS "expectedUnitCostUsd",
           i."direction"::text AS "direction", i."type"::text AS "type", i."status"::text AS "status",
           i."validatedAt"
    FROM "InvoiceLine" l JOIN "Invoice" i ON i."id" = l."invoiceId"`;
  const hands = await db.$queryRaw<{ id: string; productId: string; costUsd: string | null; createdAt: Date }[]>`
    SELECT "id", "productId", "costUsd"::text AS "costUsd", "createdAt" FROM "ProductCostChange"`;
  // Late landed costs (books 3d): each adjustment line that moved the average.
  const lateLines = await db.$queryRaw<
    { id: string; productId: string; stockUsd: string; productOnHand: string; createdAt: Date }[]
  >`
    SELECT l."id", l."productId", l."stockUsd"::text AS "stockUsd",
           l."productOnHand"::text AS "productOnHand", a."createdAt"
    FROM "LandedCostAdjustmentLine" l JOIN "LandedCostAdjustment" a ON a."id" = l."adjustmentId"
    WHERE l."stockUsd" <> 0`;
  // Cash rates only — what rateRowOn reads — each with the moment it was
  // corrected away, if it was: a manual stock-in is judged by the rows that
  // existed, uncorrected, when it was written.
  const rates = await db.$queryRaw<CashRateRow[]>`
    SELECT r."effectiveFrom", r."createdAt", r."rateToBase"::text AS "rateToBase",
           (SELECT MIN(c."createdAt") FROM "ExchangeRate" c WHERE c."correctsId" = r."id") AS "correctedAt"
    FROM "ExchangeRate" r
    WHERE r."currency" = 'USD' AND r."type" = 'CASH'`;

  const events = new Map<string, CostEvent[]>();
  const push = (productId: string, e: CostEvent) => {
    const list = events.get(productId);
    if (list) list.push(e);
    else events.set(productId, [e]);
  };

  // Hand costs: the stored USD figure, whatever wrote the row (form, import,
  // backfill) — the conversion was made once, at the cash rate then.
  for (const h of hands) push(h.productId, { kind: "hand", at: h.createdAt, id: h.id, costUsd: dec(h.costUsd) });

  // Receipts. The unit cost follows receivePurchaseOrder: the PO's net unit
  // (receivableOf over the ordered lines and the PO's own discount; earlier
  // receipts do not change it) at the rates the receipt froze. A rate
  // correction later re-measures the invoice but never restates a receipt, so
  // the receipt's own columns are the truth; a receipt from before 1b has none
  // (usdRate null) and falls back to its invoice as it stands.
  const orderOf = new Map(orders.map((o) => [o.id, o]));
  const linesOf = new Map<string, OrderLineRow[]>();
  for (const l of orderLines) {
    const list = linesOf.get(l.orderId);
    if (list) list.push(l);
    else linesOf.set(l.orderId, [l]);
  }
  const landedOf = new Map<string, (D | null)[]>();
  for (const l of landed) {
    const list = landedOf.get(l.invoiceId);
    if (list) list.push(dec(l.amountUsd));
    else landedOf.set(l.invoiceId, [dec(l.amountUsd)]);
  }

  const netUnitOfOrder = new Map<string, Map<string, D>>();
  const netUnitOf = (orderId: string, productId: string): D | null => {
    let byProduct = netUnitOfOrder.get(orderId);
    if (!byProduct) {
      const receivable = receivableOf(
        (linesOf.get(orderId) ?? []).map((l) => ({
          productId: l.productId,
          quantity: decOr0(l.quantity),
          unitPrice: decOr0(l.unitPrice),
          discountPct: decOr0(l.discountPct),
          taxRate: decOr0(l.taxRate),
        })),
        [],
        decOr0(orderOf.get(orderId)?.discountPct ?? null),
      );
      byProduct = new Map([...receivable].map(([pid, r]) => [pid, r.unitCost]));
      netUnitOfOrder.set(orderId, byProduct);
    }
    return byProduct.get(productId) ?? null;
  };
  const ratesOf = (rl: ReceiptLineRow): ReceiptRates | null => {
    if (rl.usdRate != null) {
      return {
        exchangeRate: new Prisma.Decimal(rl.exchangeRate),
        usdRate: dec(rl.usdRate),
        landedRateUsd: dec(rl.landedRateUsd),
      };
    }
    const order = orderOf.get(rl.orderId);
    const invoice =
      order?.invoiceId == null
        ? null
        : { exchangeRate: decOr0(order.exchangeRate), usdRate: dec(order.usdRate), subtotalUsd: dec(order.subtotalUsd) };
    return receiptRatesFromInvoice(invoice, order?.invoiceId == null ? [] : (landedOf.get(order.invoiceId) ?? []));
  };
  const unitUsdOf = (rl: ReceiptLineRow): D | null => {
    const netUnit = netUnitOf(rl.orderId, rl.productId);
    const r = ratesOf(rl);
    if (netUnit == null || r == null) return null;
    return receiptUnitUsd(netUnit, r.exchangeRate, r.usdRate, r.landedRateUsd);
  };

  // A receipt's movements belong to its receipt event, never to a movement
  // event: that would count the stock twice and overwrite their cost.
  const key = (a: string, b: string) => `${a}\u0000${b}`;
  const receiptMoves = new Map<string, MovementRow[]>();
  const receiptEvents = new Map<string, Extract<CostEvent, { kind: "receipt" }> & { productId: string }>();
  for (const rl of receiptLines) {
    if (!rl.validated) continue; // a DRAFT receipt moved no stock and costed nothing
    const k = key(rl.receiptId, rl.productId);
    const existing = receiptEvents.get(k);
    if (existing) {
      existing.qty = existing.qty.plus(decOr0(rl.quantity));
      continue;
    }
    receiptEvents.set(k, {
      kind: "receipt",
      productId: rl.productId,
      at: rl.receivedAt ?? new Date(0),
      receiptId: rl.receiptId,
      qty: decOr0(rl.quantity),
      unitUsd: unitUsdOf(rl),
      movementIds: [],
    });
  }
  for (const m of movements) {
    if (m.sourceType !== "RECEIPT" || m.sourceId == null) continue;
    const k = key(m.sourceId, m.productId);
    if (!receiptEvents.has(k)) continue;
    const list = receiptMoves.get(k);
    if (list) list.push(m);
    else receiptMoves.set(k, [m]);
  }
  const claimed = new Set<string>();
  for (const [k, e] of receiptEvents) {
    const moves = receiptMoves.get(k) ?? [];
    // Timed at its first movement: that is when the stock landed.
    if (moves.length > 0) e.at = new Date(Math.min(...moves.map((m) => m.createdAt.getTime())));
    for (const m of moves) {
      e.movementIds.push(m.id);
      claimed.add(m.id);
    }
    const { productId, ...event } = e;
    push(productId, event);
  }

  // Every other movement, grouped by (sourceType, sourceId ?? transferId ?? id,
  // productId): one document's lines for one product move as one. Nothing is
  // filtered out — the live average reads stock on hand across every movement.
  const deliveryLinesOf = new Map<string, string[]>();
  for (const dl of deliveryLines) {
    const k = key(dl.deliveryId, dl.productId);
    const list = deliveryLinesOf.get(k);
    if (list) list.push(dl.id);
    else deliveryLinesOf.set(k, [dl.id]);
  }
  const cashRates = rates.map((r) => ({
    effectiveFrom: r.effectiveFrom,
    createdAt: r.createdAt,
    rateToBase: new Prisma.Decimal(r.rateToBase),
    correctedAt: r.correctedAt,
  }));
  /** The cash rows as they stood at `moment`: written by then, not yet corrected. */
  const cashRatesAsOf = (moment: Date): UsdRateRow[] =>
    cashRates.filter(
      (r) =>
        r.createdAt.getTime() <= moment.getTime() &&
        (r.correctedAt == null || r.correctedAt.getTime() > moment.getTime()),
    );
  const groups = new Map<string, { productId: string; event: Extract<CostEvent, { kind: "movement" }> }>();
  for (const m of movements) {
    if (claimed.has(m.id)) continue;
    const k = [m.sourceType ?? "", m.sourceId ?? m.transferId ?? m.id, m.productId].join("\u0000");
    let g = groups.get(k);
    if (!g) {
      g = {
        productId: m.productId,
        event: {
          kind: "movement",
          at: m.createdAt,
          sourceType: m.sourceType,
          sourceId: m.sourceId,
          qty: new Prisma.Decimal(0),
          movementIds: [],
          deliveryLineIds:
            m.sourceType === "DELIVERY" && m.sourceId != null
              ? (deliveryLinesOf.get(key(m.sourceId, m.productId)) ?? [])
              : [],
        },
      };
      groups.set(k, g);
    }
    const e = g.event;
    if (m.createdAt.getTime() < e.at.getTime()) e.at = m.createdAt;
    e.qty = e.qty.plus(decOr0(m.qtyDelta));
    e.movementIds.push(m.id);
    // A manual stock-in with a typed cost: receiveStock measures it at the
    // cash rate at `new Date()` — the movement's own createdAt — not at a
    // document date's rateMoment, among the rows that existed then (a later
    // correction or back-dated row was not there to read). Its group is the
    // movement alone (no source id), so the value is per movement.
    // The cost is typed in the main currency, so the stored figure is right when
    // it agrees with its dinar twin at that rate; one that does not (or an older
    // entry, typed in dinars) is judged from the dinars. An imported opening has
    // no source type, and carries a main-currency cost only since they are typed.
    const typedIn =
      (m.sourceType === "MANUAL" && (m.type === "PURCHASE_IN" || m.type === "INITIAL")) ||
      (m.sourceType == null && m.type === "INITIAL" && m.unitCostUsd != null);
    if (typedIn && (m.unitCost != null || m.unitCostUsd != null)) {
      const rate = usdRateAt(cashRatesAsOf(m.createdAt), m.createdAt);
      const base = m.unitCost != null ? new Prisma.Decimal(m.unitCost) : null;
      const usd = m.unitCostUsd != null ? new Prisma.Decimal(m.unitCostUsd) : null;
      const agrees = usd != null && (rate ? base != null && usd.times(rate).toDecimalPlaces(2).equals(base) : base == null);
      e.manualUnitUsd = agrees ? usd : handCostUsd(base, rate);
    }
  }
  for (const { productId, event } of groups.values()) push(productId, event);

  // Validations: one event per (invoice, product), at the invoice's validatedAt.
  // A validated invoice with no validatedAt has no moment to replay at, so its
  // lines join no event and are left out of the comparison (see costUsdFailures).
  const validations = new Map<string, { productId: string; event: Extract<CostEvent, { kind: "validation" }> }>();
  for (const l of invoiceLines) {
    if (!writesExpectedCost(l) || l.productId == null || l.validatedAt == null) continue;
    const k = key(l.invoiceId, l.productId);
    const v = validations.get(k);
    if (v) v.event.invoiceLineIds.push(l.id);
    else validations.set(k, { productId: l.productId, event: { kind: "validation", at: l.validatedAt, invoiceLineIds: [l.id] } });
  }
  for (const { productId, event } of validations.values()) push(productId, event);

  // A late landed cost raises (or lowers) the average by its stock share, the
  // way applyLateLanded (modules/invoices/service/landed-costs.ts) did.
  for (const l of lateLines) {
    push(l.productId, {
      kind: "landed",
      at: l.createdAt,
      adjustmentLineId: l.id,
      stockUsd: new Prisma.Decimal(l.stockUsd),
      productOnHand: new Prisma.Decimal(l.productOnHand),
    });
  }

  return { events, products, movements, receiptLines, deliveryLines, invoiceLines };
}

/** Every product's CostEvents, keyed by productId — the replay's input. */
export async function loadCostEvents(db: ReconcileDb): Promise<Map<string, CostEvent[]>> {
  return (await load(db)).events;
}

const show = (v: D | null) => (v == null ? "null" : v.toFixed(6));

/** One USD cost column on one row: what is stored, and what the replay says it should be. */
export type CostExpectation = {
  table: string;
  id: string;
  column: string;
  stored: D | null;
  /** Null = the replay cannot know it (never zero). */
  expected: D | null;
};

/**
 * The replay's expected value for every USD cost column on every row — the one
 * place the replay's answers are read out, for the check (which compares them
 * with what is stored) and the backfill (which fills the nulls from them).
 */
export async function expectedCostUsd(db: ReconcileDb): Promise<CostExpectation[]> {
  const loaded = await load(db);
  const replays = new Map<string, CostReplay>();
  for (const [productId, events] of loaded.events) replays.set(productId, replayCostUsd(events));
  const replayOf = (productId: string | null) => (productId == null ? undefined : replays.get(productId));

  const out: CostExpectation[] = [];
  const add = (table: string, id: string, column: string, storedText: string | null, expected: D | null | undefined) =>
    out.push({ table, id, column, stored: dec(storedText), expected: expected ?? null });

  for (const p of loaded.products) add("Product", p.id, "costPriceUsd", p.costPriceUsd, replayOf(p.id)?.costPriceUsd);
  for (const l of loaded.receiptLines) {
    add("ReceiptLine", l.id, "unitCostUsd", l.unitCostUsd, l.validated ? replayOf(l.productId)?.receiptUsd.get(l.receiptId) : null);
  }
  for (const m of loaded.movements) {
    // A return recorded by a credit note carries the cost of the document it
    // reverses (returnUnitCostUsd, modules/invoices/service/returns.ts), not the
    // running average, so the replay has nothing to compare it with. Skipped
    // rather than guessed; it still counts toward on-hand above.
    if (m.sourceType === "CREDIT_NOTE" && (m.type === "SALE_RETURN_IN" || m.type === "PURCHASE_RETURN_OUT")) continue;
    // A manual correction records the product's cost at the time (adjustStock),
    // which the replay does not recompute. Skipped for the same reason.
    if (m.sourceType === "MANUAL" && m.type === "ADJUSTMENT") continue;
    add("StockMovement", m.id, "unitCostUsd", m.unitCostUsd, replayOf(m.productId)?.movementUsd.get(m.id));
  }
  for (const l of loaded.deliveryLines) {
    add("DeliveryLine", l.id, "unitCostUsd", l.unitCostUsd, replayOf(l.productId)?.deliveryLineUsd.get(l.id));
  }
  for (const l of loaded.invoiceLines) {
    // Validated (not a draft) but with no validatedAt: no moment to replay at,
    // so nothing to compare against — skipped rather than guessed.
    if (writesExpectedCost(l) && l.status !== "DRAFT" && l.validatedAt == null) continue;
    add("InvoiceLine", l.id, "expectedUnitCostUsd", l.expectedUnitCostUsd, replayOf(l.productId)?.invoiceLineUsd.get(l.id));
  }
  return out;
}

/**
 * Every stored USD cost the replay does not reproduce: a stored value that
 * differs (including one where the replay says unknown), or a stored null
 * where the replay knows the value.
 */
export async function costUsdFailures(db: ReconcileDb): Promise<CheckFailure[]> {
  const failures: CheckFailure[] = [];
  for (const { table, id, column, stored, expected } of await expectedCostUsd(db)) {
    const same = stored == null ? expected == null : expected != null && stored.equals(expected);
    if (!same) failures.push({ table, id, column, stored: show(stored), expected: show(expected) });
  }
  return failures.sort(
    (a, b) => a.table!.localeCompare(b.table!) || a.column!.localeCompare(b.column!) || a.id!.localeCompare(b.id!),
  );
}
