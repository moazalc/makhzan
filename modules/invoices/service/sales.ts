import "server-only";
import { postSource, unpostSource } from "@/lib/ledger/shadow";
import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { nextRef } from "@/lib/sequence";
import { bankRateForDay, getBaseCurrency, rateOn } from "@/lib/fx";
import { MEASURE_CURRENCY, counterBankRateDiffUsd, plusUsd, toUsd } from "@/lib/measure";
import { invoiceRemaining, settledStatus } from "@/lib/invoice-remaining";
import { getCurrentUser } from "@/lib/rbac/session";
import { postTransaction, postCreditEntry } from "@/modules/banking/service";
import { applyMovement } from "@/modules/warehouses/service";
import { ensureWalkInParty } from "@/modules/third-parties/service";
import type {
  CounterRefundInput,
  CounterSaleInput,
  OrderInput,
  DeliveryInput,
  PaymentInput,
  DiscountInput,
} from "../schema";
import { createReturn } from "./returns";
import { priceAtRate } from "../price-at-rate";
import {
  InvoiceError,
  assertShownBankRate,
  ZERO,
  baseTotals,
  dec,
  documentRates,
  invoiceInclude,
  lineAmounts,
  money,
  paymentFx,
  paymentRates,
  soleLineByProduct,
} from "./shared";


// ===========================================================================
// Stage 2 — Invoice (فاتورة). Raise from a CONFIRMED order, then validate it.
// ===========================================================================

// Copy a confirmed order into a DRAFT invoice (1:1). No side effects yet.
export async function createInvoiceFromOrder(orderId: string) {
  await enforce("invoices:create");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: { lines: true, invoice: { select: { id: true } } },
    });
    if (!order) throw new InvoiceError("ORDER_NOT_FOUND");
    if (order.status !== "CONFIRMED") throw new InvoiceError("ORDER_NOT_CONFIRMED");
    if (order.invoice) throw new InvoiceError("ALREADY_INVOICED");

    const ref = await nextRef(tx, "invoice.sale");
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
        direction: "SALE",
        status: "DRAFT",
        orderId: order.id,
        customerId: order.customerId,
        currency: order.currency,
        // Carried over, not re-derived: the invoice must be able to state the
        // rate it was discounted at, and stays editable while DRAFT.
        discountPct: order.discountPct,
        // The FX rate is inherited from the order too. The deal was struck when
        // the order was raised; re-reading today's rate here would restate the
        // agreement because the paperwork was slow.
        exchangeRate: order.exchangeRate,
        rateId: order.rateId,
        usdRate: order.usdRate,
        usdRateId: order.usdRateId,
        // Carried for the same reason, and previously missed: defaulting to
        // `now()` here silently discarded a backdated order's date the moment
        // its invoice was raised, so the date field on the order was never
        // actually reachable downstream.
        date: order.date,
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

// Replace a DRAFT invoice's lines/header. Same wholesale-replace reasoning as
// `replaceOrder`, with one addition: an invoice line carries FROZEN amounts, so
// the totals are recomputed here exactly the way `createInvoiceFromOrder` froze
// them — a draft invoice that has been edited must be indistinguishable from one
// raised fresh. Deliberately does NOT touch `orderId`: the invoice stays attached
// to the order it came from even after its lines diverge, because that link is
// the audit trail, not a claim that the two still match.
async function replaceInvoice(id: string, input: OrderInput, direction: "SALE" | "PURCHASE") {
  const date = input.date ? new Date(input.date) : new Date();
  const previous = await prisma.invoice.findUnique({
    where: { id },
    select: { exchangeRate: true, rateId: true },
  });
  const { exchangeRate, ...rateLinks } = await documentRates(
    input.currency as Currency,
    date,
    input.exchangeRate,
    previous,
  );
  return prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({
      where: { id },
      select: { status: true, direction: true, type: true },
    });
    if (!invoice || invoice.direction !== direction) throw new InvoiceError("INVOICE_NOT_FOUND");
    // Credit notes are edited through their own builder, against the creditable
    // remainder — this screen would let one drift past what it credits.
    if (invoice.type !== "INVOICE") throw new InvoiceError("NOT_CREDITABLE");
    if (invoice.status !== "DRAFT") throw new InvoiceError("INVOICE_NOT_DRAFT");
    if (direction === "PURCHASE") {
      const vendor = await tx.thirdParty.findUnique({
        where: { id: input.customerId },
        select: { isVendor: true },
      });
      if (!vendor?.isVendor) throw new InvoiceError("NOT_A_VENDOR");
    }

    const docDiscountPct = dec(input.discountPct);
    let subtotal = ZERO;
    let taxTotal = ZERO;
    const lines = input.lines.map((l) => {
      const amt = lineAmounts(
        dec(l.quantity),
        dec(l.unitPrice),
        dec(l.discountPct),
        dec(l.taxRate),
        docDiscountPct,
      );
      subtotal = subtotal.plus(amt.lineSubtotal);
      taxTotal = taxTotal.plus(amt.lineTax);
      return {
        productId: l.productId ?? null,
        description: l.description,
        quantity: dec(l.quantity),
        unitPrice: dec(l.unitPrice),
        discountPct: dec(l.discountPct),
        taxRate: dec(l.taxRate),
        ...amt,
      };
    });

    await tx.invoiceLine.deleteMany({ where: { invoiceId: id } });
    return tx.invoice.update({
      where: { id },
      data: {
        customerId: input.customerId,
        currency: input.currency as Currency,
        discountPct: docDiscountPct,
        // Re-frozen on every draft edit, same reasoning as replaceOrder.
        exchangeRate,
        ...rateLinks,
        date: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total: money(subtotal.plus(taxTotal)),
        ...baseTotals(money(subtotal), money(taxTotal), exchangeRate, rateLinks.usdRate),
        lines: { create: lines },
      },
      include: invoiceInclude,
    });
  });
}

