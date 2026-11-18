import "server-only";
import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { decimalToString } from "@/lib/format";
import { plusUsd } from "@/lib/measure";
import { enforce } from "@/lib/rbac/enforce";
import { nextRef } from "@/lib/sequence";
import { invoiceRemaining } from "@/lib/invoice-remaining";
import { getCurrentUser } from "@/lib/rbac/session";
import { postTransaction, postCreditEntry } from "@/modules/banking/service";
import { applyMovement } from "@/modules/warehouses/service";
import type { OrderInput, PaymentInput, ReceiptInput } from "../schema";
import { contains, searchWhere } from "@/lib/search";
import { landedRateOf } from "./landed-costs";
import { type SellableProductPage, type SellableProductRow } from "./options";
import { dueDateAtValidation, lockInvoice } from "./sales";
import {
  InvoiceError,
  SELLABLE_PAGE_SIZE,
  ZERO,
  baseTotals,
  dec,
  documentRates,
  invoiceInclude,
  lineAmounts,
  money,
  orderInclude,
  paymentFx,
  paymentRates,
  soleLineByProduct,
} from "./shared";


// ===========================================================================
// VENDOR / PURCHASE side (المشتريات). The exact mirror of the customer flow on
// the same Order/Invoice tables, stamped `direction: "PURCHASE"`:
//   Purchase Order (PO)  →  Vendor Invoice (VI)  →  [Receipt — Phase 2]  →  Payment
//     no reservation         posts a PAYABLE        stock IN + cost        cash OUT
// Confirm/cancel of a PO reuse confirmOrder/cancelOrder (direction-agnostic).
// getOrder/getInvoice are reused as-is. Unlike a sales invoice, a vendor invoice is
// RECORDED not ISSUED: we never assign our own permanent `number`; the vendor's
// own invoice number lives in `vendorRef`.
// ===========================================================================

// Vendors for the PO form's party picker (mirror of listCustomerOptions).
export async function listVendorOptions() {
  await enforce("invoices:read");
  return prisma.thirdParty.findMany({
    where: { isVendor: true, status: "ACTIVE" },
    orderBy: { name: "asc" },
    select: { id: true, code: true, name: true, currency: true },
  });
}

