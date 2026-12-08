import "server-only";
import { postSource, refuseDateIntoClosedMonth, repostSource, unpostSource } from "@/lib/ledger/shadow";
import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { decimalToString } from "@/lib/format";
import { enforce } from "@/lib/rbac/enforce";
import { nextRef } from "@/lib/sequence";
import { getBaseCurrency, rateRowOn, resolveRate, toBase } from "@/lib/fx";
import { MEASURE_CURRENCY, measureRate, toUsd } from "@/lib/measure";
import { getCurrentUser } from "@/lib/rbac/session";
import { postTransaction, postCreditEntry } from "@/modules/banking/service";
import { deleteAttachmentsFor, removeStoredFiles } from "@/modules/attachments/service";
import type { LandedCostInput, LandedCostPaymentInput } from "../schema";
import { contains, searchWhere } from "@/lib/search";
import { InvoiceError, ONE, ZERO, dec, money } from "./shared";


// ===========================================================================
// Landed costs (تكاليف الاستيراد) — freight, customs, clearing, the truck.
//
// Raised against a VALIDATED vendor invoice and BEFORE the goods are received.
// That ordering is the whole design: the extra costs are already known when a
// receipt runs, so the uplifted cost goes straight into the moving weighted
// average on the first pass. Nothing is ever re-costed afterwards, and the
// "only the unsold units can absorb it" problem never arises.
//
// Both ends of that window are enforced. This file's guards close it — writable
// only until the first receipt — and `receivePurchaseOrder` opens it, by
// refusing to receive against a PO with no validated invoice. Without that
// second half the window could be skipped entirely: receive first, and the
// costs were locked out before they could ever be entered.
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

// The multiplier in force for an invoice. 1 when nothing has been entered, or
// when the invoice nets to zero (no basis to spread across — a free shipment
// can't take a proportional share of anything).
export async function landedRateOf(
  tx: Prisma.TransactionClient,
  invoiceId: string,
): Promise<Prisma.Decimal> {
  // Both sides in BASE (Phase 3.5). `subtotalBase` and `LandedCost.total` are
  // already base, so the multiplier is base-on-base and dimensionless — it can
  // then be applied to a base unit cost without any further FX step.
  const [invoice, agg] = await Promise.all([
    tx.invoice.findUnique({ where: { id: invoiceId }, select: { subtotalBase: true } }),
    tx.landedCost.aggregate({ where: { invoiceId }, _sum: { total: true } }),
  ]);
  const net = invoice?.subtotalBase ?? ZERO;
  const landed = agg._sum.total ?? ZERO;
  if (net.lessThanOrEqualTo(0) || landed.lessThanOrEqualTo(0)) return ONE;
  // 6dp: the rate multiplies a money figure, so it needs more precision than
  // the money itself or the uplift rounds away on cheap parts.
  return net.plus(landed).dividedBy(net).toDecimalPlaces(6);
}