export async function updateInvoice(id: string, input: OrderInput) {
  await enforce("invoices:update");
  return replaceInvoice(id, input, "SALE");
}

export async function updateVendorInvoice(id: string, input: OrderInput) {
  await enforce("invoices:update");
  return replaceInvoice(id, input, "PURCHASE");
}

// DRAFT → VALIDATED: assign the permanent number, LOCK the row, post the
// receivable to the الآجل ledger. The side-effect hinge.
export async function validateInvoice(id: string) {
  await enforce("invoices:validate");
  const user = await getCurrentUser();
  return prisma.$transaction((tx) => validateInvoiceTx(tx, id, user?.id ?? null));
}

/**
 * Change when an invoice falls due, or clear it (null: never late). Allowed on
 * any invoice that can still be owed — a draft, or a validated one not yet
 * settled — because a due date is an agreement with the customer, not a figure
 * in the books: moving it posts nothing and restates nothing.
 */
export async function setInvoiceDueDate(id: string, dueDate: Date | null) {
  await enforce("invoices:update");
  const invoice = await prisma.invoice.findUnique({
    where: { id },
    select: { type: true, status: true, date: true },
  });
  if (!invoice || invoice.type !== "INVOICE") throw new InvoiceError("INVOICE_NOT_FOUND");
  if (invoice.status === "PAID" || invoice.status === "CANCELLED") {
    throw new InvoiceError("INVOICE_NOT_DRAFT");
  }
  // Due before it was issued is a typo, not a term.
  if (dueDate && dueDate.getTime() < invoice.date.getTime() - 86_400_000) {
    throw new InvoiceError("DUE_BEFORE_DATE");
  }
  return prisma.invoice.update({ where: { id }, data: { dueDate } });
}

/**
 * When an invoice falls due: its date plus the party's payment terms, or the
 * app default when the party has none. A due date already set (typed on the
 * draft) is kept. The walk-in party pays on the spot, so it is due the day it
 * is made.
 *
 * Stamped at validation because that is when the document becomes a debt;
 * before this, nothing in the app ever set a due date, so no invoice could
 * ever read as late — the dashboard's "collect" list and every "N days late"
 * were permanently empty.
 */
export async function dueDateAtValidation(
  tx: Prisma.TransactionClient,
  invoice: { date: Date; dueDate: Date | null; customerId: string },
  walkIn: boolean,
): Promise<Date> {
  if (invoice.dueDate) return invoice.dueDate;
  if (walkIn) return invoice.date;
  const [party, settings] = await Promise.all([
    tx.thirdParty.findUnique({
      where: { id: invoice.customerId },
      select: { paymentTermsDays: true },
    }),
    tx.appSettings.findUnique({ where: { id: "app" }, select: { defaultPaymentTermsDays: true } }),
  ]);
  return addTermDays(invoice.date, party?.paymentTermsDays ?? settings?.defaultPaymentTermsDays ?? 30);
}

/**
 * The due date validating this draft would stamp — shown in the draft's header
 * so the date is visible (and movable) before it becomes a debt. Same rules as
 * validation itself; only a sale can be to the walk-in party.
 */
export async function plannedDueDate(invoice: {
  date: Date;
  dueDate: Date | null;
  customerId: string;
  direction: "SALE" | "PURCHASE";
}): Promise<Date> {
  const walkIn =
    invoice.direction === "SALE" &&
    Boolean(
      (await prisma.thirdParty.findUnique({ where: { id: invoice.customerId }, select: { isWalkIn: true } }))
        ?.isWalkIn,
    );
  return dueDateAtValidation(prisma, invoice, walkIn);
}

/** `date` plus `days` whole days. */
export function addTermDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

/**
 * The body of validation, callable from inside a transaction that is doing
 * more than validating.
 *
 * It exists so `sellAtCounter` can validate and PAY in one transaction. That
 * is the only legitimate way an invoice for the walk-in party may be posted:
 * `settlesImmediately` is how a caller states it is taking the cash in the same
 * breath, and nothing else in the codebase passes it.
 */
