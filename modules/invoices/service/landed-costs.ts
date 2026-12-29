import "server-only";
import { postSource, refuseDateIntoClosedMonth, repostSource, unpostSource } from "@/lib/ledger/shadow";
import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { decimalToString } from "@/lib/format";
import { enforce } from "@/lib/rbac/enforce";
import { nextRef } from "@/lib/sequence";
import { dealRates } from "@/lib/deal-rate";
import { getMainCurrency } from "@/lib/fx";
import { invertRate, mainValue, perMainOf } from "@/lib/measure";
import { getCurrentUser } from "@/lib/rbac/session";
import { postTransaction, postCreditEntry } from "@/modules/banking/service";
import { deleteAttachmentsFor, removeStoredFiles } from "@/modules/attachments/service";
import type { LandedCostInput, LandedCostPaymentInput } from "../schema";
import { contains, searchWhere } from "@/lib/search";
import { landedRateMain, receiptUnitMain } from "@/lib/cost-usd";
import { landedShareMain } from "@/lib/ledger/rules/purchases";
import { receivableOf } from "@/lib/purchase-cost";
import { splitLateLanded, type LateProduct } from "@/lib/landed-late";
import { InvoiceError, ONE, ZERO, dec, money } from "./shared";
import { lockInvoice } from "./sales";
import { lockRows } from "@/lib/lock";


// ===========================================================================
// Landed costs (تكاليف الاستيراد) — freight, customs, clearing, the truck.
//
// Raised against a VALIDATED vendor invoice, normally BEFORE the goods are
// received: the extra costs are then already known when a receipt runs, so the
// uplifted cost goes straight into the moving weighted average on the first
// pass. `receivePurchaseOrder` refuses to receive against a PO with no
// validated invoice, so there is always a document to raise them against.
//
// A cost created, edited or deleted AFTER a receipt (books 3d) is still allowed.
// It writes a LandedCostAdjustment (`applyLateLanded`): the signed change,
// split between the received units still on hand — which raise the product's
// average — and those already sold, which go to cost of goods sold. Only
// the cost moves; receipts and past margins are untouched.
//
// Allocation is ONE invoice-wide multiplier, applied to every product alike:
//
//               invoice net + landed total
//     rate  =  ────────────────────────────
//                     invoice net
//
// so a 5,000 shipment carrying 1,000 of costs gives 1.2, and a part that cost
// 50 lands at 60. Deliberately NOT weight- or quantity-based: the multiplier is
// value-proportional by construction, which is the one basis that needs no data
// the catalog might be missing.
//
// The base is the invoice's NET (`subtotal`, pre-tax), not its grand total,
// because the figure being multiplied — a PO line's net unit price — is also
// pre-tax. Using the taxed total would make rate × Σ(net) miss the target.
// ===========================================================================

// Whether any goods on the invoice's order have been received (a VALIDATED
// receipt). From then on a landed-cost change is written as an adjustment.
async function orderReceived(tx: Prisma.TransactionClient, invoiceId: string): Promise<boolean> {
  const invoice = await tx.invoice.findUnique({
    where: { id: invoiceId },
    select: { orderId: true },
  });
  if (!invoice?.orderId) return false;
  const received = await tx.receipt.count({
    where: { orderId: invoice.orderId, status: "VALIDATED" },
  });
  return received > 0;
}

// Shared guard for every write: the invoice must be a PURCHASE invoice that has
// been validated (costs belong to a real, agreed purchase).
async function assertLandedCostWritable(tx: Prisma.TransactionClient, invoiceId: string) {
  const invoice = await tx.invoice.findUnique({
    where: { id: invoiceId },
    select: { direction: true, type: true, status: true, currency: true, subtotalMain: true },
  });
  if (!invoice || invoice.direction !== "PURCHASE" || invoice.type !== "INVOICE")
    throw new InvoiceError("INVOICE_NOT_FOUND");
  if (invoice.status === "DRAFT" || invoice.status === "CANCELLED")
    throw new InvoiceError("INVOICE_NOT_VALIDATED");
  return invoice;
}

// Books 3d, Decision 7: a change after a receipt is a USD delta, so every
// figure it is computed from must be known. Before a receipt nothing is needed.
function sumMainOrRefuse(
  subtotalMain: Prisma.Decimal | null,
  lines: { amountMain: Prisma.Decimal | null }[],
): Prisma.Decimal {
  if (subtotalMain == null || lines.some((l) => l.amountMain == null))
    throw new InvoiceError("LANDED_COST_NO_USD");
  return lines.reduce((s, l) => s.plus(l.amountMain!), ZERO);
}

