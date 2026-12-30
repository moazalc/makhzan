import "server-only";
import { Prisma, type Currency, type RateType } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { landedRateMain } from "@/lib/cost-usd";
import { offset, type ListParams } from "@/lib/list-params";
import { creditedTotal, refundedTotal } from "@/lib/invoice-remaining";
import { enforce } from "@/lib/rbac/enforce";
import { isAllOf } from "../settlements";
import { invoiceRemaining } from "@/lib/invoice-remaining";
import { getMainCurrency } from "@/lib/fx";
import { getSettings } from "@/modules/settings/service";
import type { ReturnMoneyStatus } from "../credit-note-status";
import {
  ARABIC_DIGITS_FROM,
  ARABIC_DIGITS_TO,
  MIN_PHONE_DIGITS,
  contains,
  phoneSearchTerms,
  searchWhere,
} from "@/lib/search";
import { DAY_MS, ZERO, invoiceInclude } from "./shared";
import { productMarkings, resolveLabels } from "./stock-docs";


export type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>;

// The product identity stitched onto a purchase invoice line for its cost
// table. Looked up by `productId`, not joined — see getPurchaseInvoiceDetail.
export type InvoiceLineProduct = {
  id: string;
  ref: string;
  alternativeNumber: string | null;
  oemNumber: string | null;
  carName: string | null;
  manufacturer: { name: string } | null;
};
export type InvoiceDetailLine = InvoiceRow["lines"][number] & {
  product: InvoiceLineProduct | null;
};
export type InvoiceDetail = Omit<InvoiceRow, "lines"> & {
  lines: InvoiceDetailLine[];
};

/**
 * Which invoices each number-shaped search word matches by the phone the
 * counter took down, ignoring how either side writes it. Same rule as the
 * address book (lib/search.ts), applied to a different column.
 */
export async function matchInvoicesByDigits(q: string | undefined): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  const terms = phoneSearchTerms(q);
  if (terms.length === 0) return result;

  await Promise.all(
    terms.map(async ({ term, digits }) => {
      const rows = await prisma.$queryRaw<{ id: string }[]>`
        SELECT i.id
        FROM "Invoice" i,
        LATERAL (
          SELECT regexp_replace(
            regexp_replace(
              -- Same fold as the address book: see lib/search.ts.
              translate(COALESCE(i."walkInPhone", ''), ${ARABIC_DIGITS_FROM}, ${ARABIC_DIGITS_TO}),
              '[^0-9]', '', 'g'
            ), '^0+', ''
          ) AS d
        ) AS norm
        WHERE norm.d <> ''
          AND (
            norm.d LIKE '%' || ${digits} || '%'
            OR (length(norm.d) >= ${MIN_PHONE_DIGITS} AND ${digits} LIKE '%' || norm.d)
          )
      `;
      result.set(
        term,
        rows.map((r) => r.id),
      );
    }),
  );
  return result;
}

// The same four cases `returnStatus` derives, as a query. Two of them compare
// two columns of the same row, hence field references rather than values.
function returnStatusWhere(status: ReturnMoneyStatus): Prisma.InvoiceWhereInput {
  const opened = prisma.invoice.fields.creditOpened;
  switch (status) {
    case "ABSORBED":
      return { creditOpened: { lte: 0 }, refundedAmount: { lte: 0 } };
    case "REFUNDED":
      return {
        OR: [
          { creditOpened: { gt: 0 }, refundedAmount: { gte: opened } },
          // Legacy: refunded under the old cap without opening credit itself.
          { creditOpened: { lte: 0 }, refundedAmount: { gt: 0 } },
        ],
      };
    case "PARTLY_REFUNDED":
      return { refundedAmount: { gt: 0, lt: opened } };
    case "CREDIT":
      return { creditOpened: { gt: 0 }, refundedAmount: { lte: 0 } };
  }
}

