/**
 * The allocation math shared by the two warehouse pickers: delivering a sales
 * invoice (goods OUT) and receiving a purchase order (goods IN).
 *
 * The two forms looked similar enough to be written twice and then drift — the
 * receipt side grew a bulk "everything into one warehouse" control and a compact
 * table, the delivery side didn't, so a 40-line sales invoice meant picking the
 * same warehouse 40 times. They share a component now, and this module is the
 * part of that component worth reasoning about on its own.
 *
 * The direction is not cosmetic. Goods coming IN are unconstrained: a warehouse
 * always has room, and a receipt may be PARTIAL, with the rest left outstanding
 * for a later instalment. Goods going OUT are capped twice over — by what is on
 * the shelf, and by `deliverInvoice`, which throws DELIVERY_MISMATCH unless the
 * picks sum to the invoiced quantity EXACTLY. So "send everything from one
 * warehouse" is always satisfiable inbound and routinely comes up short
 * outbound, and the outbound short case is the one the UI has to make obvious.
 *
 * Quantities are strings throughout, as they arrive from the form and as the
 * server action expects them. The arithmetic here is float arithmetic on parsed
 * numbers, which is fine because nothing here is authoritative: it drives
 * enabled/disabled states and prefilled values. `deliverInvoice` and
 * `receivePurchaseOrder` redo every check in Prisma.Decimal against the
 * database, inside the transaction that actually moves the stock.
 */

export type AllocationMode = "in" | "out";

export type AllocProduct = {
  productId: string;
  label: string;
  /** Outstanding qty for a receipt; required qty for a delivery. */
  target: string;
};

export type AllocRow = { warehouseId: string; quantity: string };

/** stock[productId][warehouseId] — available (out) or on-hand (in). */
export type StockMap = Record<string, Record<string, string>>;

export type AllocRows = Record<string, AllocRow[]>;

export type ProductStatus = "empty" | "short" | "complete" | "over";