/**
 * Books 3d: writes the LandedCostAdjustment for a landed-cost change made after
 * goods on the order were received, and posts it. Returns the adjustment id, or
 * null when nothing was received yet or the delta is 0.
 *
 * Per product on the order: R = received so far (all VALIDATED receipts), S =
 * stock today (all warehouses), n = the PO line's net unit in USD. The split
 * itself is `splitLateLanded`. `Product.costPriceMain` takes the new average for
 * every line whose stock share is not 0. The rows are written once, never
 * updated.
 */
export async function applyLateLanded(
  tx: Prisma.TransactionClient,
  a: {
    invoiceId: string;
    landedCostId: string | null;
    kind: "CREATE" | "EDIT" | "DELETE";
    deltaMain: Prisma.Decimal;
    userId: string | null;
  },
): Promise<string | null> {
  if (a.deltaMain.isZero()) return null;
  const invoice = await tx.invoice.findUnique({
    where: { id: a.invoiceId },
    select: { orderId: true, rateToMain: true, subtotalMain: true },
  });
  if (!invoice?.orderId) return null;
  const order = await tx.order.findUnique({
    where: { id: invoice.orderId },
    include: { lines: true, receipts: { where: { status: "VALIDATED" }, include: { lines: true } } },
  });
  if (!order || order.receipts.length === 0) return null;
  if (invoice.subtotalMain == null) throw new InvoiceError("LANDED_COST_NO_USD");

  const receivable = receivableOf(order.lines, order.receipts, order.discountPct);
  const received = [...receivable].filter(([, r]) => r.received.greaterThan(0));
  const productIds = received.map(([productId]) => productId);
  await lockRows(tx, "Product", productIds);
  const [stockRows, products] = await Promise.all([
    tx.stockLevel.groupBy({
      by: ["productId"],
      where: { productId: { in: productIds } },
      _sum: { quantity: true },
    }),
    tx.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, costPriceMain: true },
    }),
  ]);
  const stockOf = new Map(stockRows.map((r) => [r.productId, r._sum.quantity ?? ZERO]));
  const costMainOf = new Map(products.map((p) => [p.id, p.costPriceMain]));

  const lateProducts: LateProduct[] = received.map(([productId, r]) => {
    const netUnitMain = receiptUnitMain(r.unitCost, invoice.rateToMain, ONE);
    if (netUnitMain == null) throw new InvoiceError("LANDED_COST_NO_USD");
    return {
      productId,
      received: r.received,
      stock: stockOf.get(productId) ?? ZERO,
      netUnitMain,
      costPriceMain: costMainOf.get(productId) ?? null,
    };
  });
  const fullyReceived = [...receivable.values()].every((r) => r.remaining.lessThanOrEqualTo(0));
  const split = splitLateLanded({
    deltaMain: a.deltaMain,
    subtotalMain: invoice.subtotalMain,
    products: lateProducts,
    fullyReceived,
  });

  const adjustment = await tx.landedCostAdjustment.create({
    data: {
      invoiceId: a.invoiceId,
      landedCostId: a.landedCostId,
      kind: a.kind,
      deltaMain: a.deltaMain,
      transitMain: split.transitMain,
      remainderMain: split.remainderMain,
      date: new Date(),
      userId: a.userId,
      lines: { create: split.lines },
    },
  });
  for (const l of split.lines) {
    if (l.stockMain.isZero()) continue;
    await tx.product.update({ where: { id: l.productId }, data: { costPriceMain: l.avgAfterMain } });
  }
  await postSource(tx, "LANDED_COST_ADJUSTMENT", adjustment.id, { createdById: a.userId });
  return adjustment.id;
}

// What each submitted row is worth in the main currency, at the rate typed on it.
// Any other currency MUST carry a real `perMain` ("1 USD = 7 LYD"): a silent 1
// would record a 1,500 LYD customs bill as $1,500.
function convertLandedLines(input: LandedCostInput, main: Currency) {
  return input.lines.map((l) => {
    const currency = l.currency as Currency;
    const amount = money(dec(l.amount));
    const rateToMain = currency === main ? ONE : invertRate(typedPerMain(l.perMain));
    return {
      label: l.label,
      categoryId: l.categoryId,
      amount,
      currency,
      rateToMain,
      amountMain: mainValue(amount, rateToMain),
    };
  });
}

/** "1 main = N of this", or "" when the rate is unknown. */
const perMainText = (rateToMain: Prisma.Decimal | null | undefined) =>
  decimalToString(rateToMain ? perMainOf(rateToMain) : null);

function typedPerMain(typed: string | undefined): Prisma.Decimal {
  if (!typed || !/^\d+(\.\d+)?$/.test(typed) || Number(typed) <= 0) throw new InvoiceError("RATE_REQUIRED");
  return dec(typed);
}