// One page of purchasable products for the PO picker. Same row shape as the
// sellable search so the order builder is reused, but ANY active product may be
// bought (no `forSale` filter) and there is no reservation concept when buying —
// `reserved` is 0 and `available` = on-hand. The line price prefills from
// `costPriceBase` (the builder picks the field by mode).
export async function searchPurchasableProducts(params: {
  q?: string;
  page: number;
  pageSize?: number;
  ids?: string[]; // exact set for the edit screens — see searchSellableProducts
}): Promise<SellableProductPage> {
  await enforce("invoices:read");
  const pageSize = params.pageSize ?? SELLABLE_PAGE_SIZE;
  const page = Math.max(1, Math.trunc(params.page) || 1);
  const q = params.q?.trim();

  const byIds = Boolean(params.ids);
  const where: Prisma.ProductWhereInput = byIds
    ? { id: { in: params.ids } }
    : { status: "ACTIVE" };
  const search = byIds
    ? null
    : searchWhere(q, (t) => [
        { label: contains(t) },
        { labelEn: contains(t) },
        { ref: contains(t) },
        { oemNumber: contains(t) },
        { alternativeNumber: contains(t) },
        { barcode: contains(t) },
        { carName: contains(t) },
        { manufacturer: { name: contains(t) } },
        { manufacturer: { nameEn: contains(t) } },
      ]);
  if (search) where.AND = search.AND;

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where,
      orderBy: { label: "asc" },
      ...(byIds ? {} : { skip: (page - 1) * pageSize, take: pageSize }),
      select: {
        id: true,
        ref: true,
        label: true,
        unit: true,
        oemNumber: true,
        alternativeNumber: true,
        carName: true,
        retailPrice: true,
        sellPrice: true,
        costPriceBase: true,
        taxRate: true,
        currency: true,
        manufacturer: { select: { name: true } },
        stockLevels: {
          select: { quantity: true, warehouseId: true, warehouse: { select: { name: true } } },
        },
      },
    }),
    prisma.product.count({ where }),
  ]);

  const rows: SellableProductRow[] = products.map((p) => {
    const onHand = p.stockLevels.reduce((s, l) => s.plus(l.quantity), ZERO);
    return {
      id: p.id,
      ref: p.ref,
      label: p.label,
      unit: p.unit,
      oemNumber: p.oemNumber,
      alternativeNumber: p.alternativeNumber,
      carName: p.carName,
      manufacturer: p.manufacturer?.name ?? null,
      currency: p.currency ?? "LYD",
      retailPrice: decimalToString(p.retailPrice ?? p.sellPrice ?? ZERO),
      sellPrice: decimalToString(p.sellPrice ?? ZERO),
      costPriceBase: decimalToString(p.costPriceBase ?? ZERO),
      taxRate: decimalToString(p.taxRate ?? ZERO),
      onHand: decimalToString(onHand),
      reserved: "0",
      available: decimalToString(onHand),
      warehouses: p.stockLevels
        .filter((l) => !l.quantity.isZero())
        .map((l) => ({
          id: l.warehouseId,
          name: l.warehouse.name,
          quantity: decimalToString(l.quantity),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      reservations: [],
    };
  });

  return { rows, total };
}

// Unpaid vendor invoices for a vendor — the pay-vendor dialog's target list
// (mirror of listUnpaidInvoices, filtered to PURCHASE).
export async function listUnpaidVendorInvoices(vendorId: string) {
  await enforce("invoices:read");
  return prisma.invoice.findMany({
    where: {
      customerId: vendorId,
      direction: "PURCHASE",
      type: "INVOICE",
      status: { in: ["VALIDATED", "PARTIALLY_PAID"] },
    },
    orderBy: { date: "asc" },
    select: {
      id: true,
      ref: true,
      vendorRef: true,
      currency: true,
      total: true,
      paidAmount: true,
      lateDiscount: true,
      date: true,
    },
  });
}

// Stage 1 — Purchase Order (أمر شراء). Mirror of createOrder, PURCHASE-stamped.
export async function createPurchaseOrder(input: OrderInput) {
  await enforce("invoices:create");
  const user = await getCurrentUser();
  const date = input.date ? new Date(input.date) : new Date();
  const { exchangeRate, ...rateLinks } = await documentRates(
    input.currency as Currency,
    date,
    input.exchangeRate,
  );
  return prisma.$transaction(async (tx) => {
    const vendor = await tx.thirdParty.findUnique({
      where: { id: input.customerId },
      select: { isVendor: true },
    });
    if (!vendor?.isVendor) throw new InvoiceError("NOT_A_VENDOR");

    const ref = input.ref?.trim() ? input.ref.trim() : await nextRef(tx, "order.purchase");
    return tx.order.create({
      data: {
        ref,
        direction: "PURCHASE",
        status: "DRAFT",
        customerId: input.customerId,
        currency: input.currency as Currency,
        exchangeRate,
        ...rateLinks,
        discountPct: dec(input.discountPct),
        date: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        userId: user?.id ?? null,
        lines: {
          create: input.lines.map((l) => ({
            productId: l.productId ?? null,
            description: l.description,
            quantity: dec(l.quantity),
            unitPrice: dec(l.unitPrice),
            discountPct: dec(l.discountPct),
            taxRate: dec(l.taxRate),
          })),
        },
      },
      include: orderInclude,
    });
  });
}

// Stage 2a — copy a CONFIRMED purchase order into a DRAFT vendor invoice (1:1). No
// side effects yet; the vendor's own invoice number is captured at validation.
export async function createInvoiceFromPO(orderId: string) {
  await enforce("invoices:create");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: { lines: true, invoice: { select: { id: true } } },
    });
    if (!order) throw new InvoiceError("ORDER_NOT_FOUND");
    if (order.direction !== "PURCHASE") throw new InvoiceError("ORDER_NOT_FOUND");
    if (order.status !== "CONFIRMED") throw new InvoiceError("ORDER_NOT_CONFIRMED");
    if (order.invoice) throw new InvoiceError("ALREADY_INVOICED");

    const ref = await nextRef(tx, "invoice.purchase");
    let subtotal = ZERO;
    let taxTotal = ZERO;
    const lines = order.lines.map((l) => {
      const amt = lineAmounts(l.quantity, l.unitPrice, l.discountPct, l.taxRate, order.discountPct);
      subtotal = subtotal.plus(amt.lineSubtotal);
      taxTotal = taxTotal.plus(amt.lineTax);
      return {
        productId: l.productId,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        discountPct: l.discountPct,
        taxRate: l.taxRate,
        ...amt,
      };
    });

    return tx.invoice.create({
      data: {
        ref,
        direction: "PURCHASE",
        status: "DRAFT",
        orderId: order.id,
        customerId: order.customerId,
        currency: order.currency,
        discountPct: order.discountPct, // see createInvoiceFromOrder
        exchangeRate: order.exchangeRate, // inherited, not re-read — same reason
        rateId: order.rateId,
        usdRate: order.usdRate,
        usdRateId: order.usdRateId,
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total: money(subtotal.plus(taxTotal)),
        ...baseTotals(money(subtotal), money(taxTotal), order.exchangeRate, order.usdRate),
        note: order.note,
        userId: user?.id ?? null,
        lines: { create: lines },
      },
      include: invoiceInclude,
    });
  });
}