// Landed costs are editable only until the goods land. Once ANY receipt on the
// order has run, the multiplier is inside `Product.costPriceBase`, inside every
// StockMovement it wrote, and — the reason that actually matters — inside the
// reported margin of every sale already made from that stock. Editing it would
// silently restate closed months. Derived from the receipts, so there is no
// "locked" flag to keep in step.
async function landedCostsLocked(
  tx: Prisma.TransactionClient,
  invoiceId: string,
): Promise<boolean> {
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
// been validated (costs belong to a real, agreed purchase) and whose goods
// haven't landed yet.
async function assertLandedCostWritable(tx: Prisma.TransactionClient, invoiceId: string) {
  const invoice = await tx.invoice.findUnique({
    where: { id: invoiceId },
    select: { direction: true, type: true, status: true, currency: true },
  });
  if (!invoice || invoice.direction !== "PURCHASE" || invoice.type !== "INVOICE")
    throw new InvoiceError("INVOICE_NOT_FOUND");
  if (invoice.status === "DRAFT" || invoice.status === "CANCELLED")
    throw new InvoiceError("INVOICE_NOT_VALIDATED");
  if (await landedCostsLocked(tx, invoiceId)) throw new InvoiceError("LANDED_COST_LOCKED");
  return invoice;
}

// Convert the submitted rows into BASE currency (Phase 3.5 — it used to be the
// invoice's currency, which meant a 1,500 LYD customs bill on a USD invoice was
// converted into dollars only to be converted back later). A row already in base
// converts at 1 regardless of what the form sent; a row in another currency MUST
// carry a real rate — `resolveRate` is the single guard that enforces it, since
// defaulting to 1 would silently record a $1,000 freight bill as 1,000 dinars.
//
// Each row is also measured in USD (lib/measure.ts): a dollar row at its own
// rate, any other at `tableUsdRate`, the table USD rate on the document's date.
function convertLandedLines(
  input: LandedCostInput,
  base: Currency,
  tableUsdRate: Prisma.Decimal | null,
) {
  return input.lines.map((l) => {
    const rate = resolveRate(l.currency as Currency, base, l.exchangeRate);
    const amountBase = toBase(dec(l.amount), rate);
    const usdRate = measureRate(l.currency as Currency, rate, tableUsdRate);
    return {
      label: l.label,
      categoryId: l.categoryId,
      amount: money(dec(l.amount)),
      currency: l.currency as Currency,
      exchangeRate: rate,
      amountBase,
      usdRate,
      amountUsd: toUsd(amountBase, usdRate),
    };
  });
}

export async function createLandedCost(input: LandedCostInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  const base = await getBaseCurrency();
  return prisma.$transaction(async (tx) => {
    await assertLandedCostWritable(tx, input.invoiceId);
    const date = input.date ? new Date(input.date) : new Date();
    const tableUsdRate = (await rateRowOn(MEASURE_CURRENCY, date, tx))?.rate ?? null;
    const lines = convertLandedLines(input, base, tableUsdRate);
    const total = lines.reduce((s, l) => s.plus(l.amountBase), ZERO);

    const ref = await nextRef(tx, "landed-cost");
    const created = await tx.landedCost.create({
      data: {
        ref,
        invoiceId: input.invoiceId,
        containerNo: input.containerNo ?? null,
        note: input.note ?? null,
        total: money(total),
        date: input.date ? new Date(input.date) : undefined,
        userId: user?.id ?? null,
        lines: { create: lines },
      },
    });
    await postSource(tx, "LANDED_COST", created.id, { createdById: user?.id ?? null });
    return created;
  });
}

// Wholesale line replacement, same reasoning as the draft-edit screens: nothing
// downstream points at a LandedCostLine while the goods are still in transit and
// nothing has been paid, so identity buys nothing and a replace can't drift from
// what was submitted.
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
  const base = await getBaseCurrency();
  return prisma.$transaction(async (tx) => {
    const existing = await tx.landedCost.findUnique({
      where: { id },
      select: { invoiceId: true, paidAmount: true, date: true },
    });
    if (!existing) throw new InvoiceError("LANDED_COST_NOT_FOUND");
    await assertLandedCostWritable(tx, existing.invoiceId);
    if (existing.paidAmount.greaterThan(0)) throw new InvoiceError("LANDED_COST_PAID");
    // A new date in a closed month is refused, like a new landed cost dated there.
    if (input.date) await refuseDateIntoClosedMonth(tx, existing.date, new Date(input.date));

    const date = input.date ? new Date(input.date) : existing.date;
    const tableUsdRate = (await rateRowOn(MEASURE_CURRENCY, date, tx))?.rate ?? null;
    const lines = convertLandedLines(input, base, tableUsdRate);
    const total = money(lines.reduce((s, l) => s.plus(l.amountBase), ZERO));
    // Editing down past what's already been paid would leave the document
    // over-settled with no way to express the refund.
    if (total.lessThan(existing.paidAmount)) throw new InvoiceError("OVER_PAYMENT");

    await tx.landedCostLine.deleteMany({ where: { landedCostId: id } });
    const updated = await tx.landedCost.update({
      where: { id },
      data: {
        containerNo: input.containerNo ?? null,
        note: input.note ?? null,
        total,
        status: statusFor(total, existing.paidAmount),
        date: input.date ? new Date(input.date) : undefined,
        lines: { create: lines },
      },
    });
    // 2b Decision 10: reverse the entry as it stood, then post the new figures.
    await repostSource(tx, "LANDED_COST", id, {
      date: existing.date,
      reason: "Landed cost edited",
      createdById: (await getCurrentUser())?.id ?? null,
    });
    return updated;
  });
}