export async function createLandedCost(input: LandedCostInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  const main = await getMainCurrency();
  return prisma.$transaction(async (tx) => {
    // The invoice lock serialises every landed-cost write and receipt on this
    // purchase: two saves can't both read the same old sum and each write an
    // adjustment, and a receipt can't miss a cost created alongside it.
    await lockInvoice(tx, input.invoiceId);
    const invoice = await assertLandedCostWritable(tx, input.invoiceId);
    // Decision 2: once goods are received, a new cost is dated today whatever
    // date was sent.
    const received = await orderReceived(tx, input.invoiceId);
    const date = received ? new Date() : input.date ? new Date(input.date) : new Date();
    const lines = convertLandedLines(input, main);
    const deltaMain = received ? sumMainOrRefuse(invoice.subtotalMain, lines) : ZERO;

    const ref = await nextRef(tx, "landed-cost");
    const created = await tx.landedCost.create({
      data: {
        ref,
        invoiceId: input.invoiceId,
        containerNo: input.containerNo ?? null,
        note: input.note ?? null,
        date: received || input.date ? date : undefined,
        userId: user?.id ?? null,
        lines: { create: lines },
      },
    });
    await postSource(tx, "LANDED_COST", created.id, { createdById: user?.id ?? null });
    if (received) {
      await applyLateLanded(tx, {
        invoiceId: input.invoiceId,
        landedCostId: created.id,
        kind: "CREATE",
        deltaMain,
        userId: user?.id ?? null,
      });
    }
    return created;
  });
}

// Wholesale line replacement, same reasoning as the draft-edit screens: nothing
// downstream points at a LandedCostLine while nothing has been paid, so identity
// buys nothing and a replace can't drift from what was submitted.
//
// After a receipt (books 3d) the edit keeps the document's date and writes an
// adjustment for the USD difference between the new lines and the old.
//
// Once ANY payment exists the replacement is refused outright, because payments
// now name the line they settled. Dropping and recreating the lines would either
// orphan that link or silently move a dollar freight payment onto whatever cost
// happened to take its place. This is stricter than before — the old code let
// you edit a partially-paid document, back when payments only knew the document.
// The correction for a paid document is the same as it always was for deletion:
// there isn't one here, because reversing bank movements is banking's job.
export async function updateLandedCost(id: string, input: LandedCostInput) {
  await enforce("invoices:update");
  const main = await getMainCurrency();
  return prisma.$transaction(async (tx) => {
    // Lock the invoice before reading the document (see createLandedCost).
    // A landed cost never changes invoice, so reading its id first is safe.
    const owner = await tx.landedCost.findUnique({ where: { id }, select: { invoiceId: true } });
    if (!owner) throw new InvoiceError("LANDED_COST_NOT_FOUND");
    await lockInvoice(tx, owner.invoiceId);
    const existing = await tx.landedCost.findUnique({
      where: { id },
      select: { invoiceId: true, date: true, lines: { select: { amountMain: true, paidAmount: true } } },
    });
    if (!existing) throw new InvoiceError("LANDED_COST_NOT_FOUND");
    const invoice = await assertLandedCostWritable(tx, existing.invoiceId);
    if (existing.lines.some((l) => l.paidAmount.greaterThan(0))) throw new InvoiceError("LANDED_COST_PAID");
    // Decision 2: after a receipt the document keeps its date; a different
    // `input.date` is ignored.
    const received = await orderReceived(tx, existing.invoiceId);
    const newDate = !received && input.date ? new Date(input.date) : null;
    // A new date in a closed month is refused, like a new landed cost dated there.
    if (newDate) await refuseDateIntoClosedMonth(tx, existing.date, newDate);

    const lines = convertLandedLines(input, main);
    const deltaMain = received
      ? sumMainOrRefuse(invoice.subtotalMain, lines).minus(sumMainOrRefuse(invoice.subtotalMain, existing.lines))
      : ZERO;

    await tx.landedCostLine.deleteMany({ where: { landedCostId: id } });
    const updated = await tx.landedCost.update({
      where: { id },
      data: {
        containerNo: input.containerNo ?? null,
        note: input.note ?? null,
        date: newDate ?? undefined,
        lines: { create: lines },
      },
    });
    const userId = (await getCurrentUser())?.id ?? null;
    // 2b Decision 10: reverse the entry as it stood, then post the new figures.
    await repostSource(tx, "LANDED_COST", id, {
      date: existing.date,
      reason: "Landed cost edited",
      createdById: userId,
    });
    if (received) {
      await applyLateLanded(tx, { invoiceId: existing.invoiceId, landedCostId: id, kind: "EDIT", deltaMain, userId });
    }
    return updated;
  });
}