async function validateInvoiceTx(
  tx: Prisma.TransactionClient,
  id: string,
  userId: string | null,
  { settlesImmediately = false }: { settlesImmediately?: boolean } = {},
) {
  const invoice = await tx.invoice.findUnique({
    where: { id },
    include: { lines: true, customer: { select: { isWalkIn: true } } },
  });
  if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
  if (invoice.status !== "DRAFT") throw new InvoiceError("INVOICE_NOT_DRAFT");
  // Validating posts a RECEIVABLE. Against the counter's customer that is a
  // debt owed by a name nobody can chase, shared by everyone who ever walked
  // in — so the ordinary flow is closed to it, and the one path that is open
  // settles the invoice before the transaction ends.
  if (invoice.customer?.isWalkIn && !settlesImmediately) {
    throw new InvoiceError("WALK_IN_REQUIRES_PAYMENT");
  }

  // Recompute totals from the (frozen) lines as the source of truth.
  let subtotal = ZERO;
  let taxTotal = ZERO;
  for (const l of invoice.lines) {
    subtotal = subtotal.plus(l.lineSubtotal);
    taxTotal = taxTotal.plus(l.lineTax);
  }
  const total = money(subtotal.plus(taxTotal));
  const number = await nextRef(tx, "invoice.number");
  const dueDate = await dueDateAtValidation(tx, invoice, Boolean(invoice.customer?.isWalkIn));

  // Profit counts from the day the invoice is issued, so each line's cost is
  // frozen now — the product's cost today — and later price moves cannot
  // restate it. Delivery replaces it with the actual cost of the goods that
  // left (see modules/invoices/reports.ts).
  const productIds = [...new Set(invoice.lines.flatMap((l) => (l.productId ? [l.productId] : [])))];
  if (invoice.direction === "SALE" && productIds.length > 0) {
    const products = await tx.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, costPriceBase: true, costPriceUsd: true },
    });
    const costOf = new Map(products.map((p) => [p.id, p.costPriceBase]));
    const costUsdOf = new Map(products.map((p) => [p.id, p.costPriceUsd]));
    for (const line of invoice.lines) {
      if (!line.productId) continue;
      await tx.invoiceLine.update({
        where: { id: line.id },
        data: {
          expectedUnitCostBase: costOf.get(line.productId) ?? null,
          expectedUnitCostUsd: costUsdOf.get(line.productId) ?? null,
        },
      });
    }
  }

  const updated = await tx.invoice.update({
    where: { id },
    data: {
      status: "VALIDATED",
      number,
      dueDate,
      subtotal: money(subtotal),
      taxTotal: money(taxTotal),
      total,
      // Recomputed against the invoice's OWN frozen rate, not today's — this
      // is a re-derivation of the same numbers from the same lines, which is
      // the one thing that is safe to redo.
      ...baseTotals(money(subtotal), money(taxTotal), invoice.exchangeRate, invoice.usdRate),
      validatedAt: new Date(),
    },
  });

  // آجل leg: the whole invoice total becomes a RECEIVABLE owed by the customer.
  if (total.greaterThan(0)) {
    await postCreditEntry(tx, {
      counterpartyId: invoice.customerId,
      currency: invoice.currency,
      direction: "RECEIVABLE",
      type: "ACCRUED",
      amountDelta: total,
      sourceType: "INVOICE",
      sourceId: invoice.id,
      // The DOCUMENT's date, not today's. The statement sorts and accumulates by
      // `valueDate`, so an entry defaulted to `now()` drops a backdated invoice
      // at the bottom of the customer's statement with a running balance that
      // never matches the paperwork.
      valueDate: invoice.date,
      description: `Invoice ${number}`,
      userId,
    });
  }
  await postSource(tx, "INVOICE", id, { createdById: userId });
  return updated;
}

// ===========================================================================
// Stage 3 — Delivery (إذن تسليم). All-at-once, split across warehouses.
// ===========================================================================

export async function deliverInvoice(input: DeliveryInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  return prisma.$transaction((tx) => deliverInvoiceTx(tx, input, user?.id ?? null));
}

/**
 * The body of delivery, callable from inside a wider transaction — see
 * `validateInvoiceTx` for why that matters. A counter sale delivers in the same
 * breath as it invoices, and must reuse THIS, not a second implementation of
 * the stock rules.
 */