/** Parse a form quantity. Blank and junk both read as zero, never as NaN. */
const qty = (s: string) => {
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Back to a form string. Quantities here are always either copied straight from
 * a target the server sent us or the result of a min/subtraction of two such
 * numbers, so plain `String` is enough — there is no formatting decision to make
 * and adding one would only risk rounding a decimal quantity on its way through.
 */
const str = (n: number) => String(n);

export function stockAt(stock: StockMap, productId: string, warehouseId: string): number {
  return qty(stock[productId]?.[warehouseId] ?? "0");
}

export function allocatedFor(rows: AllocRow[] | undefined): number {
  return (rows ?? []).reduce((sum, r) => sum + qty(r.quantity), 0);
}

/** What is still owed on a product. Never negative — see `productStatus` for over. */
export function remainderFor(target: string, rows: AllocRow[] | undefined): number {
  return Math.max(0, qty(target) - allocatedFor(rows));
}

/**
 * The opening state: one row per product, prefilled with the whole target and no
 * warehouse. Both directions prefill, because in both the overwhelmingly common
 * case is "all of it" — a full shipment, a full delivery — which leaves the user
 * with exactly one decision per product instead of two. Stock does not bind
 * here: no warehouse has been named yet, so there is nothing to cap against.
 */
export function initialRows({
  products,
  warehouseId = "",
}: {
  products: AllocProduct[];
  /** Named up front only when there is just the one to choose. */
  warehouseId?: string;
  mode?: AllocationMode;
}): AllocRows {
  return Object.fromEntries(
    products.map((p) => [p.productId, [{ warehouseId, quantity: p.target }]]),
  );
}

/**
 * "Send everything to/from one warehouse" — the normal shape of a shipment, and
 * the only thing that makes a 300-line document bearable.
 *
 * It rewrites every product back to a SINGLE row, so it doubles as an undo for a
 * half-finished manual split. Inbound, each row takes the full target. Outbound,
 * each row takes only what that warehouse can actually ship; a product it cannot
 * cover at all is left completely unassigned rather than given a warehouse row
 * worth zero, because a filled-in row that ships nothing reads as done and is
 * the one thing the user will not look at twice.
 */
export function fillFromWarehouse({
  products,
  stock,
  mode,
  warehouseId,
}: {
  products: AllocProduct[];
  stock: StockMap;
  mode: AllocationMode;
  warehouseId: string;
}): AllocRows {
  return Object.fromEntries(
    products.map((p) => {
      if (mode === "in") {
        return [p.productId, [{ warehouseId, quantity: p.target }]];
      }
      const take = Math.min(qty(p.target), stockAt(stock, p.productId, warehouseId));
      return [
        p.productId,
        take > 0
          ? [{ warehouseId, quantity: str(take) }]
          : [{ warehouseId: "", quantity: "" }],
      ];
    }),
  );
}

/**
 * Append a row seeded with exactly what is left over, so covering a shortfall
 * from a second warehouse is one click and one dropdown rather than a
 * subtraction the user has to do in their head.
 */
export function addRemainderRow(target: string, rows: AllocRow[]): AllocRow[] {
  const left = remainderFor(target, rows);
  return [...rows, { warehouseId: "", quantity: left > 0 ? str(left) : "" }];
}

export function productStatus(target: string, rows: AllocRow[] | undefined): ProductStatus {
  const allocated = allocatedFor(rows);
  const want = qty(target);
  if (allocated > want) return "over";
  if (allocated === want && want > 0) return "complete";
  if (allocated > 0) return "short";
  return "empty";
}

/**
 * A row is well-formed when it is either entirely blank (that's how a product is
 * skipped this time round) or carries a positive quantity against a named
 * warehouse. A negative quantity is neither, and would otherwise be able to
 * cancel out an over-allocation elsewhere and make a bad form look balanced.
 */
function rowValid(row: AllocRow): boolean {
  const n = qty(row.quantity);
  if (n < 0) return false;
  if (n > 0) return !!row.warehouseId;
  return true;
}

/**
 * Whether the form may be submitted. The direction changes the rule completely:
 *
 * - `out` — every product must be matched EXACTLY, because `deliverInvoice`
 *   rejects anything else outright. A part-picked delivery is not a smaller
 *   delivery, it is a failed one.
 * - `in` — any product may take anything from nothing up to its outstanding qty,
 *   so the only floor is that the receipt records something.
 *
 * Passing `stock` in `out` mode also blocks a pick larger than the shelf holds.
 * That check is the server's (`applyMovement` throws INSUFFICIENT_STOCK and
 * rolls the whole transaction back), but meeting it as a disabled button beats
 * meeting it as a failed submit after twenty rows of work.
 */
export function canSubmit({
  products,
  rows,
  mode,
  stock,
}: {
  products: AllocProduct[];
  rows: AllocRows;
  mode: AllocationMode;
  stock?: StockMap;
}): boolean {
  const all = Object.values(rows).flat();
  if (!all.every(rowValid)) return false;

  if (mode === "out") {
    if (!products.every((p) => productStatus(p.target, rows[p.productId]) === "complete")) {
      return false;
    }
    if (stock) {
      for (const [productId, list] of Object.entries(rows)) {
        for (const r of list) {
          if (r.warehouseId && qty(r.quantity) > stockAt(stock, productId, r.warehouseId)) {
            return false;
          }
        }
      }
    }
    return true;
  }

  if (products.some((p) => productStatus(p.target, rows[p.productId]) === "over")) return false;
  return products.some((p) => allocatedFor(rows[p.productId]) > 0);
}

/**
 * The rows the server should see. Blank and zero rows are dropped, which is what
 * makes "leave a product alone" work on a receipt — the product simply does not
 * appear in the payload.
 */
export function toPayloadLines(
  rows: AllocRows,
): { productId: string; warehouseId: string; quantity: string }[] {
  return Object.entries(rows).flatMap(([productId, list]) =>
    list
      .filter((r) => r.warehouseId && qty(r.quantity) > 0)
      .map((r) => ({ productId, warehouseId: r.warehouseId, quantity: r.quantity })),
  );
}