// Paid/partial/unpaid follows from the lines, each in its own currency, and is
// never set by hand.
function statusFor(lines: { amount: Prisma.Decimal; paidAmount: Prisma.Decimal }[]) {
  if (lines.every((l) => l.paidAmount.greaterThanOrEqualTo(l.amount))) return "PAID" as const;
  return lines.some((l) => l.paidAmount.greaterThan(0)) ? ("PARTIAL" as const) : ("UNPAID" as const);
}

// Deletable only while untouched by cash. A paid document is deleted by first
// reversing its payments, which the banking ledger has no notion of — so it
// simply can't be, and the correction is a 0-amount edit. After a receipt the
// delete writes a negative adjustment, which keeps the invoice and outlives the
// document (its `landedCostId` becomes null).
export async function deleteLandedCost(id: string) {
  await enforce("invoices:update");
  const orphaned = await prisma.$transaction(async (tx) => {
    // Lock the invoice before reading the document (see createLandedCost).
    // A landed cost never changes invoice, so reading its id first is safe.
    const owner = await tx.landedCost.findUnique({ where: { id }, select: { invoiceId: true } });
    if (!owner) throw new InvoiceError("LANDED_COST_NOT_FOUND");
    await lockInvoice(tx, owner.invoiceId);
    const existing = await tx.landedCost.findUnique({
      where: { id },
      select: { invoiceId: true, date: true, lines: { select: { amountMain: true, paidAmount: true } } },
    });
    if (!existing) throw new InvoiceError("LANDED_COST_NOT_FOUND");
    const invoice = await assertLandedCostWritable(tx, existing.invoiceId);
    if (existing.lines.some((l) => l.paidAmount.greaterThan(0))) throw new InvoiceError("LANDED_COST_PAID");
    const received = await orderReceived(tx, existing.invoiceId);
    const deltaMain = received ? sumMainOrRefuse(invoice.subtotalMain, existing.lines).negated() : ZERO;
    const userId = (await getCurrentUser())?.id ?? null;
    await unpostSource(tx, "LANDED_COST", id, {
      date: existing.date,
      reason: "Landed cost deleted",
      createdById: userId,
    });
    // Written before the delete, so it names the document until the delete
    // sets its `landedCostId` to null.
    if (received) {
      await applyLateLanded(tx, { invoiceId: existing.invoiceId, landedCostId: id, kind: "DELETE", deltaMain, userId });
    }
    // The shipment's document folder — customs declaration, bill of lading —
    // goes with it. See the note in deleteExpense for why this is explicit.
    const orphaned = await deleteAttachmentsFor(tx, "LandedCost", id);
    await tx.landedCost.delete({ where: { id } });
    return orphaned;
  });
  await removeStoredFiles(orphaned);
}

