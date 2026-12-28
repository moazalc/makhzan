import { Prisma } from "@/lib/generated/prisma/client";

// Pure purchase-cost helpers. No `server-only` import: the backfill and other
// scripts use them too. `modules/invoices/service/{shared,purchases}.ts`
// re-export them so existing callers are unchanged.
const ZERO = new Prisma.Decimal(0);
const ONE = new Prisma.Decimal(1);
const HUNDRED = new Prisma.Decimal(100);
const money = (v: Prisma.Decimal) => v.toDecimalPlaces(2);

// Frozen per-line amounts:
//
//   net = qty * price * (1 - lineDiscount%) * (1 - docDiscount%)
//   tax = net * taxRate%
//
// `docDiscountPct` is the whole-document discount (Order/Invoice header). It is
// folded in HERE rather than subtracted from the totals at the end, and that is
// the whole design: every consumer downstream reads line nets, not the header —
// `receivableOf` turns a net into the purchase unit cost that feeds
// `Product.costPriceMain`, `landedRateMain` spreads freight over Σ nets, and
// `createCreditNote` credits at the line's own rate. A footer subtraction would
// be invisible to all three, and would tax the undiscounted amount besides.
//
// Consequence worth knowing: each line is rounded to money precision after both
// discounts, so Σ(line nets) is the definition of the document's `subtotal` (it
// already was) and can sit a cent off `gross × (1 - docDiscount%)`. The stored
// per-line figures are the ones that must reconcile, so they win.
export function lineAmounts(
  quantity: Prisma.Decimal,
  unitPrice: Prisma.Decimal,
  discountPct: Prisma.Decimal,
  taxRate: Prisma.Decimal,
  docDiscountPct: Prisma.Decimal = ZERO,
) {
  const gross = quantity.times(unitPrice);
  const net = money(
    gross
      .times(ONE.minus(discountPct.dividedBy(HUNDRED)))
      .times(ONE.minus(docDiscountPct.dividedBy(HUNDRED))),
  );
  const tax = money(net.times(taxRate.dividedBy(HUNDRED)));
  return { lineSubtotal: net, lineTax: tax, lineTotal: money(net.plus(tax)) };
}

// What a purchase order still owes, per product. This is the single definition of
// "received": ordered qty minus everything VALIDATED receipts have already brought
// in. Nothing is stored — no flag, no PO status change — so a short-shipped order
// simply keeps a positive `remaining` until someone receives the rest.
// `unitCost` is the PO's net unit price (after discount, before tax), the figure
// fed to the weighted-average cost update; it's identical for every instalment.
export type Receivable = {
  ordered: Prisma.Decimal;
  received: Prisma.Decimal;
  remaining: Prisma.Decimal;
  unitCost: Prisma.Decimal;
};

// Exported for unit testing — it is pure, and it is the definition the whole
// partial-receipt flow rests on. Not intended for use outside this module.
export function receivableOf(
  lines: { productId: string | null; quantity: Prisma.Decimal; unitPrice: Prisma.Decimal; discountPct: Prisma.Decimal; taxRate: Prisma.Decimal }[],
  receipts: { lines: { productId: string; quantity: Prisma.Decimal }[] }[],
  // The PO's whole-document discount. Passed in rather than read from a line,
  // because it is what makes the cost basis match what the vendor actually
  // charged — and receiving may run before any invoice exists to state it.
  docDiscountPct: Prisma.Decimal = ZERO,
): Map<string, Receivable> {
  const ordered = new Map<string, { qty: Prisma.Decimal; net: Prisma.Decimal }>();
  for (const l of lines) {
    if (!l.productId) continue;
    const amt = lineAmounts(l.quantity, l.unitPrice, l.discountPct, l.taxRate, docDiscountPct);
    const cur = ordered.get(l.productId) ?? { qty: ZERO, net: ZERO };
    ordered.set(l.productId, {
      qty: cur.qty.plus(l.quantity),
      net: cur.net.plus(amt.lineSubtotal),
    });
  }

  const received = new Map<string, Prisma.Decimal>();
  for (const r of receipts) {
    for (const l of r.lines) {
      received.set(l.productId, (received.get(l.productId) ?? ZERO).plus(l.quantity));
    }
  }

  const out = new Map<string, Receivable>();
  for (const [productId, o] of ordered) {
    const got = received.get(productId) ?? ZERO;
    out.set(productId, {
      ordered: o.qty,
      received: got,
      // clamped: an over-receipt can't exist through the service, but a hand-edited
      // row shouldn't produce a negative outstanding that reads as "owed back".
      remaining: Prisma.Decimal.max(o.qty.minus(got), ZERO),
      unitCost: o.qty.isZero() ? ZERO : money(o.net.dividedBy(o.qty)),
    });
  }
  return out;
}