// What a purchase order still owes, per product. This is the single definition of
// "received": ordered qty minus everything VALIDATED receipts have already brought
// in. Nothing is stored — no flag, no PO status change — so a short-shipped order
// simply keeps a positive `remaining` until someone receives the rest.
// `unitCost` is the PO's net unit price (after discount, before tax), the figure
// fed to the weighted-average cost update; it's identical for every instalment.
type Receivable = {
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

// Per-product receiving progress for a purchase order, serialized for the UI
// (Decimals → strings, so nothing Decimal crosses the RSC boundary). Drives both
// the receive screen's outstanding column and the PO detail progress badge.
export type ReceivableRow = {
  productId: string;
  label: string;
  ordered: string;
  received: string;
  remaining: string;
};

export async function getOrderReceivables(orderId: string): Promise<ReceivableRow[]> {
  await enforce("invoices:read");
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { lines: true, receipts: { where: { status: "VALIDATED" }, include: { lines: true } } },
  });
  if (!order) return [];
  // First line mentioning a product supplies its label (the OrderLine snapshot).
  const labelOf = new Map<string, string>();
  for (const l of order.lines) {
    if (l.productId && !labelOf.has(l.productId)) labelOf.set(l.productId, l.description);
  }
  return [...receivableOf(order.lines, order.receipts, order.discountPct)].map(([productId, r]) => ({
    productId,
    label: labelOf.get(productId) ?? productId,
    ordered: r.ordered.toString(),
    received: r.received.toString(),
    remaining: r.remaining.toString(),
  }));
}