async function deliverInvoiceTx(
  tx: Prisma.TransactionClient,
  input: DeliveryInput,
  userId: string | null,
) {
  const invoice = await tx.invoice.findUnique({
    where: { id: input.invoiceId },
    include: { lines: true, delivery: { select: { id: true } } },
  });
  if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
  if (invoice.status === "DRAFT") throw new InvoiceError("INVOICE_NOT_VALIDATED");
  if (invoice.delivery) throw new InvoiceError("ALREADY_DELIVERED");

  // Required delivery per product = sum of invoiced quantities on product lines.
  const required = new Map<string, Prisma.Decimal>();
  for (const l of invoice.lines) {
    if (!l.productId) continue; // free-text/service lines aren't delivered
    required.set(l.productId, (required.get(l.productId) ?? ZERO).plus(l.quantity));
  }
  if (required.size === 0) throw new InvoiceError("NO_DELIVERABLE_LINES");

  // Sum the picks per product and check they match exactly (all-at-once).
  const picked = new Map<string, Prisma.Decimal>();
  for (const line of input.lines) {
    picked.set(line.productId, (picked.get(line.productId) ?? ZERO).plus(dec(line.quantity)));
  }
  if (picked.size !== required.size) throw new InvoiceError("DELIVERY_MISMATCH");
  for (const [productId, needQty] of required) {
    const got = picked.get(productId);
    if (!got || !got.equals(needQty)) throw new InvoiceError("DELIVERY_MISMATCH");
  }

  // The picker only knows products, so the invoice line each pick fulfils is
  // resolved here (a caller-supplied id still wins).
  const sourceLine = soleLineByProduct(invoice.lines);

  // The cost basis of the goods going OUT, frozen onto the movement. The
  // purchase side has always carried this (receivePurchaseOrder writes the
  // landed unit cost onto every PURCHASE_IN); the sale side did not, so the
  // only cost available when asking "what did we make on this invoice?" was
  // whatever `Product.costPriceBase` happened to say TODAY — a moving
  // weighted average that every receipt since has stirred again. That is not
  // the cost of the units that actually left, and no margin read off it is
  // verifiable.
  //
  // Read INSIDE the transaction and before any movement is applied, so a
  // receipt landing mid-delivery cannot re-average the basis halfway through
  // one document. Already base currency (`costPriceBase` always is), so it is
  // directly comparable to the line's base value.
  //
  // Null where the product has never been purchased and so has no cost yet —
  // the column is nullable for exactly that case, and a 0 would read as
  // "cost us nothing" rather than "not known".
  const costed = await tx.product.findMany({
    where: { id: { in: [...required.keys()] } },
    select: { id: true, costPriceBase: true, costPriceUsd: true },
  });
  const unitCostOf = new Map(costed.map((p) => [p.id, p.costPriceBase]));
  const unitCostUsdOf = new Map(costed.map((p) => [p.id, p.costPriceUsd]));

  const ref = await nextRef(tx, "delivery");
  const delivery = await tx.delivery.create({
    data: {
      ref,
      status: "VALIDATED",
      invoiceId: invoice.id,
      deliveredAt: new Date(),
      note: input.note ?? null,
      userId,
      lines: {
        create: input.lines.map((l) => ({
          productId: l.productId,
          warehouseId: l.warehouseId,
          invoiceLineId: l.invoiceLineId ?? sourceLine.get(l.productId) ?? null,
          quantity: dec(l.quantity),
          // The same basis the movement gets, frozen a second time at line
          // level so margin is InvoiceLine -> DeliveryLine rather than a join
          // back through the movement ledger's polymorphic source. Null stays
          // null: unknown cost is not free cost.
          unitCostBase: unitCostOf.get(l.productId) ?? null,
          unitCostUsd: unitCostUsdOf.get(l.productId) ?? null,
        })),
      },
    },
  });

  // One SALE_OUT movement per pick (may throw INSUFFICIENT_STOCK → rolls back).
  for (const l of input.lines) {
    await applyMovement(tx, {
      productId: l.productId,
      warehouseId: l.warehouseId,
      type: "SALE_OUT",
      qtyDelta: dec(l.quantity).negated(),
      unitCost: unitCostOf.get(l.productId) ?? null,
      unitCostUsd: unitCostUsdOf.get(l.productId) ?? null,
      sourceType: "DELIVERY",
      sourceId: delivery.id,
      userId,
    });
  }

  // The goods are gone → the reservation is released (order leaves CONFIRMED).
  if (invoice.orderId) {
    await tx.order.update({ where: { id: invoice.orderId }, data: { status: "DELIVERED" } });
  }
  await postSource(tx, "DELIVERY", delivery.id, { createdById: userId });
  return delivery;
}

// ===========================================================================
// The counter sale (بيع نقدي) — the four stages above, collapsed into one.
// ===========================================================================

/**
 * Sell to somebody who will never be an account: invoice, deliver and take the
 * cash, in ONE transaction.
 *
 * Why one transaction rather than four calls in a row. The walk-in party is
 * shared by every stranger who ever walked in, so a balance left against it is
 * a debt with no name attached and no way to chase it. Four sequential calls
 * can stop after any of them — the shop loses power between validating and
 * paying, and the party is left owing 300 dinars forever. Here there is no
 * moment in between: either the whole sale happened or none of it did, which is
 * what lets `validateInvoiceTx` accept `settlesImmediately` for this party and
 * refuse it everywhere else.
 *
 * That single invariant is also why no report needs to know this feature
 * exists. A paid invoice is `PAID`, and aging, the chase list and every
 * outstanding total read only VALIDATED/PARTIALLY_PAID — so counter sales fall
 * out of receivables by construction rather than by a filter each new report
 * has to remember to copy.
 *
 * No Order row is created. There was no order: the customer is at the counter
 * with the parts in his hand, and inventing a CONFIRMED-then-DELIVERED order
 * behind his back would put a reservation in the books that never existed.
 */