export async function listInvoices(
  params: ListParams & {
    status?: ("DRAFT" | "VALIDATED" | "PARTIALLY_PAID" | "PAID" | "CANCELLED")[];
    direction?: "SALE" | "PURCHASE";
    dateFrom?: Date;
    dateTo?: Date;
    // Ordinary invoices and credit notes share this table; each list scopes to
    // one so credit notes get their own register (see getCreditNotes).
    type?: "INVOICE" | "CREDIT_NOTE";
    /** One party's invoices — the party page's Invoices tab, and report drill-downs. */
    customerId?: string;
    /** A chip on the list — see `invoiceViewWhere`. Narrows on top of `status`. */
    view?: InvoiceView;
    /** Paid (at least partly) into any of these bank accounts. */
    accountIds?: string[];
    /** Has a validated credit note against it, or has none. */
    returns?: "with" | "without";
    /** Returns only: what happened to the money — see `returnStatus`. */
    returnStatus?: ReturnMoneyStatus[];
  },
) {
  await enforce("invoices:read");
  const where: Prisma.InvoiceWhereInput = { direction: params.direction ?? "SALE" };
  if (params.status?.length) where.status = { in: params.status };
  if (params.view) Object.assign(where, await invoiceViewWhere(params.view));
  if (params.type) where.type = params.type;
  if (params.customerId) where.customerId = params.customerId;
  if (params.accountIds?.length) {
    where.allocations = { some: { cashTxn: { accountId: { in: params.accountIds } } } };
  }
  if (params.returns) {
    const returned = { status: "VALIDATED" as const };
    where.creditNotes = params.returns === "with" ? { some: returned } : { none: returned };
  }
  if (params.dateFrom || params.dateTo) {
    where.date = {
      ...(params.dateFrom && { gte: params.dateFrom }),
      ...(params.dateTo && { lte: params.dateTo }),
    };
  }
  // A counter sale is booked against a party called "cash customer", so the
  // only thing that distinguishes one from the next thousand is what the
  // counter wrote on it. Without these two, a walk-in coming back with a
  // warranty claim can be found only by the number on a receipt he has lost.
  const digitMatches = await matchInvoicesByDigits(params.q);
  const search = searchWhere(params.q, (t) => [
    { ref: contains(t) },
    { number: contains(t) },
    { vendorRef: contains(t) },
    { customer: { name: contains(t) } },
    { walkInName: contains(t) },
    { walkInPhone: contains(t) },
    ...(digitMatches.get(t)?.length ? [{ id: { in: digitMatches.get(t)! } }] : []),
  ]);
  if (search) where.AND = search.AND;
  if (params.returnStatus?.length) {
    const and = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
    where.AND = [
      ...and,
      { status: "VALIDATED" },
      { OR: params.returnStatus.map(returnStatusWhere) },
    ];
  }
  const orderBy: Prisma.InvoiceOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [rows, total, totals] = await Promise.all([
    prisma.invoice.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: invoiceInclude,
    }),
    prisma.invoice.count({ where }),
    invoiceListTotals(where),
  ]);
  return { rows, total, totals };
}

/**
 * The list's totals row: amount and amount still owed, over EVERY filtered
 * invoice (not the page), one line per currency — a dinar total and a dollar
 * total are not one number. "Still owed" is `invoiceRemaining`, the same
 * figure the column shows, so it needs each invoice's credit notes; read in a
 * single lean query, which is cheap at this business's volume.
 *
 * Cancelled invoices count toward neither; drafts count toward the amount but
 * owe nothing yet — exactly what their cells show.
 */