// Pay a landed-cost document, ONE COST AT A TIME. A shipment's costs are not a
// single bill: the sea freight is invoiced in dollars by the shipping line, the
// customs duty in dinars by the authority, and the clearing agent is as often as
// not paid by the vendor on our behalf. Settling the document as one lump — what
// this used to do — could express none of that, and forced every payment through
// one currency even when the money left a dollar account as dollars.
//
// So each settlement names its line, its amount IN THAT LINE'S CURRENCY, and how
// it was paid:
//
//   CASH    money leaves a bank account, any of them, at the one rate typed
//           for this payment (lib/deal-rate.ts).
//   VENDOR  no cash moves. The vendor fronted it, so the amount goes onto their
//           آجل balance as an ACCRUED payable — a real debt we now owe them,
//           settled later through the ordinary vendor-payment route.
//
// The rate typed here is what THIS payment was worth, and nothing more. The
// line keeps the rate it was entered at, because that is already inside the
// product's cost and the profit of every sale since; when the two differ, the
// gap is exchange gain/loss, not a new cost. So the document's paid figure is
// each line's share of its booked value, and a cost paid in full reads as paid.
export async function payLandedCost(input: LandedCostPaymentInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  const valueDate = input.date ? new Date(input.date) : null;

  return prisma.$transaction(async (tx) => {
    // The same lock an edit or a delete of these costs takes.
    const owner = await tx.landedCost.findUnique({ where: { id: input.landedCostId }, select: { invoiceId: true } });
    if (owner) await lockInvoice(tx, owner.invoiceId);
    const doc = await tx.landedCost.findUnique({
      where: { id: input.landedCostId },
      select: {
        id: true,
        ref: true,
        invoice: { select: { customerId: true } },
        lines: {
          select: {
            id: true,
            label: true,
            amount: true,
            currency: true,
            rateToMain: true,
            paidAmount: true,
          },
        },
      },
    });
    if (!doc) throw new InvoiceError("LANDED_COST_NOT_FOUND");

    const lineById = new Map(doc.lines.map((l) => [l.id, l]));
    // Two settlements against one line in a single submission would each be
    // checked against the same stale `paidAmount` and could jointly overshoot.
    const seen = new Set<string>();
    const paidOf = new Map(doc.lines.map((l) => [l.id, l.paidAmount]));
    // The cash rows this payment wrote, so the bank slip can be attached to each.
    const cashTxnIds: string[] = [];

    for (const s of input.settlements) {
      const line = lineById.get(s.landedCostLineId);
      if (!line) throw new InvoiceError("LANDED_COST_LINE_NOT_FOUND");
      if (seen.has(line.id)) throw new InvoiceError("DUPLICATE_LINE");
      seen.add(line.id);

      // In the LINE's currency throughout — what the user typed is what the
      // shipping line invoiced.
      const amount = money(dec(s.amount));
      const lineRemaining = line.amount.minus(line.paidAmount);
      if (amount.greaterThan(lineRemaining)) throw new InvoiceError("OVER_PAYMENT");

      const label = `${doc.ref} · ${line.label}`;

      let cashTxnId: string | null = null;
      let creditEntryId: string | null = null;
      // What this payment was worth, which may not be what the cost was entered at.
      let paidRate: Prisma.Decimal | null;

      if (s.method === "CASH") {
        if (!s.accountId) throw new InvoiceError("ACCOUNT_NOT_FOUND");
        const account = await tx.bankAccount.findUnique({
          where: { id: s.accountId },
          select: { currency: true },
        });
        if (!account) throw new InvoiceError("ACCOUNT_NOT_FOUND");
        const deal = await dealRates(tx, {
          currency: line.currency,
          accountCurrency: account.currency,
          rate: s.rate,
          date: valueDate ?? new Date(),
        });
        const txn = await postTransaction(tx, {
          accountId: s.accountId,
          type: "LANDED_COST",
          amountDelta: deal.inAccount(amount).negated(),
          rateToMain: deal.cash,
          sourceType: "LANDED_COST",
          sourceId: doc.id,
          valueDate,
          description:
            input.note ??
            (deal.crosses
              ? `${label} · ${amount.toString()} ${line.currency} @ ${deal.toAccount.toDecimalPlaces(6).toString()}`
              : label),
          externalRef: input.externalRef ?? null,
          userId: user?.id ?? null,
        });
        cashTxnId = txn.id;
        cashTxnIds.push(txn.id);
        paidRate = deal.record;
      } else {
        // VENDOR: the obligation moves rather than being discharged. It lands on
        // the vendor of the invoice these costs belong to, in the LINE's
        // currency — they paid the shipper in dollars, so we owe them dollars.
        if (!doc.invoice.customerId) throw new InvoiceError("VENDOR_REQUIRED");
        const entry = await postCreditEntry(tx, {
          counterpartyId: doc.invoice.customerId,
          currency: line.currency,
          direction: "PAYABLE",
          type: "ACCRUED",
          amountDelta: amount,
          sourceType: "LANDED_COST",
          sourceId: doc.id,
          valueDate,
          description: input.note ?? label,
          userId: user?.id ?? null,
        });
        creditEntryId = entry.id;
        paidRate = entry.rateToMain;
      }

      const lcp = await tx.landedCostPayment.create({
        data: {
          landedCostId: doc.id,
          landedCostLineId: line.id,
          cashTxnId,
          creditEntryId,
          lineAmount: amount,
          lineCurrency: line.currency,
          rateToMain: paidRate,
          amountMain: mainValue(amount, paidRate),
        },
      });
      await postSource(tx, "LANDED_COST_PAYMENT", lcp.id, { createdById: user?.id ?? null });

      const paidAmount = line.paidAmount.plus(amount);
      paidOf.set(line.id, paidAmount);
      await tx.landedCostLine.update({ where: { id: line.id }, data: { paidAmount } });
    }

    const updated = await tx.landedCost.update({
      where: { id: doc.id },
      data: { status: statusFor(doc.lines.map((l) => ({ amount: l.amount, paidAmount: paidOf.get(l.id)! }))) },
    });
    return { ...updated, cashTxnIds };
  });
}

// Everything the invoice detail page needs to show about landed costs: the
// documents, and the multiplier they add up to. Decimals → strings at the edge.
export type LandedCostLineRow = {
  id: string;
  label: string;
  categoryId: string;
  categoryName: string;
  /** What was quoted, in `currency`. */
  amount: string;
  currency: Currency;
  /** The rate as people read it: this many `currency` to one dollar. "" when unknown. */
  perMain: string;
  /** What the cost is worth in dollars, at that rate. "" when unknown. */
  amountMain: string;
  /** Settled so far, in THIS line's currency. */
  paidAmount: string;
  /** Still owed on this cost, in THIS line's currency. */
  remaining: string;
};