export async function sellAtCounter(input: CounterSaleInput) {
  await enforce("invoices:create");
  await enforce("invoices:validate");
  const user = await getCurrentUser();
  const userId = user?.id ?? null;

  const date = input.date ? new Date(input.date) : new Date();
  const { exchangeRate, ...rateLinks } = await documentRates(
    input.currency as Currency,
    date,
    input.exchangeRate,
  );
  // The USD rate the clerk priced the parts at (Phase 1c, Decision 7). Cash:
  // the document's own cash USD rate — the same one it is measured at, null
  // when none is on file. A transfer: the bank rate (مصرف) entered on the
  // sale's business day, or the sale is refused. Resolved before anything is
  // written (the walk-in party included), so a refusal leaves no trace.
  const priceRateType = input.rateType;
  let priceRate = rateLinks.usdRate;
  // Which lines were priced FROM A USD LIST PRICE AT THE BANK RATE — the only
  // ones whose share of the total carries a bank rate difference. Decided here,
  // from the product as it stands: listed in USD, and the line's price is its
  // retail or bulk price × the bank rate, rounded exactly as the screen rounds
  // (`priceAtRate`). An LYD-listed part or a price typed by hand costs the same
  // dinars by cash or transfer, so it carries none. The screen's say is not taken.
  const bankPriced = new Set<number>();
  if (priceRateType === "BANK") {
    // A transfer only re-prices dollar parts into dinars: a counter document in
    // any other currency has nothing for the bank rate to do (Decision 7).
    if (input.currency !== (await getBaseCurrency())) throw new InvoiceError("COUNTER_MUST_BE_LYD");
    priceRate = await bankRateForDay(prisma, date);
    if (!priceRate) throw new InvoiceError("NO_BANK_RATE_TODAY");
    // The screen priced the parts at the bank rate it showed. If the server
    // would now use another (a new rate entered mid-sale), the dinar prices on
    // the screen are stale: refuse rather than book them at a rate they were
    // not struck at. Compared as numbers — "7.5" and "7.500000" are one rate.
    await assertShownBankRate(input.shownRate, priceRate, date);
    const bankRate = priceRate.toString();
    const productIds = [...new Set(input.lines.flatMap((l) => (l.productId ? [l.productId] : [])))];
    const products = await prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, currency: true, retailPrice: true, sellPrice: true },
    });
    const productOf = new Map(products.map((p) => [p.id, p]));
    input.lines.forEach((l, i) => {
      const p = l.productId ? productOf.get(l.productId) : undefined;
      if (!p || p.currency !== MEASURE_CURRENCY) return;
      const listed = [p.retailPrice, p.sellPrice].flatMap((price) => {
        const converted = price ? priceAtRate(price.toString(), bankRate) : null;
        return converted === null ? [] : [dec(converted)];
      });
      if (listed.some((price) => price.equals(dec(l.unitPrice)))) bankPriced.add(i);
    });
  }

  const walkIn = await ensureWalkInParty();

  return prisma.$transaction(async (tx) => {
    // --- the document -------------------------------------------------------
    const docDiscountPct = dec(input.discountPct);
    let subtotal = ZERO;
    let taxTotal = ZERO;
    const lines = input.lines.map((l, i) => {
      const amt = lineAmounts(
        dec(l.quantity),
        dec(l.unitPrice),
        dec(l.discountPct),
        dec(l.taxRate),
        docDiscountPct,
      );
      subtotal = subtotal.plus(amt.lineSubtotal);
      taxTotal = taxTotal.plus(amt.lineTax);
      return {
        productId: l.productId ?? null,
        description: l.description,
        quantity: dec(l.quantity),
        unitPrice: dec(l.unitPrice),
        discountPct: dec(l.discountPct),
        taxRate: dec(l.taxRate),
        ...amt,
        bankPriced: bankPriced.has(i),
      };
    });
    const total = money(subtotal.plus(taxTotal));
    const totals = baseTotals(money(subtotal), money(taxTotal), exchangeRate, rateLinks.usdRate);

    const draft = await tx.invoice.create({
      data: {
        ref: await nextRef(tx, "invoice.sale"),
        direction: "SALE",
        status: "DRAFT",
        customerId: walkIn.id,
        walkInName: input.walkInName ?? null,
        walkInPhone: input.walkInPhone ?? null,
        currency: input.currency as Currency,
        discountPct: docDiscountPct,
        exchangeRate,
        ...rateLinks,
        date,
        // No due date, ever. Nothing is owed the moment this commits, and a due
        // date on a paid invoice is a promise nobody made.
        subtotal: money(subtotal),
        taxTotal: money(taxTotal),
        total,
        ...totals,
        // The gap lives HERE, on the invoice — its LYD→LYD payment carries no
        // rate type and no bank rate difference of its own.
        priceRateType,
        priceRate,
        bankRateDiffUsd:
          priceRateType === "BANK"
            ? counterBankRateDiffUsd({ lines, exchangeRate, usdRate: rateLinks.usdRate, priceRate })
            : null,
        note: input.note ?? null,
        userId,
        lines: { create: lines },
      },
      include: { lines: true },
    });

    // --- post it, and take the money in the same breath ---------------------
    await validateInvoiceTx(tx, draft.id, userId, { settlesImmediately: true });

    // Everything on the invoice leaves the one shelf the counter picked. Built
    // from the FROZEN lines rather than from the input, so the delivery can
    // only ever match what was actually invoiced.
    const picks = draft.lines
      .filter((l) => l.productId)
      .map((l) => ({
        productId: l.productId!,
        warehouseId: input.warehouseId,
        invoiceLineId: l.id,
        quantity: l.quantity.toString(),
      }));
    if (picks.length === 0) throw new InvoiceError("NO_DELIVERABLE_LINES");
    await deliverInvoiceTx(tx, { invoiceId: draft.id, lines: picks }, userId);

    if (total.greaterThan(0)) {
      // The rate the CASH moves at, from the sale's currency into the drawer's.
      //
      // A payment normally has to be told this, because a payment happens on a
      // different day than the invoice and the gap between the two rates is a
      // real gain or loss. Here there is no gap: the money is taken in the same
      // transaction that raises the document. So it is derived rather than
      // typed — both legs are rates already in play, and dividing them gives
      // the cross rate without guessing at anything:
      //
      //   sale→drawer = (sale→base) / (drawer→base)
      //
      // which is 1 when the drawer holds the sale's own currency, and the
      // document's own rate when the drawer holds base. A drawer in some third
      // currency still works, and a drawer whose currency has no rate on file
      // fails loudly in `rateOn` rather than settling at a silent 1.
      const account = await tx.bankAccount.findUnique({
        where: { id: input.accountId },
        select: { currency: true },
      });
      if (!account) throw new InvoiceError("ACCOUNT_NOT_FOUND");
      const accountToBase = await rateOn(account.currency, date, tx);
      const saleToAccount = exchangeRate.dividedBy(accountToBase);

      await registerPaymentTx(
        tx,
        {
          accountId: input.accountId,
          customerId: walkIn.id,
          date: input.date,
          note: input.note,
          rate: account.currency === input.currency ? undefined : saleToAccount.toString(),
          allocations: [{ invoiceId: draft.id, amount: total.toString() }],
        },
        userId,
        { counter: true },
      );
    }

    // Re-read rather than trusting the pieces: the caller gets the row as it
    // actually landed — PAID, numbered, with `paidAmount` on it.
    return tx.invoice.findUniqueOrThrow({ where: { id: draft.id } });
  });
}