// Paid/partial/unpaid is derived from the two amounts, never set by hand.
function statusFor(total: Prisma.Decimal, paid: Prisma.Decimal) {
  if (paid.lessThanOrEqualTo(0)) return "UNPAID" as const;
  return paid.greaterThanOrEqualTo(total) ? ("PAID" as const) : ("PARTIAL" as const);
}

// Deletable only while untouched by cash and by the warehouse. A paid document
// is deleted by first reversing its payments, which the banking ledger has no
// notion of — so it simply can't be, and the correction is a 0-amount edit.
export async function deleteLandedCost(id: string) {
  await enforce("invoices:update");
  const orphaned = await prisma.$transaction(async (tx) => {
    const existing = await tx.landedCost.findUnique({
      where: { id },
      select: { invoiceId: true, paidAmount: true, date: true },
    });
    if (!existing) throw new InvoiceError("LANDED_COST_NOT_FOUND");
    await assertLandedCostWritable(tx, existing.invoiceId);
    if (existing.paidAmount.greaterThan(0)) throw new InvoiceError("LANDED_COST_PAID");
    await unpostSource(tx, "LANDED_COST", id, {
      date: existing.date,
      reason: "Landed cost deleted",
      createdById: (await getCurrentUser())?.id ?? null,
    });
    // The shipment's document folder — customs declaration, bill of lading —
    // goes with it. See the note in deleteExpense for why this is explicit.
    const orphaned = await deleteAttachmentsFor(tx, "LandedCost", id);
    await tx.landedCost.delete({ where: { id } });
    return orphaned;
  });
  await removeStoredFiles(orphaned);
}

// Which accounts may settle a given cost line. The line carries exactly ONE
// rate — its own currency into base — so those are the only two currencies whose
// conversion is knowable without inventing a number. A dollar freight bill is
// therefore payable from a dollar account (1:1) or from the dinar account (at
// the line's frozen rate), and from nothing else. If it genuinely has to come
// out of the dirham account, the cost belonged in dirhams on the document.
export function accountCurrenciesForLine(lineCurrency: Currency, base: Currency): Currency[] {
  return lineCurrency === base ? [base] : [lineCurrency, base];
}