async function invoiceListTotals(where: Prisma.InvoiceWhereInput) {
  const rows = await prisma.invoice.findMany({
    where: { AND: [where, { status: { not: "CANCELLED" } }] },
    select: {
      currency: true,
      status: true,
      total: true,
      totalMain: true,
      paidAmount: true,
      lateDiscount: true,
      creditNotes: { select: { status: true, total: true, refundedAmount: true } },
    },
  });
  // `totalMain` null: an invoice has no main value on file, so there is no honest total.
  type Sums = { total: Prisma.Decimal; totalMain: Prisma.Decimal | null; remaining: Prisma.Decimal };
  const byCurrency = new Map<Currency, Sums>();
  for (const row of rows) {
    const sums = byCurrency.get(row.currency) ?? { total: ZERO, totalMain: ZERO, remaining: ZERO };
    sums.total = sums.total.plus(row.total);
    sums.totalMain = row.totalMain && sums.totalMain ? sums.totalMain.plus(row.totalMain) : null;
    if (row.status !== "DRAFT") sums.remaining = sums.remaining.plus(invoiceRemaining(row));
    byCurrency.set(row.currency, sums);
  }
  return [...byCurrency].map(([currency, sums]) => ({ currency, ...sums }));
}

export const INVOICE_VIEWS = ["drafts", "unpaid", "late", "paid"] as const;
/** The sales list adds a chip the purchase side has no use for. */
export const SALE_INVOICE_VIEWS = [...INVOICE_VIEWS, "counter"] as const;
export type InvoiceView = (typeof SALE_INVOICE_VIEWS)[number];

/**
 * The invoice list's chips as filters. "Late" is the dashboard's rule exactly
 * — unpaid, and past its due date by more than the grace period — so the chip
 * and the dashboard's "collect" list can never disagree about what is late.
 */
async function invoiceViewWhere(view: InvoiceView): Promise<Prisma.InvoiceWhereInput> {
  switch (view) {
    case "drafts":
      return { status: "DRAFT" };
    case "paid":
      return { status: "PAID" };
    case "unpaid":
      return { status: { in: ["VALIDATED", "PARTIALLY_PAID"] } };
    case "counter":
      // Counter sales: everything sold to the walk-in party.
      return { customer: { isWalkIn: true } };
    case "late": {
      const settings = await getSettings();
      const cutoff = new Date(Date.now() - settings.overdueInvoiceAlertDays * DAY_MS);
      return { status: { in: ["VALIDATED", "PARTIALLY_PAID"] }, dueDate: { lt: cutoff } };
    }
  }
}

/** How many invoices each chip would show, for the counts beside them. */
export async function countInvoiceViews(params: {
  direction?: "SALE" | "PURCHASE";
  type?: "INVOICE" | "CREDIT_NOTE";
  customerId?: string;
}): Promise<Record<InvoiceView, number>> {
  await enforce("invoices:read");
  const base: Prisma.InvoiceWhereInput = {
    direction: params.direction ?? "SALE",
    ...(params.type && { type: params.type }),
    ...(params.customerId && { customerId: params.customerId }),
  };
  // The counter-sales chip exists on the sales list only.
  const views = params.direction === "PURCHASE" ? INVOICE_VIEWS : SALE_INVOICE_VIEWS;
  const entries = await Promise.all(
    views.map(async (view) => [
      view,
      await prisma.invoice.count({ where: { ...base, ...(await invoiceViewWhere(view)) } }),
    ] as const),
  );
  return Object.fromEntries(entries) as Record<InvoiceView, number>;
}

export async function getInvoice(id: string) {
  await enforce("invoices:read");
  return prisma.invoice.findUnique({ where: { id }, include: invoiceInclude });
}

// --- One product's invoice history (product detail → Invoices tab) -----------