/**
 * Take a counter sale back: the parts return to the shelf and the cash comes
 * out of the drawer, against a credit note that is never left standing.
 *
 * Two transactions rather than one, and that is safe here: the first only
 * raises a DRAFT credit note, which posts nothing at all. If the second never
 * runs, the shop is left with an unvalidated draft it can finish or delete —
 * not with a stranger holding a store credit, which is the failure that
 * actually matters.
 *
 * The refund AMOUNT is not a parameter. It is whatever the note genuinely puts
 * the party in credit by, computed inside `validateCreditNote` — a counter
 * refund is all-or-nothing by nature, and a typed amount here would be a second
 * opinion about a number the note already knows.
 */
export async function refundAtCounter(input: CounterRefundInput) {
  const invoice = await prisma.invoice.findUnique({
    where: { id: input.invoiceId },
    select: { customer: { select: { isWalkIn: true } } },
  });
  if (!invoice?.customer?.isWalkIn) throw new InvoiceError("NOT_WALK_IN");
  // All of it back, from the drawer, in the same transaction as the return.
  const { note } = await createReturn({
    invoiceId: input.invoiceId,
    returnToStock: input.returnToStock,
    note: input.note,
    lines: input.lines,
    refundAccountId: input.accountId,
  });
  return note;
}

// ===========================================================================
// Stage 4 — Payment. One real cash-in, split across invoices it settles.
// ===========================================================================

export async function registerPayment(input: PaymentInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  return prisma.$transaction((tx) => registerPaymentTx(tx, input, user?.id ?? null));
}

/**
 * The body of payment, callable from inside a wider transaction — see
 * `validateInvoiceTx`. A counter sale takes the cash in the same transaction
 * that posts the invoice, and that is the whole reason the walk-in party can
 * never be left owing anything.
 */