export type LandedCostRow = {
  id: string;
  ref: string;
  containerNo: string | null;
  note: string | null;
  status: "UNPAID" | "PARTIAL" | "PAID";
  /** All three in the main currency, summed from the lines. "" when a line has no known value. */
  total: string;
  paidAmount: string;
  remaining: string;
  date: Date;
  lines: LandedCostLineRow[];
};

export type LandedCostSummary = {
  rows: LandedCostRow[];
  total: string; // Σ of the documents, in the main currency; "" when one is unknown
  rate: string; // the multiplier itself, e.g. "1.2"; "" when unknown
  /** Goods on the order have been received: changes now write adjustments. */
  received: boolean;
  /** What `total` is in, so the UI can label it without asking again. */
  mainCurrency: Currency;
  /** The invoice's own currency, for the "quoted in" side of the breakdown. */
  invoiceCurrency: Currency;
};

const landedCostInclude = {
  lines: { include: { category: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.LandedCostInclude;

/**
 * A document's figures in dollars. Paid is the share of each line's booked value
 * its payments cleared — the same curve the journal uses — so paid + remaining
 * is always the total, whatever the rate was on the day money moved.
 */
function usdTotals(
  lines: { amount: Prisma.Decimal; paidAmount: Prisma.Decimal; amountMain: Prisma.Decimal | null }[],
): { total: Prisma.Decimal; paid: Prisma.Decimal } | null {
  let total = ZERO;
  let paid = ZERO;
  for (const l of lines) {
    if (l.amountMain == null) return null;
    total = total.plus(l.amountMain);
    paid = paid.plus(
      landedShareMain({ lineAmount: l.amount, lineAmountMain: l.amountMain, paidBefore: ZERO, paying: l.paidAmount }),
    );
  }
  return { total, paid };
}

function toLandedCostRow(
  c: Prisma.LandedCostGetPayload<{ include: typeof landedCostInclude }>,
): LandedCostRow {
  const usd = usdTotals(c.lines);
  return {
    id: c.id,
    ref: c.ref,
    containerNo: c.containerNo,
    note: c.note,
    status: c.status,
    total: decimalToString(usd?.total),
    paidAmount: decimalToString(usd?.paid),
    remaining: decimalToString(usd?.total.minus(usd.paid)),
    date: c.date,
    lines: c.lines.map((l) => ({
      id: l.id,
      label: l.label,
      categoryId: l.categoryId,
      categoryName: l.category.name,
      amount: decimalToString(l.amount),
      currency: l.currency,
      perMain: perMainText(l.rateToMain),
      amountMain: decimalToString(l.amountMain),
      paidAmount: decimalToString(l.paidAmount),
      remaining: decimalToString(l.amount.minus(l.paidAmount)),
    })),
  };
}

export async function getLandedCosts(invoiceId: string): Promise<LandedCostSummary | null> {
  await enforce("invoices:read");
  const [invoice, main] = await Promise.all([
    prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: { currency: true, direction: true, subtotalMain: true },
    }),
    getMainCurrency(),
  ]);
  if (!invoice || invoice.direction !== "PURCHASE") return null;

  const [rows, received] = await Promise.all([
    prisma.landedCost.findMany({
      where: { invoiceId },
      include: landedCostInclude,
      orderBy: { createdAt: "asc" },
    }),
    orderReceived(prisma, invoiceId),
  ]);

  const lines = rows.flatMap((r) => r.lines);
  const rate = landedRateMain(invoice.subtotalMain, lines.map((l) => l.amountMain));
  return {
    rows: rows.map(toLandedCostRow),
    total: decimalToString(usdTotals(lines)?.total),
    rate: decimalToString(rate),
    received,
    mainCurrency: main,
    invoiceCurrency: invoice.currency,
  };
}

// The shared ExpenseCategory vocabulary, for the cost-row dropdown. Read through
// this module's own permission rather than banking's `listExpenseCategories` —
// filling in a shipment's freight shouldn't require access to the ledger.
export async function listCostCategoryOptions() {
  await enforce("invoices:read");
  return prisma.expenseCategory.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, nameEn: true },
  });
}

// ---------------------------------------------------------------------------
// The landed-cost FRONT DOOR (spec §3.5.8).
//
// Until Phase 3.5 the only routes were `.../[id]/landed-costs/new` and
// `.../[costId]/edit`: you could create one and edit one but never simply look
// at one, and the only query was scoped to a single invoice. It was built as a
// sub-form and never promoted, which made it the one document in the app you
// could not find unless you already knew which invoice it was buried under.
//
// The list is only honestly SUMMABLE because of §3.5.4 — every document's total
// is in one currency, so "we spent $48,000 on freight and customs this year" is
// a question with an answer.
// ---------------------------------------------------------------------------

