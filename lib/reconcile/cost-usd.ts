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
//   receipt    — receivePurchaseOrder (modules/invoices/service/purchases.ts)
//   validation — validateInvoiceTx (modules/invoices/service/sales.ts)
//   delivery   — deliverInvoiceTx (same file), SALE_OUT sourced "DELIVERY"
//   manual in  — receiveStock (modules/warehouses/service.ts), sourced "MANUAL"
//   hand cost  — recordHandCosts (modules/products/cost-change.ts)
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
           (r."status" = 'VALIDATED') AS "validated", r."receivedAt"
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
  // Cash rates only, corrected rows skipped — what rateRowOn reads.
  const rates = await db.$queryRaw<{ effectiveFrom: Date; createdAt: Date; rateToBase: string }[]>`
    SELECT r."effectiveFrom", r."createdAt", r."rateToBase"::text AS "rateToBase"
    FROM "ExchangeRate" r
    WHERE r."currency" = 'USD' AND r."type" = 'CASH'
      AND NOT EXISTS (SELECT 1 FROM "ExchangeRate" c WHERE c."correctsId" = r."id")`;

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
  // (receivableOf, ordered lines and the PO's own discount; earlier receipts do
  // not change it), the vendor invoice's rate and usdRate, and the USD landed
  // multiplier over every landed line of that invoice (landed costs lock at the
  // first receipt, so today's set is the one every receipt saw).
  const orderOf = new Map(orders.map((o) => [o.id, o]));
  const linesOf = new Map<string, OrderLineRow[]>();
  for (const l of orderLines) linesOf.set(l.orderId, [...(linesOf.get(l.orderId) ?? []), l]);
  const landedOf = new Map<string, (D | null)[]>();
  for (const l of landed) landedOf.set(l.invoiceId, [...(landedOf.get(l.invoiceId) ?? []), dec(l.amountUsd)]);

  const unitUsdOfOrder = new Map<string, Map<string, D | null>>();
  const unitUsdOf = (orderId: string, productId: string): D | null => {
    let byProduct = unitUsdOfOrder.get(orderId);
    if (!byProduct) {
      byProduct = new Map();
      const order = orderOf.get(orderId);
      const receivable = receivableOf(
        (linesOf.get(orderId) ?? []).map((l) => ({
          productId: l.productId,
          quantity: decOr0(l.quantity),
          unitPrice: decOr0(l.unitPrice),
          discountPct: decOr0(l.discountPct),
          taxRate: decOr0(l.taxRate),
        })),
        [],
        decOr0(order?.discountPct ?? null),
      );
      // No vendor invoice (a receipt from before receiving required one): no
      // usdRate, so the USD cost is unknown — the same null the live code
      // would have written.
      const landedUsd =
        order?.invoiceId == null ? null : landedRateUsd(dec(order.subtotalUsd), landedOf.get(order.invoiceId) ?? []);
      for (const [pid, r] of receivable) {
        byProduct.set(
          pid,
          order?.invoiceId == null
            ? null
            : receiptUnitUsd(r.unitCost, decOr0(order.exchangeRate), dec(order.usdRate), landedUsd),
        );
      }
      unitUsdOfOrder.set(orderId, byProduct);
    }
    return byProduct.get(productId) ?? null;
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
      unitUsd: unitUsdOf(rl.orderId, rl.productId),
      movementIds: [],
    });
  }
  for (const m of movements) {
    if (m.sourceType !== "RECEIPT" || m.sourceId == null) continue;
    const k = key(m.sourceId, m.productId);
    if (!receiptEvents.has(k)) continue;
    receiptMoves.set(k, [...(receiptMoves.get(k) ?? []), m]);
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
    deliveryLinesOf.set(k, [...(deliveryLinesOf.get(k) ?? []), dl.id]);
  }
  const cashRates: UsdRateRow[] = rates.map((r) => ({
    effectiveFrom: r.effectiveFrom,
    createdAt: r.createdAt,
    rateToBase: new Prisma.Decimal(r.rateToBase),
  }));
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
    // document date's rateMoment. Its group is the movement alone (no source
    // id), so the value is per movement.
    if (m.sourceType === "MANUAL" && m.unitCost != null && (m.type === "PURCHASE_IN" || m.type === "INITIAL")) {
      e.manualUnitUsd = handCostUsd(new Prisma.Decimal(m.unitCost), usdRateAt(cashRates, m.createdAt));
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

  return { events, products, movements, receiptLines, deliveryLines, invoiceLines };
}

/** Every product's CostEvents, keyed by productId — the replay's input. */
export async function loadCostEvents(db: ReconcileDb): Promise<Map<string, CostEvent[]>> {
  return (await load(db)).events;
}

const show = (v: D | null) => (v == null ? "null" : v.toFixed(6));

/**
 * Every stored USD cost the replay does not reproduce: a stored value that
 * differs (including one where the replay says unknown), or a stored null
 * where the replay knows the value.
 */
export async function costUsdFailures(db: ReconcileDb): Promise<CheckFailure[]> {
  const loaded = await load(db);
  const replays = new Map<string, CostReplay>();
  for (const [productId, events] of loaded.events) replays.set(productId, replayCostUsd(events));
  const replayOf = (productId: string | null) => (productId == null ? undefined : replays.get(productId));

  const failures: CheckFailure[] = [];
  const compare = (table: string, id: string, column: string, storedText: string | null, expected: D | null | undefined) => {
    const stored = dec(storedText);
    const want = expected ?? null;
    const same = stored == null ? want == null : want != null && stored.equals(want);
    if (!same) failures.push({ table, id, column, stored: show(stored), expected: show(want) });
  };

  for (const p of loaded.products) compare("Product", p.id, "costPriceUsd", p.costPriceUsd, replayOf(p.id)?.costPriceUsd);
  for (const l of loaded.receiptLines) {
    compare("ReceiptLine", l.id, "unitCostUsd", l.unitCostUsd, l.validated ? replayOf(l.productId)?.receiptUsd.get(l.receiptId) : null);
  }
  for (const m of loaded.movements) {
    compare("StockMovement", m.id, "unitCostUsd", m.unitCostUsd, replayOf(m.productId)?.movementUsd.get(m.id));
  }
  for (const l of loaded.deliveryLines) {
    compare("DeliveryLine", l.id, "unitCostUsd", l.unitCostUsd, replayOf(l.productId)?.deliveryLineUsd.get(l.id));
  }
  for (const l of loaded.invoiceLines) {
    // Validated (not a draft) but with no validatedAt: no moment to replay at,
    // so nothing to compare against — skipped rather than guessed.
    if (writesExpectedCost(l) && l.status !== "DRAFT" && l.validatedAt == null) continue;
    compare("InvoiceLine", l.id, "expectedUnitCostUsd", l.expectedUnitCostUsd, replayOf(l.productId)?.invoiceLineUsd.get(l.id));
  }

  return failures.sort(
    (a, b) => a.table!.localeCompare(b.table!) || a.column!.localeCompare(b.column!) || a.id!.localeCompare(b.id!),
  );
}