async function registerPaymentTx(
  tx: Prisma.TransactionClient,
  input: PaymentInput,
  userId: string | null,
  /**
   * `counter`: the rate is derived from the sale itself, so no method is asked.
   * The counter screen only sells LYD into an LYD drawer, where no method
   * applies anyway; this still matters for a USD counter sale paid into a dinar
   * drawer, which the service keeps allowing (Decision 9) — its cash-or-transfer
   * choice is the sale's `priceRateType`, not a second one on the payment.
   */
  options: { counter?: boolean } = {},
) {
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
    rateType: input.rateType,
    shownRate: input.shownRate,
    askMethod: !options.counter,
    on: valueDate ?? new Date(),
  });

  // The cash leg: money genuinely arrived into the account, in the ACCOUNT's
  // currency — converted from the invoices' when they differ.
  const total = input.allocations.reduce((s, a) => s.plus(dec(a.amount)), ZERO);
  const cashTxn = await postTransaction(tx, {
    accountId: input.accountId,
    type: "INVOICE_PAYMENT_IN",
    amountDelta: money(total.times(fx.invoiceToAccount)),
    counterpartyId: input.customerId,
    sourceType: "INVOICE",
    valueDate,
    description: input.note ?? null,
    externalRef: input.externalRef ?? null,
    userId,
    exchangeRate: fx.accountToBase,
  });

  for (const alloc of input.allocations) {
    const amount = money(dec(alloc.amount));
    await lockInvoice(tx, alloc.invoiceId);
    const invoice = await tx.invoice.findUnique({
      where: { id: alloc.invoiceId },
      select: {
        status: true,
        currency: true,
        total: true,
        paidAmount: true,
        lateDiscount: true,
        customerId: true,
        number: true,
        exchangeRate: true,
        paidAmountBase: true,
        usdRate: true,
        paidAmountUsd: true,
        creditNotes: { select: { status: true, total: true, refundedAmount: true } },
      },
    });
    if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
    if (invoice.status !== "VALIDATED" && invoice.status !== "PARTIALLY_PAID") {
      throw new InvoiceError("INVOICE_NOT_VALIDATED");
    }

    // Credit notes reduce what's collectable, so they cap the payment too.
    const remaining = invoiceRemaining(invoice);
    if (amount.greaterThan(remaining)) throw new InvoiceError("OVER_PAYMENT");

    const settled = paymentFx({
      amount,
      invoiceToAccount: fx.invoiceToAccount,
      accountToBase: fx.accountToBase,
      invoiceToBase: invoice.exchangeRate,
      usdRate: cashTxn.usdRate,
      invoiceUsdRate: invoice.usdRate,
      direction: "SALE",
      rateType: fx.rateType,
      cashInvoiceToAccount: fx.cashInvoiceToAccount,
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
        rateType: fx.rateType,
        bankRateDiffUsd: settled.bankRateDiffUsd,
      },
    });

    // آجل leg: settle the receivable down by the allocated amount. The
    // obligation is in the INVOICE's currency and settles at the invoice's
    // booked rate — the gap against what the cash was worth is the FX
    // gain/loss above, recorded once, on the allocation.
    await postCreditEntry(tx, {
      counterpartyId: invoice.customerId,
      currency: invoice.currency,
      direction: "RECEIVABLE",
      type: "SETTLEMENT",
      amountDelta: amount.negated(),
      cashTxnId: cashTxn.id,
      sourceType: "INVOICE",
      sourceId: alloc.invoiceId,
      description: `Payment for ${invoice.number ?? alloc.invoiceId}`,
      userId,
      exchangeRate: invoice.exchangeRate,
    });

    const paidAmount = money(invoice.paidAmount.plus(amount));
    await tx.invoice.update({
      where: { id: alloc.invoiceId },
      data: {
        paidAmount,
        paidAmountBase: invoice.paidAmountBase.plus(settled.amountBase),
        paidAmountUsd: plusUsd(invoice.paidAmountUsd, settled.amountUsd),
        status: settledStatus({ ...invoice, paidAmount }),
      },
    });

    // "They paid 950 of 1000 and the rest is a discount" — the gap is let off
    // in this same transaction, so the invoice never sits half-settled.
    const rest = remaining.minus(amount);
    if (alloc.discountRest && rest.greaterThan(0)) {
      await giveDiscountTx(
        tx,
        { invoiceId: alloc.invoiceId, amount: rest.toString(), date: input.date, note: input.note },
        userId,
      );
    }
  }
  await postSource(tx, "PAYMENT", cashTxn.id, { createdById: userId });
  return cashTxn;
}

/** Re-derives an issued sale invoice's payment status after its figures moved. */
export async function refreshSettledStatus(tx: Prisma.TransactionClient, id: string) {
  const invoice = await tx.invoice.findUniqueOrThrow({
    where: { id },
    select: {
      status: true,
      total: true,
      paidAmount: true,
      lateDiscount: true,
      creditNotes: { select: { status: true, total: true, refundedAmount: true } },
    },
  });
  if (invoice.status !== "VALIDATED" && invoice.status !== "PARTIALLY_PAID" && invoice.status !== "PAID") return;
  const status = settledStatus(invoice);
  if (status !== invoice.status) await tx.invoice.update({ where: { id }, data: { status } });
}

/**
 * Takes the invoice row's lock for the rest of the transaction. Payment, late
 * discount, undo and return each read what is open and then write against it;
 * without the lock two tabs could both see 50 open and both take it.
 */