// Stage 1b — Receipt (استلام). Receive a CONFIRMED purchase order's goods into
// warehouses. Partial: each instalment may cover any subset of what's still
// outstanding, split across warehouses. Writes one PURCHASE_IN movement per line and updates
// each product's `costPriceBase` by a MOVING WEIGHTED AVERAGE:
//
//   newCost = (qtyOnHand · oldCost + qtyReceived · purchaseCost)
//             ────────────────────────────────────────────────────
//                        qtyOnHand + qtyReceived
//
// `purchaseCost` is the PO line's net unit price (after discount, before tax),
// CONVERTED TO BASE CURRENCY, then UPLIFTED by the landed-cost multiplier on the
// PO's vendor invoice (freight, customs, clearing — see `landedRateOf`):
//
//   unitBase = money(netUnitPrice × exchangeRate)
//   unitCost = money(unitBase × landedRate)          ← landedRate is base-on-base
//
// The conversion is the Phase 3.5 fix. Before it, `unitCost` was in the PO's
// currency and the stored cost was in whatever the last purchase happened to be, so
// a $10 part and a 95 LYD part averaged to 54 — a number in no currency, and a
// margin wrong by roughly the exchange rate and by a different factor every time
// the dinar moved.
//
// WHICH RATE: the vendor invoice's if one exists, else the PO's — not the
// receipt date's. The cost is what was committed to when the deal was struck;
// goods arriving six weeks later at a different rate did not change what was
// owed. It is frozen onto `Receipt.exchangeRate` so the receipt explains itself.
//
// The landed uplift happens here and only here: costs entered later can't reach
// stock that has already been valued, which is exactly why they're required
// before receiving.
// Receiving is allowed BEFORE the invoice arrives, so it hangs off the PO and leaves
// it CONFIRMED — the vendor invoice can still be recorded afterwards. Over-receipt
// is what's guarded against now (see `receivableOf`), not a second receipt.
export async function receivePurchaseOrder(input: ReceiptInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      include: { lines: true, receipts: { where: { status: "VALIDATED" }, include: { lines: true } } },
    });
    if (!order || order.direction !== "PURCHASE") throw new InvoiceError("ORDER_NOT_FOUND");
    if (order.status !== "CONFIRMED") throw new InvoiceError("ORDER_NOT_CONFIRMED");

    // A validated vendor invoice is a PRECONDITION for receiving, not an
    // optional extra. Receiving is what bakes the landed-cost multiplier into
    // Product.costPriceBase and every StockMovement, and landed costs can only
    // be raised against a validated purchase invoice (assertLandedCostWritable)
    // and only until the first receipt (landedCostsLocked). Allowing a receipt
    // with no invoice therefore closed the landed-cost window before it ever
    // opened: the costs became unenterable the moment the goods landed, with no
    // way back. Requiring the invoice first is what keeps that window non-empty.
    //
    // It also removes an FX fork — the goods are always costed at the invoice's
    // frozen rate now, never at the PO's, so the same shipment can't produce two
    // different base costs depending on which document happened to exist.
    const invoice = await tx.invoice.findUnique({
      where: { orderId: order.id },
      select: { id: true, exchangeRate: true, status: true, type: true },
    });
    if (!invoice || invoice.type !== "INVOICE" || invoice.status === "DRAFT" || invoice.status === "CANCELLED")
      throw new InvoiceError("RECEIPT_NEEDS_INVOICE");

    // Ordered / already-received / outstanding per product. Free-text lines
    // (productId null) aren't received. The per-unit cost basis = net / qty.
    const outstanding = receivableOf(order.lines, order.receipts, order.discountPct);
    if (outstanding.size === 0) throw new InvoiceError("NO_RECEIVABLE_LINES");
    // Nothing left on any product → the PO is done (there is no "received" flag;
    // completion is derived, so this is the only place it's asserted).
    if ([...outstanding.values()].every((o) => o.remaining.lessThanOrEqualTo(0)))
      throw new InvoiceError("ALREADY_RECEIVED");

    // Picks may cover any subset of the outstanding products (partial receipt),
    // but may never exceed what's still owed, nor name a product not on the PO.
    const picked = new Map<string, Prisma.Decimal>();
    for (const line of input.lines) {
      picked.set(line.productId, (picked.get(line.productId) ?? ZERO).plus(dec(line.quantity)));
    }
    for (const [productId, got] of picked) {
      const o = outstanding.get(productId);
      if (!o || got.greaterThan(o.remaining)) throw new InvoiceError("RECEIPT_MISMATCH");
    }

    // The shipment's landed-cost multiplier — 1 when none were entered. Read
    // once for the whole receipt: every product on a shipment takes the same
    // proportional share.
    const landedRate = await landedRateOf(tx, invoice.id);

    // The rate the goods are costed at: always the vendor invoice's, which is
    // already frozen. Nothing is looked up here, so nothing moves if the daily
    // rate changes tomorrow.
    const exchangeRate = invoice.exchangeRate;

    // Net purchase cost per unit, per product: converted to BASE first, then
    // given the shipment's share of freight/customs. Rounding once at the end
    // rather than after the conversion keeps a cheap part's uplift from
    // vanishing into the second decimal place.
    const unitCostOf = (productId: string) =>
      money(outstanding.get(productId)!.unitCost.times(exchangeRate).times(landedRate));
    // Same attribution as on the delivery side — the picker groups by product,
    // so the PO line is resolved here rather than guessed on the client.
    const sourceLine = soleLineByProduct(order.lines);

    const ref = await nextRef(tx, "receipt");
    const receipt = await tx.receipt.create({
      data: {
        ref,
        status: "VALIDATED",
        orderId: order.id,
        receivedAt: new Date(),
        note: input.note ?? null,
        landedRate,
        exchangeRate,
        userId: user?.id ?? null,
        lines: {
          create: input.lines.map((l) => ({
            productId: l.productId,
            warehouseId: l.warehouseId,
            orderLineId: l.orderLineId ?? sourceLine.get(l.productId) ?? null,
            quantity: dec(l.quantity),
            unitCost: unitCostOf(l.productId),
          })),
        },
      },
    });

    // Moving weighted-average cost. `qtyOnHand` is the total across ALL warehouses
    // BEFORE this receipt; read it (and the old cost) up front, then update. Only
    // the products on THIS receipt are re-costed, by the qty THIS receipt brings in
    // — a later instalment blends again against the stock this one just added.
    const productIds = [...picked.keys()];
    const [onHandRows, products] = await Promise.all([
      tx.stockLevel.groupBy({
        by: ["productId"],
        where: { productId: { in: productIds } },
        _sum: { quantity: true },
      }),
      tx.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, costPriceBase: true },
      }),
    ]);
    const onHandOf = new Map(onHandRows.map((r) => [r.productId, r._sum.quantity ?? ZERO]));
    // Both sides of the average are now base, so they are finally comparable.
    const oldCostOf = new Map(products.map((p) => [p.id, p.costPriceBase]));

    for (const productId of productIds) {
      const recvQty = picked.get(productId)!;
      const unitCost = unitCostOf(productId);
      const qtyOnHand = onHandOf.get(productId) ?? ZERO;
      const oldCost = oldCostOf.get(productId) ?? null;
      // First-ever cost (no prior stock or no prior cost) → adopt the receipt cost.
      const denom = qtyOnHand.plus(recvQty);
      const newCost =
        qtyOnHand.lessThanOrEqualTo(0) || oldCost == null
          ? unitCost
          : money(qtyOnHand.times(oldCost).plus(recvQty.times(unitCost)).dividedBy(denom));
      await tx.product.update({ where: { id: productId }, data: { costPriceBase: newCost } });
    }

    // One PURCHASE_IN movement per line (source "RECEIPT"), carrying the unit cost.
    for (const l of input.lines) {
      await applyMovement(tx, {
        productId: l.productId,
        warehouseId: l.warehouseId,
        type: "PURCHASE_IN",
        qtyDelta: dec(l.quantity),
        unitCost: unitCostOf(l.productId),
        sourceType: "RECEIPT",
        sourceId: receipt.id,
        userId: user?.id ?? null,
      });
    }

    // `invoiceId` rides along so the caller can send the user back to the vendor
    // invoice they started from. Always present now that it's a precondition.
    return { ...receipt, invoiceId: invoice.id };
  });
}