const productInvoiceLineInclude = {
  invoice: {
    select: {
      id: true,
      ref: true,
      number: true,
      vendorRef: true,
      direction: true,
      type: true,
      status: true,
      date: true,
      currency: true,
      rateToMain: true,
      total: true,
      totalMain: true,
      // The landed-cost multiplier's denominator — see landedRatesFor below.
      subtotalMain: true,
      customer: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.InvoiceLineInclude;

export type ProductInvoiceLineRow = Prisma.InvoiceLineGetPayload<{
  include: typeof productInvoiceLineInclude;
}>;

/**
 * Every invoice line this product has ever appeared on — both directions, both
 * document types, EVERY status including DRAFT (spec D23).
 *
 * One row per LINE, not per invoice (D24). The same product can sit on one
 * invoice twice at two different prices — a quantity break, a correction typed
 * as a second line — and collapsing them would make the price column a lie.
 *
 * Deliveries, receipts and orders are deliberately absent: they are movements,
 * and the Movement tab is where movements are answered.
 */
export async function listProductInvoiceLines(
  params: ListParams & {
    productId: string;
    direction?: "SALE" | "PURCHASE";
    status?: ("DRAFT" | "VALIDATED" | "PARTIALLY_PAID" | "PAID" | "CANCELLED")[];
    type?: "INVOICE" | "CREDIT_NOTE";
    dateFrom?: Date;
    dateTo?: Date;
  },
) {
  await enforce("invoices:read");

  const invoiceWhere: Prisma.InvoiceWhereInput = {};
  if (params.direction) invoiceWhere.direction = params.direction;
  if (params.status?.length) invoiceWhere.status = { in: params.status };
  if (params.type) invoiceWhere.type = params.type;
  if (params.dateFrom || params.dateTo) {
    invoiceWhere.date = {
      ...(params.dateFrom && { gte: params.dateFrom }),
      ...(params.dateTo && { lte: params.dateTo }),
    };
  }
  // The product is already fixed, so search means "which document / whose".
  const search = searchWhere(params.q, (t) => [
    { ref: contains(t) },
    { number: contains(t) },
    { vendorRef: contains(t) },
    { customer: { name: contains(t) } },
  ]);
  if (search) invoiceWhere.AND = search.AND;

  const where: Prisma.InvoiceLineWhereInput = {
    productId: params.productId,
    invoice: invoiceWhere,
  };

  // `date` sorts the DOCUMENT; the rest sort the LINE.
  const orderBy: Prisma.InvoiceLineOrderByWithRelationInput =
    params.sort?.field === "date"
      ? { invoice: { date: params.sort.dir } }
      : params.sort
        ? { [params.sort.field]: params.sort.dir }
        : { invoice: { date: "desc" } };

  const [rows, total] = await Promise.all([
    prisma.invoiceLine.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: productInvoiceLineInclude,
    }),
    prisma.invoiceLine.count({ where }),
  ]);

  return { rows, total, landedRates: await landedRatesFor(rows.map((r) => r.invoice)) };
}

/**
 * The last time this product was BOUGHT: the newest validated vendor invoice
 * line for it — what we paid, in the currency we paid it in, and to whom.
 *
 * The invoice, not the receipt: the receipt knows the goods arrived, the
 * invoice knows the price. A draft is not a purchase yet and a cancelled one
 * never was; credit notes are returns, not buying.
 */
export async function getLastProductPurchase(productId: string) {
  await enforce("invoices:read");
  const line = await prisma.invoiceLine.findFirst({
    where: {
      productId,
      invoice: {
        direction: "PURCHASE",
        type: "INVOICE",
        status: { in: ["VALIDATED", "PARTIALLY_PAID", "PAID"] },
      },
    },
    orderBy: [{ invoice: { date: "desc" } }, { invoice: { createdAt: "desc" } }],
    select: {
      quantity: true,
      unitPrice: true,
      lineSubtotal: true,
      invoice: {
        select: {
          id: true,
          ref: true,
          number: true,
          date: true,
          currency: true,
          rateToMain: true,
          customer: { select: { id: true, name: true } },
        },
      },
    },
  });
  if (!line) return null;
  // The EFFECTIVE unit price, as the price history quotes it: net of the
  // line's discount, which is what was actually paid per unit.
  const unitNet = line.quantity.isZero()
    ? line.unitPrice
    : line.lineSubtotal.dividedBy(line.quantity);
  return {
    invoiceId: line.invoice.id,
    ref: line.invoice.number ?? line.invoice.ref,
    date: line.invoice.date,
    currency: line.invoice.currency,
    rateToMain: line.invoice.rateToMain,
    unitPrice: unitNet.toDecimalPlaces(2).toString(),
    quantity: line.quantity.toString(),
    vendor: line.invoice.customer,
  };
}

export type LastProductPurchase = Awaited<ReturnType<typeof getLastProductPurchase>>;

/**
 * The landed-cost multiplier for a PAGE of invoices, in one query.
 *
 * Same arithmetic as the receipt's (`landedRateMain`) — (net + landed) / net, in
 * dollars, so the result is dimensionless and can multiply a cost in any currency — but
 * batched, because a product's history is a page of documents rather than one.
 * An invoice with no costs entered (and every SALE invoice, which cannot carry
 * them) is simply absent from the map, and the caller reads that as 1: no
 * uplift, and the plain and landed columns agree.
 */
export async function landedRatesFor(
  invoices: { id: string; subtotalMain: Prisma.Decimal | null }[],
): Promise<Map<string, Prisma.Decimal>> {
  const ids = [...new Set(invoices.map((i) => i.id))];
  if (!ids.length) return new Map();

  const docs = await prisma.landedCost.findMany({
    where: { invoiceId: { in: ids } },
    select: { invoiceId: true, lines: { select: { amountMain: true } } },
  });
  const linesOf = new Map<string, (Prisma.Decimal | null)[]>();
  for (const doc of docs) {
    linesOf.set(doc.invoiceId, [...(linesOf.get(doc.invoiceId) ?? []), ...doc.lines.map((l) => l.amountMain)]);
  }

  const netOf = new Map(invoices.map((i) => [i.id, i.subtotalMain]));
  const rates = new Map<string, Prisma.Decimal>();
  for (const [invoiceId, lines] of linesOf) {
    const rate = landedRateMain(netOf.get(invoiceId) ?? null, lines);
    if (rate && !rate.equals(1)) rates.set(invoiceId, rate);
  }
  return rates;
}

// Purchase detail wants each line's product identity (ref/alt/OEM/maker/car) so
// the invoice can show its own cost table without a warehouse trip. InvoiceLine
// keeps `productId` as a loose snapshot ref (no FK relation — a line outlives a
// deleted product), so the identity is looked up separately and stitched on;
// `product` is null for a free-text line or one whose product is gone.
export async function getInvoiceDetail(id: string): Promise<InvoiceDetail | null> {
  await enforce("invoices:read");
  const invoice = await prisma.invoice.findUnique({ where: { id }, include: invoiceInclude });
  if (!invoice) return null;

  const ids = [
    ...new Set(invoice.lines.map((l) => l.productId).filter((x): x is string => !!x)),
  ];
  const products = ids.length
    ? await prisma.product.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          ref: true,
          alternativeNumber: true,
          oemNumber: true,
          carName: true,
          manufacturer: { select: { name: true } },
        },
      })
    : [];
  const byId = new Map(products.map((p) => [p.id, p]));

  return {
    ...invoice,
    lines: invoice.lines.map((l) => ({
      ...l,
      product: l.productId ? byId.get(l.productId) ?? null : null,
    })),
  };
}