export type LandedCostListRow = LandedCostRow & {
  invoiceId: string;
  /** The vendor's own bill number when recorded, else our internal ref. */
  invoiceRef: string;
  vendorId: string;
  vendorName: string;
  lineCount: number;
};

export async function listLandedCosts(
  params: ListParams & {
    status?: ("UNPAID" | "PARTIAL" | "PAID")[];
    vendorId?: string;
    dateFrom?: Date;
    dateTo?: Date;
  },
) {
  await enforce("invoices:read");
  const where: Prisma.LandedCostWhereInput = {};
  if (params.status?.length) where.status = { in: params.status };
  if (params.vendorId) where.invoice = { customerId: params.vendorId };
  if (params.dateFrom || params.dateTo) {
    where.date = {
      ...(params.dateFrom && { gte: params.dateFrom }),
      ...(params.dateTo && { lte: params.dateTo }),
    };
  }
  const search = searchWhere(params.q, (t) => [
    { ref: contains(t) },
    // Container number is how a shipment is actually found months later —
    // nobody remembers the LC ref, everybody has the حاوية number on the bill.
    { containerNo: contains(t) },
    { invoice: { vendorRef: contains(t) } },
    { invoice: { customer: { name: contains(t) } } },
  ]);
  if (search) where.AND = search.AND;
  const orderBy: Prisma.LandedCostOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { date: "desc" };

  const listInclude = {
    ...landedCostInclude,
    invoice: {
      select: {
        id: true,
        ref: true,
        vendorRef: true,
        customerId: true,
        customer: { select: { name: true } },
      },
    },
  } satisfies Prisma.LandedCostInclude;

  const [raw, total] = await Promise.all([
    params.sort?.field === "total"
      ? pageByTotal(where, params.sort.dir, offset(params), params.pageSize).then(async (ids) => {
          const found = await prisma.landedCost.findMany({ where: { id: { in: ids } }, include: listInclude });
          return found.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
        })
      : prisma.landedCost.findMany({
          where,
          orderBy,
          skip: offset(params),
          take: params.pageSize,
          include: listInclude,
        }),
    prisma.landedCost.count({ where }),
  ]);

  const rows: LandedCostListRow[] = raw.map((c) => ({
    ...toLandedCostRow(c),
    invoiceId: c.invoice.id,
    invoiceRef: c.invoice.vendorRef ?? c.invoice.ref,
    vendorId: c.invoice.customerId,
    vendorName: c.invoice.customer?.name ?? "—",
    lineCount: c.lines.length,
  }));
  return { rows, total };
}

/**
 * One page of ids ordered by dollar total. The total is a sum over lines, which
 * the database cannot order by here, and there is one document per shipment, so
 * reading them all is cheap. Unknown totals go last either way.
 */
async function pageByTotal(
  where: Prisma.LandedCostWhereInput,
  dir: "asc" | "desc",
  skip: number,
  take: number,
): Promise<string[]> {
  const docs = await prisma.landedCost.findMany({
    where,
    select: { id: true, lines: { select: { amount: true, paidAmount: true, amountMain: true } } },
    orderBy: { id: "asc" },
  });
  const totals = docs.map((d) => ({ id: d.id, total: usdTotals(d.lines)?.total ?? null }));
  totals.sort((a, b) => {
    if (a.total === null || b.total === null) return Number(a.total === null) - Number(b.total === null);
    return dir === "asc" ? a.total.comparedTo(b.total) : b.total.comparedTo(a.total);
  });
  return totals.slice(skip, skip + take).map((d) => d.id);
}