// Stage 2b — DRAFT → VALIDATED. Records the vendor's invoice number, locks the
// row, and posts a PAYABLE to the الآجل ledger. The side-effect hinge (mirror of
// validateInvoice; posts PAYABLE instead of RECEIVABLE, assigns no own number).
export async function validateVendorInvoice(id: string, vendorRef: string) {
  await enforce("invoices:validate");
  const user = await getCurrentUser();
  const ref = vendorRef.trim();
  if (!ref) throw new InvoiceError("VENDOR_REF_REQUIRED");
  return prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({
      where: { id },
      include: { lines: true },
    });
    if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
    if (invoice.direction !== "PURCHASE") throw new InvoiceError("INVOICE_NOT_FOUND");
    if (invoice.status !== "DRAFT") throw new InvoiceError("INVOICE_NOT_DRAFT");

    let subtotal = ZERO;
    let taxTotal = ZERO;
    for (const l of invoice.lines) {
      subtotal = subtotal.plus(l.lineSubtotal);
      taxTotal = taxTotal.plus(l.lineTax);
    }
    const total = money(subtotal.plus(taxTotal));
    const dueDate = await dueDateAtValidation(tx, invoice, false);

    const updated = await tx.invoice.update({
      where: { id },
      data: {
        status: "VALIDATED",
        vendorRef: ref,
        dueDate,
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total,
        ...baseTotals(money(subtotal), money(taxTotal), invoice.exchangeRate, invoice.usdRate),
        validatedAt: new Date(),
      },
    });

    // آجل leg: the whole invoice total becomes a PAYABLE owed to the vendor.
    if (total.greaterThan(0)) {
      await postCreditEntry(tx, {
        counterpartyId: invoice.customerId,
        currency: invoice.currency,
        direction: "PAYABLE",
        type: "ACCRUED",
        amountDelta: total,
        sourceType: "INVOICE",
        sourceId: invoice.id,
        // The document's date — see the note on the SALE leg above.
        valueDate: invoice.date,
        description: `Vendor invoice ${ref}`,
        userId: user?.id ?? null,
      });
    }
    return updated;
  });
}