// Everything the printable document needs in one read: the invoice with its
// lines, the counterparty's full postal identity (the list `customer` select is
// deliberately thin), and the company profile for the letterhead. Read directly
// rather than through the organization module so one page render is one round of
// queries and printing never depends on `organization:read`.
export async function getInvoiceForPrint(id: string) {
  await enforce("invoices:read");
  const [invoice, org] = await Promise.all([
    prisma.invoice.findUnique({
      where: { id },
      include: {
        lines: true,
        delivery: { select: { ref: true, deliveredAt: true } },
        // Cash rounded at the counter, named as such on the receipt.
        discounts: { where: { rounding: true, cancelledAt: null }, select: { amount: true } },
        // Returns come off what is due, as on the invoice's page.
        creditNotes: { select: { status: true, total: true, refundedAmount: true } },
        // The rate each dinar payment was computed at (Decision 11).
        allocations: {
          select: {
            amountMain: true,
            rateToMain: true,
            rateType: true,
            cashTxn: {
              select: {
                rateToMain: true,
                rateType: true,
                amountDelta: true,
                account: { select: { currency: true } },
                _count: { select: { invoiceAllocations: true } },
              },
            },
          },
          orderBy: { createdAt: "asc" },
        },
        customer: {
          select: {
            code: true,
            name: true,
            email: true,
            phone: true,
            addressLine1: true,
            addressLine2: true,
            city: true,
            state: true,
            postalCode: true,
            country: true,
            isWalkIn: true,
          },
        },
      },
    }),
    prisma.organization.findUnique({ where: { id: "org" } }),
  ]);
  if (!invoice) return null;
  // The product code is a print column. Resolved rather than joined, the same
  // loose-snapshot discipline the order and stock documents follow.
  const labels = await resolveLabels(
    invoice.lines.map((l) => l.productId).filter((v): v is string => Boolean(v)),
    [],
  );
  const { allocations, discounts, creditNotes, ...rest } = invoice;
  const paidIn = dinarPayments(invoice.currency, await getMainCurrency(), allocations);
  return {
    invoice: {
      ...rest,
      returned: creditedTotal(creditNotes),
      refundedBack: refundedTotal(creditNotes),
      rounding: discounts.reduce((sum, d) => sum.plus(d.amount), new Prisma.Decimal(0)),
      dinarPayments: paidIn,
      paidOnlyInDinars: paidIn.length > 0 && paidIn.length === allocations.length,
      lines: invoice.lines.map((l) => {
        const product = l.productId ? labels.product.get(l.productId) : undefined;
        return { ...l, productRef: product?.ref ?? null, ...productMarkings(product) };
      }),
    },
    org,
  };
}