/** Vendors that actually have landed costs — the filter's option set. */
export async function listLandedCostVendorOptions() {
  await enforce("invoices:read");
  const rows = await prisma.thirdParty.findMany({
    where: { invoices: { some: { landedCosts: { some: {} } } } },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  return rows;
}

/**
 * One document, for the edit screen and for its own detail page.
 *
 * Carries the links BACK to the invoice and the vendor — the direction that did
 * not exist before Phase 3.5 and the one you need when you are looking at a list
 * of shipments asking "which purchase was this?".
 */
export async function getLandedCost(id: string) {
  await enforce("invoices:read");
  const [doc, main] = await Promise.all([
    prisma.landedCost.findUnique({
      where: { id },
      include: {
        ...landedCostInclude,
        payments: {
          orderBy: { createdAt: "asc" },
          include: {
            landedCostLine: { select: { label: true } },
            cashTxn: {
              select: {
                id: true,
                // The voucher this went out under, and the bank's or the
                // cheque's own number — the only handles anyone has on a
                // payment once the paper leaves the building.
                ref: true,
                externalRef: true,
                valueDate: true,
                amountDelta: true,
                account: { select: { id: true, name: true, nameEn: true, currency: true } },
              },
            },
            // The other half: a cost the vendor fronted moved onto their آجل
            // instead of out of an account, so there is no cash row to read.
            creditEntry: {
              select: {
                id: true,
                valueDate: true,
                amountDelta: true,
                currency: true,
                counterparty: { select: { id: true, name: true } },
              },
            },
          },
        },
        invoice: {
          select: {
            id: true,
            ref: true,
            vendorRef: true,
            currency: true,
            subtotal: true,
            subtotalMain: true,
            customerId: true,
            customer: { select: { name: true } },
          },
        },
        adjustments: {
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          include: { lines: { include: { product: { select: { label: true } } } } },
        },
      },
    }),
    getMainCurrency(),
  ]);
  if (!doc) return null;
  const received = await orderReceived(prisma, doc.invoiceId);

  // What each payment cleared of its cost's booked dollars, in the order they
  // were made, so the payments add up to the paid figure above them.
  const lineById = new Map(doc.lines.map((l) => [l.id, l]));
  const paidBefore = new Map<string, Prisma.Decimal>();
  const clearedMain = (p: (typeof doc.payments)[number]) => {
    const line = p.landedCostLineId ? lineById.get(p.landedCostLineId) : undefined;
    if (!line) return p.amountMain;
    if (line.amountMain == null) return null;
    const before = paidBefore.get(line.id) ?? ZERO;
    paidBefore.set(line.id, before.plus(p.lineAmount));
    return landedShareMain({ lineAmount: line.amount, lineAmountMain: line.amountMain, paidBefore: before, paying: p.lineAmount });
  };

  return {
    ...toLandedCostRow(doc),
    invoiceId: doc.invoiceId,
    invoiceRef: doc.invoice.vendorRef ?? doc.invoice.ref,
    invoiceCurrency: doc.invoice.currency,
    invoiceNetMain: decimalToString(doc.invoice.subtotalMain),
    vendorId: doc.invoice.customerId,
    vendorName: doc.invoice.customer?.name ?? "—",
    mainCurrency: main,
    received,
    // Books 3d: the changes made after goods were received, newest first.
    adjustments: doc.adjustments.map((a) => ({
      id: a.id,
      kind: a.kind,
      date: a.date,
      deltaMain: decimalToString(a.deltaMain),
      lines: a.lines.map((l) => ({
        productId: l.productId,
        productName: l.product.label,
        receivedQty: decimalToString(l.receivedQty),
        onHandQty: decimalToString(l.onHandQty),
        stockMain: decimalToString(l.stockMain),
        cogsMain: decimalToString(l.cogsMain),
      })),
    })),
    // A payment settles ONE cost, either out of an account or onto the vendor's
    // آجل. The shape carries both so the history table can say which — `paidBy`
    // is the discriminator, and the account fields are null on a vendor row.
    payments: doc.payments.map((p) => ({
      id: p.id,
      paidBy: (p.creditEntryId ? "VENDOR" : "CASH") as "CASH" | "VENDOR",
      /** The cost this settled. Null on rows written before payments were line-scoped. */
      lineLabel: p.landedCostLine?.label ?? null,
      /** In dollars — its share of the document's paid figure. */
      amountMain: decimalToString(clearedMain(p)),
      /** In the cost's own currency — what the user actually settled. */
      lineAmount: decimalToString(p.lineAmount),
      lineCurrency: p.lineCurrency,
      /** The cost's own rate, this many of its currency to one dollar. */
      perMain: perMainText(p.landedCostLineId ? lineById.get(p.landedCostLineId)?.rateToMain : p.rateToMain),
      date: p.cashTxn?.valueDate ?? p.creditEntry?.valueDate ?? p.createdAt,
      accountId: p.cashTxn?.account.id ?? null,
      accountName: p.cashTxn?.account.name ?? null,
      accountNameEn: p.cashTxn?.account.nameEn ?? null,
      accountCurrency: p.cashTxn?.account.currency ?? null,
      /** Voucher and hand-recorded reference. Both null on a vendor row — a
          credit entry carries no reference of its own. */
      ref: p.cashTxn?.ref ?? null,
      externalRef: p.cashTxn?.externalRef ?? null,
      /** What left the account, in the account's currency. Null on a vendor row. */
      cashAmount: p.cashTxn ? decimalToString(p.cashTxn.amountDelta.negated()) : null,
      vendorId: p.creditEntry?.counterparty.id ?? null,
      vendorName: p.creditEntry?.counterparty.name ?? null,
    })),
  };
}
