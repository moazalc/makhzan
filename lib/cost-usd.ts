import { Prisma } from "@/lib/generated/prisma/client";

// ---------------------------------------------------------------------------
// USD moving-average cost: the pure rules and the replay.
//
// Pure on purpose — no `server-only`, no client — so the forward writes, the
// backfill and the reconcile check all run exactly the same arithmetic. The
// USD average follows the LYD rule (`receive` in the purchases service): stock
// on hand <= 0 or an unknown old cost takes the receipt's cost, otherwise the
// weighted average. Unknown is null, never zero. Rounding is 6 dp throughout.
// ---------------------------------------------------------------------------

type D = Prisma.Decimal;

const ZERO = new Prisma.Decimal(0);
const ONE = new Prisma.Decimal(1);
export const round6 = (v: D) => v.toDecimalPlaces(6);

/**
 * One received unit in USD: the PO's net unit price in the invoice currency,
 * taken to base by the invoice's rate, to USD by its usdRate, then uplifted by
 * the landed multiplier. For a USD invoice usdRate === exchangeRate, so the
 * conversion factor is exactly 1. Any unknown input gives null.
 */
export function receiptUnitUsd(
  netUnit: D,
  exchangeRate: D,
  usdRate: D | null,
  landedRateUsd: D | null,
): D | null {
  if (usdRate == null || landedRateUsd == null || usdRate.lessThanOrEqualTo(0)) return null;
  return round6(netUnit.times(exchangeRate).dividedBy(usdRate).times(landedRateUsd));
}

/**
 * The USD uplift for an invoice: (subtotalUsd + Σ landed lines) ÷ subtotalUsd,
 * each landed line at its own rate. 1 when there is nothing to spread; null if
 * any figure is unknown.
 */
export function landedRateUsd(subtotalUsd: D | null, landedLineUsd: (D | null)[]): D | null {
  if (subtotalUsd == null || landedLineUsd.some((l) => l == null)) return null;
  const landed = (landedLineUsd as D[]).reduce((s, l) => s.plus(l), ZERO);
  if (subtotalUsd.lessThanOrEqualTo(0) || landed.lessThanOrEqualTo(0)) return ONE;
  return round6(subtotalUsd.plus(landed).dividedBy(subtotalUsd));
}

/** The new average after receiving `recvQty` at `unitUsd`. */
export function nextAverageUsd(onHand: D, oldUsd: D | null, recvQty: D, unitUsd: D | null): D | null {
  if (unitUsd == null) return null;
  if (onHand.lessThanOrEqualTo(0) || oldUsd == null) return unitUsd;
  return round6(
    onHand.times(oldUsd).plus(recvQty.times(unitUsd)).dividedBy(onHand.plus(recvQty)),
  );
}

/** A typed cost (base currency) in USD at the cash rate. */
export function handCostUsd(costBase: D | null, cashRate: D | null): D | null {
  if (costBase == null || cashRate == null || cashRate.lessThanOrEqualTo(0)) return null;
  return round6(costBase.dividedBy(cashRate));
}

export type CostEvent =
  | { kind: "hand"; at: Date; id: string; costUsd: D | null }
  | { kind: "receipt"; at: Date; receiptId: string; qty: D; unitUsd: D | null; movementIds: string[] }
  | { kind: "validation"; at: Date; invoiceLineIds: string[] }
  // Books 3d: a late landed cost's stock share for this product, and the stock
  // on hand (all warehouses) the live split divided it by.
  | { kind: "landed"; at: Date; adjustmentLineId: string; stockUsd: D; productOnHand: D }
  | {
      kind: "movement";
      at: Date;
      sourceType: string | null;
      sourceId: string | null;
      qty: D;
      manualUnitUsd?: D | null;
      movementIds: string[];
      deliveryLineIds: string[];
    };

export type CostReplay = {
  costPriceUsd: D | null;
  movementUsd: Map<string, D | null>; // StockMovement.id → unitCostUsd
  receiptUsd: Map<string, D | null>; // receiptId → unitCostUsd for this product's lines
  deliveryLineUsd: Map<string, D | null>; // DeliveryLine.id → unitCostUsd
  invoiceLineUsd: Map<string, D | null>; // InvoiceLine.id → expectedUnitCostUsd
};