export type DinarPayment = {
  /** What actually moved, in the account's currency. */
  amount: string;
  currency: Currency;
  rateType: RateType | null;
  /** Invoice currency → account currency: the rate the dinars were computed at. */
  rate: string;
};

/**
 * The payments of a main-currency invoice whose cash moved in another currency
 * (Phase 1c, Decision 11): the only payments that were struck at a cash or a
 * bank (مصرف) rate. The allocation stores invoice→main, the cash movement
 * account→main, so their quotient is the invoice→account rate used. Anything
 * else is left out: a payment in the invoice's own currency has no such rate.
 * A dinar payment with no rate type predates 1c and reads as Cash.
 */
export function dinarPayments(
  invoiceCurrency: Currency,
  mainCurrency: Currency,
  allocations: {
    amountMain: Prisma.Decimal | null;
    rateToMain: Prisma.Decimal | null;
    rateType: RateType | null;
    cashTxn: {
      rateToMain: Prisma.Decimal | null;
      rateType: RateType | null;
      amountDelta: Prisma.Decimal;
      account: { currency: Currency };
      _count: { invoiceAllocations: number };
    } | null;
  }[],
): DinarPayment[] {
  const out: DinarPayment[] = [];
  for (const a of allocations) {
    if (invoiceCurrency !== mainCurrency) continue;
    if (!a.cashTxn || a.cashTxn.account.currency === mainCurrency) continue;
    if (!a.amountMain || !a.rateToMain || !a.cashTxn.rateToMain) continue;
    out.push({
      // Money that paid one invoice is the money itself, not a figure worked
      // back from a rounded main value.
      amount: (a.cashTxn._count.invoiceAllocations === 1 && isAllOf(a.cashTxn, a.amountMain)
        ? a.cashTxn.amountDelta.abs()
        : a.amountMain.dividedBy(a.cashTxn.rateToMain)
      ).toFixed(2),
      currency: a.cashTxn.account.currency,
      rateType: a.rateType ?? a.cashTxn.rateType,
      rate: a.rateToMain.dividedBy(a.cashTxn.rateToMain).toDecimalPlaces(6).toString(),
    });
  }
  return out;
}