// Stage 4 — Pay a vendor. One real cash-OUT (INVOICE_PAYMENT_OUT), split across
// the vendor invoices it settles; each allocation settles a PAYABLE down. Mirror of
// registerPayment with the money flowing the other way.
export async function payVendor(input: PaymentInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const account = await tx.bankAccount.findUnique({
      where: { id: input.accountId },
      select: { currency: true },
    });
    if (!account) throw new InvoiceError("ACCOUNT_NOT_FOUND");

    const valueDate = input.date ? new Date(input.date) : null;
    const fx = await paymentRates(tx, {
      allocations: input.allocations,
      accountCurrency: account.currency,
      suppliedRate: input.rate,
      on: valueDate ?? new Date(),
    });
    const total = input.allocations.reduce((s, a) => s.plus(dec(a.amount)), ZERO);

    // The cash leg: money genuinely left the account (negated), in the ACCOUNT's
    // currency. Throws BankError("INSUFFICIENT_FUNDS") if it can't cover it.
    const cashTxn = await postTransaction(tx, {
      accountId: input.accountId,
      type: "INVOICE_PAYMENT_OUT",
      amountDelta: money(total.times(fx.invoiceToAccount)).negated(),
      counterpartyId: input.customerId,
      sourceType: "INVOICE",
      valueDate,
      description: input.note ?? null,
      externalRef: input.externalRef ?? null,
      userId: user?.id ?? null,
      exchangeRate: fx.accountToBase,
    });

    for (const alloc of input.allocations) {
      const amount = money(dec(alloc.amount));
      // Read under the row lock, as registerPayment does: the paid figures
      // below are written as "what was there plus this", so they must build on
      // what any concurrent writer (another payment, the USD backfill) commits.
      await lockInvoice(tx, alloc.invoiceId);
      const invoice = await tx.invoice.findUnique({
        where: { id: alloc.invoiceId },
        select: {
          status: true,
          direction: true,
          currency: true,
          total: true,
          paidAmount: true,
          lateDiscount: true,
          customerId: true,
          ref: true,
          vendorRef: true,
          exchangeRate: true,
          paidAmountBase: true,
          usdRate: true,
          paidAmountUsd: true,
          creditNotes: { select: { status: true, total: true, refundedAmount: true } },
        },
      });
      if (!invoice || invoice.direction !== "PURCHASE") throw new InvoiceError("INVOICE_NOT_FOUND");
      if (invoice.status !== "VALIDATED" && invoice.status !== "PARTIALLY_PAID") {
        throw new InvoiceError("INVOICE_NOT_VALIDATED");
      }

      // A vendor credit note reduces what we owe, so it caps the payment too.
      const remaining = invoiceRemaining(invoice);
      if (amount.greaterThan(remaining)) throw new InvoiceError("OVER_PAYMENT");

      const settled = paymentFx({
        amount,
        invoiceToAccount: fx.invoiceToAccount,
        accountToBase: fx.accountToBase,
        invoiceToBase: invoice.exchangeRate,
        usdRate: cashTxn.usdRate,
        invoiceUsdRate: invoice.usdRate,
        direction: "PURCHASE",
      });

      await tx.paymentAllocation.create({
        data: {
          invoiceId: alloc.invoiceId,
          cashTxnId: cashTxn.id,
          amount,
          exchangeRate: settled.exchangeRate,
          amountBase: settled.amountBase,
          fxGainLossBase: settled.fxGainLossBase,
          usdRate: cashTxn.usdRate,
          amountUsd: settled.amountUsd,
          fxGainLossUsd: settled.fxGainLossUsd,
        },
      });

      // آجل leg: settle the payable down by the allocated amount, at the rate
      // the payable was booked at — see the receivable side for why.
      await postCreditEntry(tx, {
        counterpartyId: invoice.customerId,
        currency: invoice.currency,
        direction: "PAYABLE",
        type: "SETTLEMENT",
        amountDelta: amount.negated(),
        cashTxnId: cashTxn.id,
        sourceType: "INVOICE",
        sourceId: alloc.invoiceId,
        description: `Payment for ${invoice.vendorRef ?? invoice.ref}`,
        userId: user?.id ?? null,
        exchangeRate: invoice.exchangeRate,
      });

      const paidAmount = money(invoice.paidAmount.plus(amount));
      await tx.invoice.update({
        where: { id: alloc.invoiceId },
        data: {
          paidAmount,
          paidAmountBase: invoice.paidAmountBase.plus(settled.amountBase),
          paidAmountUsd: plusUsd(invoice.paidAmountUsd, settled.amountUsd),
          status: paidAmount.greaterThanOrEqualTo(invoice.total) ? "PAID" : "PARTIALLY_PAID",
        },
      });
    }
    return cashTxn;
  });
}
