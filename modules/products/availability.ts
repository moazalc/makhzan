import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { decimalToString } from "@/lib/format";

// What "available" means, in one place.
//
// It is not a stored column: on-hand is the sum of the per-warehouse stock
// levels, and reserved is what CONFIRMED sale orders are already holding (there
// is no reservation table — see modules/invoices/service.ts). Both the order
// builders' catalogue and the products list answer the same question with the
// same tooltip, so the arithmetic and the per-warehouse breakdown live here
// rather than being spelled out once per screen.

const ZERO = new Prisma.Decimal(0);

/** One CONFIRMED sale order holding stock of a product. */
export type ProductReservation = {
  orderId: string;
  orderRef: string;
  customerName: string;
  quantity: string;
};

export type ProductAvailability = {
  onHand: string;
  reserved: string;
  available: string; // on-hand − reserved
  /**
   * Per-warehouse breakdown, zero rows dropped, sorted by name. Carries the ID
   * as well as the name because the counter screen sells off ONE named shelf
   * and has to answer "is there enough HERE" — a question the company-wide
   * `available` cannot answer.
   */
  warehouses: { id: string; name: string; quantity: string }[];
  reservations: ProductReservation[];
};

/** An empty position — a product with no stock levels and nothing reserved. */
export const NO_AVAILABILITY: ProductAvailability = {
  onHand: "0",
  reserved: "0",
  available: "0",
  warehouses: [],
  reservations: [],
};

/**
 * Availability for a known set of products, keyed by product id.
 *
 * Called AFTER a page of rows is known, exactly as the list does for photos: a
 * join could not aggregate the reservations per order anyway, and widening the
 * list query would make every read pay for the two aggregates.
 *
 * No `enforce` of its own — it is a helper for callers that have already
 * checked their own permission, never a route into product data by itself.
 */
export async function getAvailabilityFor(
  productIds: string[],
): Promise<Map<string, ProductAvailability>> {
  const out = new Map<string, ProductAvailability>();
  if (!productIds.length) return out;

  const [levels, reservationLines] = await Promise.all([
    prisma.stockLevel.findMany({
      where: { productId: { in: productIds } },
      select: {
        productId: true,
        quantity: true,
        warehouseId: true,
        warehouse: { select: { name: true } },
      },
    }),
    // Reservations for just these products: CONFIRMED SALE order lines,
    // aggregated per (product, order) so a tooltip lists each holding order once.
    prisma.orderLine.findMany({
      where: {
        productId: { in: productIds },
        order: { status: "CONFIRMED", direction: "SALE" },
      },
      select: {
        productId: true,
        quantity: true,
        order: {
          select: { id: true, ref: true, customer: { select: { name: true } } },
        },
      },
    }),
  ]);

  // product → warehouse rows
  const stockByProduct = new Map<
    string,
    { id: string; name: string; quantity: Prisma.Decimal }[]
  >();
  for (const level of levels) {
    const list = stockByProduct.get(level.productId) ?? [];
    list.push({
      id: level.warehouseId,
      name: level.warehouse.name,
      quantity: level.quantity,
    });
    stockByProduct.set(level.productId, list);
  }

  // product → (order → aggregated reservation)
  const resByProduct = new Map<
    string,
    Map<string, { orderRef: string; customerName: string; quantity: Prisma.Decimal }>
  >();
  for (const line of reservationLines) {
    if (!line.productId) continue;
    const byOrder = resByProduct.get(line.productId) ?? new Map();
    const prev = byOrder.get(line.order.id);
    byOrder.set(line.order.id, {
      orderRef: line.order.ref,
      customerName: line.order.customer?.name ?? "—",
      quantity: (prev?.quantity ?? ZERO).plus(line.quantity),
    });
    resByProduct.set(line.productId, byOrder);
  }

  for (const id of productIds) {
    const stock = stockByProduct.get(id) ?? [];
    const onHand = stock.reduce((sum, l) => sum.plus(l.quantity), ZERO);
    const byOrder = resByProduct.get(id);
    const reservations: ProductReservation[] = byOrder
      ? [...byOrder.entries()].map(([orderId, r]) => ({
          orderId,
          orderRef: r.orderRef,
          customerName: r.customerName,
          quantity: decimalToString(r.quantity),
        }))
      : [];
    const reserved = byOrder
      ? [...byOrder.values()].reduce((sum, r) => sum.plus(r.quantity), ZERO)
      : ZERO;

    out.set(id, {
      onHand: decimalToString(onHand),
      reserved: decimalToString(reserved),
      available: decimalToString(onHand.minus(reserved)),
      warehouses: stock
        .filter((l) => !l.quantity.isZero())
        .map((l) => ({ id: l.id, name: l.name, quantity: decimalToString(l.quantity) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      reservations,
    });
  }

  return out;
}