export async function lockInvoice(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${id} FOR UPDATE`;
}

// ===========================================================================
// Late discounts (#21). A sale invoice is issued at 1000; when the customer
// comes to pay, the seller lets them off 50. The invoice keeps its total and
// its paper; an InvoiceDiscount row and a DISCOUNT entry on the credit ledger
// take the 50 off what they owe. Profit drops by it in the INVOICE's month —
// the margin report reads `Invoice.lateDiscount` (see runSalesMargin).
// ===========================================================================

export async function giveDiscount(input: DiscountInput) {
  await enforce("invoices:discount");
  const user = await getCurrentUser();
  return prisma.$transaction((tx) => giveDiscountTx(tx, input, user?.id ?? null));
}

async function giveDiscountTx(
  tx: Prisma.TransactionClient,
  input: DiscountInput,
  userId: string | null,
) {
  await enforce("invoices:discount");
  await lockInvoice(tx, input.invoiceId);
  const invoice = await tx.invoice.findUnique({
    where: { id: input.invoiceId },
    select: {
      id: true,
      ref: true,
      number: true,
      type: true,
      direction: true,
      status: true,
      currency: true,
      exchangeRate: true,
      usdRate: true,
      customerId: true,
      total: true,
      paidAmount: true,
      lateDiscount: true,
      lateDiscountBase: true,
      creditNotes: { select: { status: true, total: true, refundedAmount: true } },
    },
  });
  if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
  if (
    invoice.type !== "INVOICE" ||
    invoice.direction !== "SALE" ||
    (invoice.status !== "VALIDATED" && invoice.status !== "PARTIALLY_PAID")
  ) {
    throw new InvoiceError("NOT_DISCOUNTABLE");
  }

  const amount = money(dec(input.amount));
  if (amount.lessThanOrEqualTo(0)) throw new InvoiceError("OVER_DISCOUNT");
  if (amount.greaterThan(invoiceRemaining(invoice))) throw new InvoiceError("OVER_DISCOUNT");

  const date = input.date ? new Date(input.date) : new Date();
  const label = invoice.number ?? invoice.ref;
  // The invoice's own rate: no cash moved, so there is no rate of the day and
  // nothing to gain or lose on exchange.
  const entry = await postCreditEntry(tx, {
    counterpartyId: invoice.customerId,
    currency: invoice.currency,
    direction: "RECEIVABLE",
    type: "DISCOUNT",
    amountDelta: amount.negated(),
    sourceType: "INVOICE",
    sourceId: invoice.id,
    valueDate: date,
    description: input.note ? `Discount on ${label} — ${input.note}` : `Discount on ${label}`,
    userId,
    exchangeRate: invoice.exchangeRate,
  });

  const amountBase = money(amount.times(invoice.exchangeRate));
  const discount = await tx.invoiceDiscount.create({
    data: {
      invoiceId: invoice.id,
      amount,
      amountBase,
      usdRate: invoice.usdRate,
      amountUsd: toUsd(amountBase, invoice.usdRate),
      pct: input.pct ? dec(input.pct) : null,
      date,
      note: input.note || null,
      userId,
      creditEntryId: entry.id,
    },
  });

  const lateDiscount = invoice.lateDiscount.plus(amount);
  const lateDiscountBase = invoice.lateDiscountBase.plus(amountBase);
  await tx.invoice.update({
    where: { id: invoice.id },
    data: {
      lateDiscount,
      lateDiscountBase,
      lateDiscountUsd: toUsd(lateDiscountBase, invoice.usdRate),
      status: settledStatus({ ...invoice, lateDiscount }),
    },
  });
  await postSource(tx, "INVOICE_DISCOUNT", discount.id, { createdById: userId });
  return discount;
}

/**
 * Undoes a late discount: the row is stamped, never deleted, and the ledger
 * gets the reversing entry, so the statement shows the discount and its undoing
 * side by side.
 *
 * Refused once a return has been made since: that return was scaled down by
 * this discount (see `discountShareOf`), and putting the discount back would
 * leave the customer owing on goods they returned.
 */
export async function undoDiscount(id: string) {
  await enforce("invoices:discount");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const found = await tx.invoiceDiscount.findUnique({
      where: { id },
      select: { invoiceId: true },
    });
    if (!found) throw new InvoiceError("DISCOUNT_NOT_FOUND");
    await lockInvoice(tx, found.invoiceId);

    const discount = await tx.invoiceDiscount.findUniqueOrThrow({ where: { id } });
    if (discount.cancelledAt) throw new InvoiceError("DISCOUNT_ALREADY_UNDONE");
    const invoice = await tx.invoice.findUniqueOrThrow({
      where: { id: discount.invoiceId },
      select: {
        id: true,
        ref: true,
        number: true,
        currency: true,
        exchangeRate: true,
        usdRate: true,
        customerId: true,
        total: true,
        paidAmount: true,
        lateDiscount: true,
        lateDiscountBase: true,
        creditNotes: {
          select: { status: true, total: true, refundedAmount: true, lateDiscount: true },
        },
      },
    });
    if (invoice.creditNotes.some((c) => c.status === "VALIDATED" && c.lateDiscount.greaterThan(0))) {
      throw new InvoiceError("DISCOUNT_USED_BY_RETURN");
    }

    const reversal = await postCreditEntry(tx, {
      counterpartyId: invoice.customerId,
      currency: invoice.currency,
      direction: "RECEIVABLE",
      type: "DISCOUNT",
      amountDelta: discount.amount,
      sourceType: "INVOICE",
      sourceId: invoice.id,
      reversalOfId: discount.creditEntryId,
      description: `Discount undone on ${invoice.number ?? invoice.ref}`,
      userId: user?.id ?? null,
      exchangeRate: invoice.exchangeRate,
    });

    await tx.invoiceDiscount.update({
      where: { id },
      data: { cancelledAt: new Date(), cancelledBy: user?.id ?? null, reversalEntryId: reversal.id },
    });
    const lateDiscount = invoice.lateDiscount.minus(discount.amount);
    const lateDiscountBase = invoice.lateDiscountBase.minus(discount.amountBase);
    await tx.invoice.update({
      where: { id: invoice.id },
      data: {
        lateDiscount,
        lateDiscountBase,
        lateDiscountUsd: toUsd(lateDiscountBase, invoice.usdRate),
        status: settledStatus({ ...invoice, lateDiscount }),
      },
    });
    await unpostSource(tx, "INVOICE_DISCOUNT", id, {
      date: reversal.valueDate,
      reason: "Discount undone",
      createdById: user?.id ?? null,
    });
    return invoice.id;
  });
}