// Pay a landed-cost document, ONE COST AT A TIME. A shipment's costs are not a
// single bill: the sea freight is invoiced in dollars by the shipping line, the
// customs duty in dinars by the authority, and the clearing agent is as often as
// not paid by the vendor on our behalf. Settling the document as one lump — what
// this used to do — could express none of that, and forced every payment through
// the base currency even when the money left a dollar account as dollars.
//
// So each settlement names its line, its amount IN THAT LINE'S CURRENCY, and how
// it was paid:
//
//   CASH    money leaves a bank account. The account must hold the line's
//           currency or the base currency (see accountCurrenciesForLine).
//   VENDOR  no cash moves. The vendor fronted it, so the amount goes onto their
//           آجل balance as an ACCRUED payable — a real debt we now owe them,
//           settled later through the ordinary vendor-payment route.
//
// There is NO rate parameter anywhere. The line's frozen rate is the only rate
// used, in both legs. That is not a simplification: the rate is already baked
// into `Product.costPriceBase` and into the reported margin of every sale made
// from this stock, so letting a payer pick a different one would silently
// restate closed months. Editing the rate means editing the landed cost, which
// `assertLandedCostWritable` already forbids once the goods have landed.
export async function payLandedCost(input: LandedCostPaymentInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  const base = await getBaseCurrency();
  const valueDate = input.date ? new Date(input.date) : null;

  return prisma.$transaction(async (tx) => {
    const doc = await tx.landedCost.findUnique({
      where: { id: input.landedCostId },
      select: {
        id: true,
        ref: true,
        total: true,
        paidAmount: true,
        invoice: { select: { customerId: true } },
        lines: {
          select: {
            id: true,
            label: true,
            amount: true,
            currency: true,
            exchangeRate: true,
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
    let docPaidDelta = ZERO;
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

      // The frozen rate, and only it. `amountBase` is what moves the document's
      // paidAmount, which is denominated in base like the total it's compared to.
      const rate = line.exchangeRate;
      const amountBase = toBase(amount, rate);
      const label = `${doc.ref} · ${line.label}`;

      let cashTxnId: string | null = null;
      let creditEntryId: string | null = null;
      // A dollar line keeps its own rate, like its base value; anything else is
      // measured at the USD rate its cash row (or credit entry) froze.
      let usdRate: Prisma.Decimal | null = line.currency === MEASURE_CURRENCY ? rate : null;

      if (s.method === "CASH") {
        if (!s.accountId) throw new InvoiceError("ACCOUNT_NOT_FOUND");
        const account = await tx.bankAccount.findUnique({
          where: { id: s.accountId },
          select: { currency: true },
        });
        if (!account) throw new InvoiceError("ACCOUNT_NOT_FOUND");
        if (!accountCurrenciesForLine(line.currency, base).includes(account.currency))
          throw new InvoiceError("CURRENCY_MISMATCH");

        // Same currency as the line → the cash IS the amount. Base account →
        // the amount at the frozen rate, which is `amountBase` exactly.
        const cash = account.currency === line.currency ? amount : amountBase;
        const txn = await postTransaction(tx, {
          accountId: s.accountId,
          type: "LANDED_COST",
          amountDelta: cash.negated(),
          sourceType: "LANDED_COST",
          sourceId: doc.id,
          valueDate,
          description:
            input.note ??
            (account.currency === line.currency
              ? label
              : `${label} · ${amount.toString()} ${line.currency} @ ${rate.toString()}`),
          externalRef: input.externalRef ?? null,
          userId: user?.id ?? null,
        });
        cashTxnId = txn.id;
        cashTxnIds.push(txn.id);
        if (line.currency !== MEASURE_CURRENCY) usdRate = txn.usdRate;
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
          exchangeRate: rate,
          sourceType: "LANDED_COST",
          sourceId: doc.id,
          valueDate,
          description: input.note ?? label,
          userId: user?.id ?? null,
        });
        creditEntryId = entry.id;
        if (line.currency !== MEASURE_CURRENCY) usdRate = entry.usdRate;
      }

      const lcp = await tx.landedCostPayment.create({
        data: {
          landedCostId: doc.id,
          landedCostLineId: line.id,
          cashTxnId,
          creditEntryId,
          amount: amountBase, // document currency = base
          lineAmount: amount,
          lineCurrency: line.currency,
          exchangeRate: rate,
          amountBase,
          usdRate,
          amountUsd: toUsd(amountBase, usdRate),
        },
      });
      await postSource(tx, "LANDED_COST_PAYMENT", lcp.id, { createdById: user?.id ?? null });

      await tx.landedCostLine.update({
        where: { id: line.id },
        data: { paidAmount: line.paidAmount.plus(amount) },
      });

      docPaidDelta = docPaidDelta.plus(amountBase);
    }

    // The document's own figure is the base-currency roll-up. It can drift a
    // rounding unit or two from Σ(lines) since each line rounds to 2dp on its
    // way into base, so it's clamped rather than allowed to exceed the total and
    // trip OVER_PAYMENT on the last instalment.
    const paidAmount = Prisma.Decimal.min(doc.paidAmount.plus(docPaidDelta), doc.total);
    const updated = await tx.landedCost.update({
      where: { id: doc.id },
      data: { paidAmount: money(paidAmount), status: statusFor(doc.total, money(paidAmount)) },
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
  exchangeRate: string;
  /** amount × exchangeRate, in base currency. */
  amountBase: string;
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
  /** Base currency — the document has no currency of its own since Phase 3.5. */
  total: string;
  paidAmount: string;
  remaining: string;
  date: Date;
  lines: LandedCostLineRow[];
};

export type LandedCostSummary = {
  rows: LandedCostRow[];
  total: string; // Σ of the documents, in BASE currency
  rate: string; // the multiplier itself, e.g. "1.2"
  locked: boolean; // goods received — no more edits
  /** The base currency, so the UI can label `total` without asking again. */
  baseCurrency: Currency;
  /** The invoice's own currency, for the "quoted in" side of the breakdown. */
  invoiceCurrency: Currency;
};

const landedCostInclude = {
  lines: { include: { category: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.LandedCostInclude;

function toLandedCostRow(
  c: Prisma.LandedCostGetPayload<{ include: typeof landedCostInclude }>,
): LandedCostRow {
  return {
    id: c.id,
    ref: c.ref,
    containerNo: c.containerNo,
    note: c.note,
    status: c.status,
    total: decimalToString(c.total),
    paidAmount: decimalToString(c.paidAmount),
    remaining: decimalToString(c.total.minus(c.paidAmount)),
    date: c.date,
    lines: c.lines.map((l) => ({
      id: l.id,
      label: l.label,
      categoryId: l.categoryId,
      categoryName: l.category.name,
      amount: decimalToString(l.amount),
      currency: l.currency,
      exchangeRate: decimalToString(l.exchangeRate),
      amountBase: decimalToString(l.amountBase),
      paidAmount: decimalToString(l.paidAmount),
      remaining: decimalToString(l.amount.minus(l.paidAmount)),
    })),
  };
}

export async function getLandedCosts(invoiceId: string): Promise<LandedCostSummary | null> {
  await enforce("invoices:read");
  const [invoice, base] = await Promise.all([
    prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: { currency: true, direction: true },
    }),
    getBaseCurrency(),
  ]);
  if (!invoice || invoice.direction !== "PURCHASE") return null;

  const [rows, rate, locked] = await Promise.all([
    prisma.landedCost.findMany({
      where: { invoiceId },
      include: landedCostInclude,
      orderBy: { createdAt: "asc" },
    }),
    landedRateOf(prisma, invoiceId),
    landedCostsLocked(prisma, invoiceId),
  ]);

  return {
    rows: rows.map(toLandedCostRow),
    total: decimalToString(money(rows.reduce((s, r) => s.plus(r.total), ZERO))),
    rate: decimalToString(rate),
    locked,
    baseCurrency: base,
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
// is now base currency, so "we spent 340,000 LYD on freight and customs this
// year" is a question with an answer.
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
    prisma.landedCost.findMany({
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
  const [doc, base] = await Promise.all([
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
            subtotalBase: true,
            customerId: true,
            customer: { select: { name: true } },
          },
        },
      },
    }),
    getBaseCurrency(),
  ]);
  if (!doc) return null;
  const locked = await landedCostsLocked(prisma, doc.invoiceId);

  return {
    ...toLandedCostRow(doc),
    invoiceId: doc.invoiceId,
    invoiceRef: doc.invoice.vendorRef ?? doc.invoice.ref,
    invoiceCurrency: doc.invoice.currency,
    invoiceNetBase: decimalToString(doc.invoice.subtotalBase),
    vendorId: doc.invoice.customerId,
    vendorName: doc.invoice.customer?.name ?? "—",
    baseCurrency: base,
    locked,
    // A payment settles ONE cost, either out of an account or onto the vendor's
    // آجل. The shape carries both so the history table can say which — `paidBy`
    // is the discriminator, and the account fields are null on a vendor row.
    payments: doc.payments.map((p) => ({
      id: p.id,
      paidBy: (p.creditEntryId ? "VENDOR" : "CASH") as "CASH" | "VENDOR",
      /** The cost this settled. Null on rows written before payments were line-scoped. */
      lineLabel: p.landedCostLine?.label ?? null,
      /** In base — what moved the document's paid figure. */
      amount: decimalToString(p.amount),
      /** In the cost's own currency — what the user actually settled. */
      lineAmount: decimalToString(p.lineAmount),
      lineCurrency: p.lineCurrency,
      exchangeRate: decimalToString(p.exchangeRate),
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