// Ties at one instant: a typed cost first, then receipts, then validations,
// then late landed costs, then every other movement.
const KIND_ORDER: Record<CostEvent["kind"], number> = {
  hand: 0,
  receipt: 1,
  validation: 2,
  landed: 3,
  movement: 4,
};

/**
 * A late landed cost on the average (books 3d, Decision 6): its stock share
 * spread over the stock on hand when it was written. Divided by the on-hand the
 * live split stored, not the replay's running count, so the replay makes
 * exactly the live arithmetic; the two agree whenever stock levels match the
 * movements. No average or no stock: nothing moves (the live split sent the
 * whole share to cost of goods sold then).
 */
function landedAverage(avg: D | null, e: Extract<CostEvent, { kind: "landed" }>): D | null {
  if (avg === null || e.productOnHand.lessThanOrEqualTo(0)) return avg;
  return round6(avg.plus(e.stockUsd.dividedBy(e.productOnHand)));
}

function sortEvents(events: CostEvent[]): CostEvent[] {
  return events
    .map((e, i) => ({ e, i }))
    .sort(
      (a, b) =>
        a.e.at.getTime() - b.e.at.getTime() ||
        KIND_ORDER[a.e.kind] - KIND_ORDER[b.e.kind] ||
        a.i - b.i,
    )
    .map((x) => x.e);
}

/**
 * The USD average each of ONE product's movements happened at (books 2d): the
 * running average just before it, or, where the product had no average yet,
 * the first one it reaches later. That is the figure its later sales were
 * costed at, so stock that came in with no cost is valued to match them.
 */
export function avgUsdBefore(events: CostEvent[]): Map<string, D | null> {
  const out = new Map<string, D | null>();
  const pending: string[] = [];
  let onHand: D = ZERO;
  let avg: D | null = null;
  const settle = () => {
    if (avg === null) return;
    for (const id of pending.splice(0)) out.set(id, avg);
  };
  const mark = (ids: string[]) => {
    for (const id of ids) {
      if (avg === null) pending.push(id);
      out.set(id, avg);
    }
  };
  for (const e of sortEvents(events)) {
    switch (e.kind) {
      case "hand":
        avg = e.costUsd;
        settle();
        break;
      case "receipt":
        mark(e.movementIds);
        avg = nextAverageUsd(onHand, avg, e.qty, e.unitUsd);
        onHand = onHand.plus(e.qty);
        settle();
        break;
      case "validation":
        break;
      case "landed":
        avg = landedAverage(avg, e);
        break;
      case "movement":
        mark(e.movementIds);
        onHand = onHand.plus(e.qty);
        break;
    }
  }
  return out;
}

/** Replays ONE product's events (any input order) into its USD costs. */
export function replayCostUsd(events: CostEvent[]): CostReplay {
  const sorted = sortEvents(events);

  const out: CostReplay = {
    costPriceUsd: null,
    movementUsd: new Map(),
    receiptUsd: new Map(),
    deliveryLineUsd: new Map(),
    invoiceLineUsd: new Map(),
  };
  let onHand: D = ZERO;
  let avg: D | null = null;

  for (const e of sorted) {
    switch (e.kind) {
      case "hand":
        avg = e.costUsd;
        break;
      case "receipt": {
        // The average is computed from stock BEFORE this receipt lands.
        avg = nextAverageUsd(onHand, avg, e.qty, e.unitUsd);
        out.receiptUsd.set(e.receiptId, e.unitUsd);
        for (const id of e.movementIds) out.movementUsd.set(id, e.unitUsd);
        onHand = onHand.plus(e.qty);
        break;
      }
      case "validation":
        for (const id of e.invoiceLineIds) out.invoiceLineUsd.set(id, avg);
        break;
      case "landed":
        avg = landedAverage(avg, e);
        break;
      case "movement": {
        if (e.manualUnitUsd !== undefined) {
          for (const id of e.movementIds) out.movementUsd.set(id, e.manualUnitUsd);
        } else {
          const isSale = e.sourceType === "DELIVERY" && e.qty.lessThan(0);
          for (const id of e.movementIds) out.movementUsd.set(id, isSale ? avg : null);
          if (isSale) for (const id of e.deliveryLineIds) out.deliveryLineUsd.set(id, avg);
        }
        onHand = onHand.plus(e.qty);
        break;
      }
    }
  }
  out.costPriceUsd = avg;
  return out;
}
