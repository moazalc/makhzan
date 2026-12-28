import "server-only";
import { postSource } from "@/lib/ledger/shadow";
import { Prisma, type Currency, type RateType } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { decimalToString } from "@/lib/format";
import { enforce } from "@/lib/rbac/enforce";
import { nextRef } from "@/lib/sequence";
import { resolveRate, toBase } from "@/lib/fx";
import { counterBankRateDiffMain, toMain, type BankPricedLine } from "@/lib/measure";
import { creditedTotal, discountShareOf, invoiceRemaining } from "@/lib/invoice-remaining";
import { getCurrentUser } from "@/lib/rbac/session";
import { postTransaction, postCreditEntry, oppositeDirection } from "@/modules/banking/service";
import { applyMovement } from "@/modules/warehouses/service";
import { deleteAttachmentsFor, removeStoredFiles } from "@/modules/attachments/service";
import type { CreditNoteInput, ReturnInput, RefundInput } from "../schema";
import { lockInvoice, refreshSettledStatus } from "./sales";
import {
  InvoiceError,
  ZERO,
  baseTotals,
  dec,
  invoiceInclude,
  lineAmounts,
  money,
  settlementRates,
} from "./shared";


// ===========================================================================
// Credit notes (إشعار دائن / "avoir") — the reversal path, both directions.
//
// A credit note IS an Invoice row (`type: CREDIT_NOTE`) pointing at the document
// it credits, so it inherits lines, totals, numbering, printing and the DRAFT →
// VALIDATED hinge for free. Its amounts are stored POSITIVE; the sign of the
// effect comes from the type.
//
// How much of an invoice is still creditable is DERIVED per ORIGINAL LINE —
// the same choice made for partial receipts, and for the same reason: many
// credit notes may hang off one invoice as a return arrives in stages, and a
// stored "credited" flag would be one more thing to keep true.
//
// Validating one does two things:
//   • آجل leg — reduces the counterparty's balance (RECEIVABLE on a SALE credit
//     note, PAYABLE on a PURCHASE one). No cash moves; a later payment simply
//     settles the reduced balance.
//   • stock leg — ONLY when `returnToStock`, since a credit note is just as
//     often a money-only correction (overcharge, post-hoc discount, or goods
//     returned damaged and scrapped).
// ===========================================================================

// Per-line credit progress. Keyed by the ORIGINAL invoice line id, which is what
// makes this exact where a product-keyed tally would not be: a product may sit on
// two lines at different prices, and free-text lines have no product at all.
type Creditable = {
  invoiced: Prisma.Decimal;
  credited: Prisma.Decimal;
  remaining: Prisma.Decimal;
};

export function creditableOf(
  lines: { id: string; quantity: Prisma.Decimal }[],
  creditNotes: { lines: { creditsLineId: string | null; quantity: Prisma.Decimal }[] }[],
): Map<string, Creditable> {
  const credited = new Map<string, Prisma.Decimal>();
  for (const cn of creditNotes) {
    for (const l of cn.lines) {
      if (!l.creditsLineId) continue;
      credited.set(l.creditsLineId, (credited.get(l.creditsLineId) ?? ZERO).plus(l.quantity));
    }
  }

  const out = new Map<string, Creditable>();
  for (const l of lines) {
    const got = credited.get(l.id) ?? ZERO;
    out.set(l.id, {
      invoiced: l.quantity,
      credited: got,
      // Clamped for the same reason `receivableOf` clamps: a hand-edited row
      // shouldn't surface a negative that reads as "owed back".
      remaining: Prisma.Decimal.max(l.quantity.minus(got), ZERO),
    });
  }
  return out;
}

// `creditedTotal` and `invoiceRemaining` moved to `lib/invoice-remaining.ts`:
// `modules/banking/manual.ts` needs the same arithmetic and cannot import from
// here without closing a dependency cycle. Re-exported so existing importers of
// this module keep working.
export { creditedTotal, invoiceRemaining };

/**
 * The notes that HOLD an invoice's units: validated ones, which have credited
 * them for real, and drafts, which have claimed them.
 *
 * Drafts count here and deliberately do NOT count in `assertStillCreditable`.
 * The two ask different questions. Building a note asks "is anyone else already
 * claiming this unit", and letting several drafts claim the same one produced
 * exactly the pile-up this guards against — three drafts for a whole invoice,
 * each looking legitimate. Validating asks "has this unit actually been credited
 * yet", and there a sibling draft is irrelevant: it has posted nothing, and
 * counting it would make two drafts mutually unvalidatable.
 *
 * A claim is only safe to make because it can be given up — see
 * `discardCreditNote`.
 */
const OPEN_CREDIT = { in: ["DRAFT", "VALIDATED"] } satisfies Prisma.EnumInvoiceStatusFilter;

export type CreditableRow = {
  lineId: string;
  productId: string | null;
  description: string;
  unitPrice: string;
  discountPct: string;
  taxRate: string;
  invoiced: string;
  credited: string;
  remaining: string;
};

// Per-line creditable quantities for the credit-note builder, serialized.
export async function getInvoiceCreditables(invoiceId: string): Promise<CreditableRow[]> {
  await enforce("invoices:read");
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    include: {
      lines: true,
      creditNotes: { where: { status: OPEN_CREDIT }, include: { lines: true } },
    },
  });
  if (!invoice) return [];
  const progress = creditableOf(invoice.lines, invoice.creditNotes);
  return invoice.lines.map((l) => {
    const p = progress.get(l.id)!;
    return {
      lineId: l.id,
      productId: l.productId,
      description: l.description,
      unitPrice: decimalToString(l.unitPrice),
      discountPct: decimalToString(l.discountPct),
      taxRate: decimalToString(l.taxRate),
      invoiced: decimalToString(p.invoiced),
      credited: decimalToString(p.credited),
      remaining: decimalToString(p.remaining),
    };
  });
}

export type ReturnContext = {
  /** What the party owes on the invoice's side right now, in its currency — party-wide. */
  owed: string;
  /** Credit they already hold on the other side, in the same currency. */
  heldCredit: string;
  isWalkIn: boolean;
  /** invoiceLineId → the warehouse its goods left from (sale) or went into (purchase). */
  lineWarehouses: Record<string, string>;
  /**
   * The invoice's late discounts still to give back, and the value of the goods
   * still held: a return worth V comes back at V − V × discountLeft / heldValue
   * (`discountShareOf`, which the server applies on confirm). "0" when none.
   */
  discountLeft: string;
  heldValue: string;
  /**
   * How a counter customer paid, when it was in another currency: he is handed
   * the same money back, at the sale's own rate (see `postRefund`).
   */
  takenAt: { currency: Currency; rate: string; accountId: string } | null;
};

/**
 * What the return screen needs to show real figures and sensible defaults.
 *
 * `owed` is PARTY-WIDE, not this invoice's balance, because that is what the
 * ledger uses: a return first comes off whatever the party owes in that
 * currency, and only the rest becomes credit that can go back as cash. Showing
 * the invoice's own balance would promise a refund the ledger then refuses.
 *
 * The warehouse is where the goods physically moved: the delivery for a sale,
 * the purchase order's receipts for a purchase. Where a line moved through
 * several, the one that moved most of it wins; lines with no movement (free
 * text, never delivered) get no entry and the screen asks.
 */
export async function getReturnContext(invoiceId: string): Promise<ReturnContext> {
  await enforce("invoices:read");
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    select: {
      direction: true,
      customerId: true,
      currency: true,
      orderId: true,
      total: true,
      lateDiscount: true,
      creditNotes: { select: { status: true, total: true, lateDiscount: true } },
      customer: { select: { isWalkIn: true } },
      allocations: {
        select: { amount: true, cashTxn: { select: { amountDelta: true, account: { select: { id: true, currency: true } } } } },
      },
      lines: { select: { id: true, productId: true } },
      delivery: { select: { lines: true } },
    },
  });
  if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
  const side = refundDirection(invoice.direction);
  const priorReturns = invoice.creditNotes.filter((c) => c.status === "VALIDATED");
  const discountLeft = invoice.lateDiscount.minus(
    priorReturns.reduce((sum, c) => sum.plus(c.lateDiscount), ZERO),
  );
  const heldValue = invoice.total.minus(
    priorReturns.reduce((sum, c) => sum.plus(c.total).plus(c.lateDiscount), ZERO),
  );

  const balanceOn = async (direction: "RECEIVABLE" | "PAYABLE") => {
    const row = await prisma.creditBalance.findUnique({
      where: {
        counterpartyId_currency_direction: {
          counterpartyId: invoice.customerId,
          currency: invoice.currency,
          direction,
        },
      },
      select: { balance: true },
    });
    return Prisma.Decimal.max(row?.balance ?? ZERO, ZERO);
  };

  // productId / invoiceLineId → warehouse → quantity moved
  const moved = new Map<string, Map<string, Prisma.Decimal>>();
  const add = (key: string, warehouseId: string, qty: Prisma.Decimal) => {
    const byWarehouse = moved.get(key) ?? new Map<string, Prisma.Decimal>();
    byWarehouse.set(warehouseId, (byWarehouse.get(warehouseId) ?? ZERO).plus(qty));
    moved.set(key, byWarehouse);
  };
  if (invoice.direction === "SALE") {
    for (const l of invoice.delivery?.lines ?? []) {
      add(l.invoiceLineId ?? l.productId, l.warehouseId, l.quantity);
    }
  } else if (invoice.orderId) {
    const receipts = await prisma.receipt.findMany({
      where: { orderId: invoice.orderId, status: "VALIDATED" },
      select: { lines: { select: { productId: true, warehouseId: true, quantity: true } } },
    });
    for (const r of receipts) for (const l of r.lines) add(l.productId, l.warehouseId, l.quantity);
  }
  const busiest = (byWarehouse?: Map<string, Prisma.Decimal>) =>
    byWarehouse && [...byWarehouse.entries()].sort((a, b) => b[1].comparedTo(a[1]))[0]?.[0];

  const lineWarehouses: Record<string, string> = {};
  for (const l of invoice.lines) {
    if (!l.productId) continue;
    const warehouseId = busiest(moved.get(l.id)) ?? busiest(moved.get(l.productId));
    if (warehouseId) lineWarehouses[l.id] = warehouseId;
  }

  return {
    owed: decimalToString(await balanceOn(side)),
    heldCredit: decimalToString(await balanceOn(oppositeDirection(side))),
    isWalkIn: invoice.customer?.isWalkIn ?? false,
    lineWarehouses,
    discountLeft: decimalToString(discountLeft),
    heldValue: decimalToString(heldValue),
    takenAt: takenAt(invoice),
  };
}

function takenAt(invoice: {
  currency: Currency;
  customer: { isWalkIn: boolean } | null;
  allocations: {
    amount: Prisma.Decimal;
    cashTxn: { amountDelta: Prisma.Decimal; account: { id: string; currency: Currency } } | null;
  }[];
}): ReturnContext["takenAt"] {
  const paid = invoice.allocations[0];
  if (!invoice.customer?.isWalkIn || !paid?.cashTxn) return null;
  const { account, amountDelta } = paid.cashTxn;
  if (account.currency === invoice.currency) return null;
  return { currency: account.currency, rate: amountDelta.dividedBy(paid.amount).toString(), accountId: account.id };
}

/**
 * Throw away a DRAFT credit note.
 *
 * The counterpart to a draft reserving quantity: without this, one abandoned
 * draft would hold its units for ever and the invoice could never be credited
 * again. Draft-only, and that is the whole safety argument — a draft has posted
 * nothing, so there is no ledger entry, no stock movement and no number to
 * strand. A VALIDATED note is corrected, never deleted.
 */
export async function discardCreditNote(id: string) {
  await enforce("invoices:delete");
  const { note, orphaned } = await prisma.$transaction(async (tx) => {
    const note = await tx.invoice.findUnique({
      where: { id },
      select: { type: true, status: true, direction: true, creditsInvoiceId: true },
    });
    if (!note) throw new InvoiceError("INVOICE_NOT_FOUND");
    if (note.type !== "CREDIT_NOTE") throw new InvoiceError("NOT_CREDITABLE");
    if (note.status !== "DRAFT") throw new InvoiceError("INVOICE_NOT_DRAFT");
    // Anything filed against the draft goes with it, explicitly — the rows
    // cascade, the stored blobs do not. Same treatment deleteLandedCost gives.
    const orphaned = await deleteAttachmentsFor(tx, "Invoice", id);
    // InvoiceLine cascades on the FK; deleting the note is enough.
    await tx.invoice.delete({ where: { id } });
    return { note, orphaned };
  });
  await removeStoredFiles(orphaned);
  // Where to send the reader next: the invoice it was crediting, on its own side.
  return { direction: note.direction, invoiceId: note.creditsInvoiceId };
}

// Build a DRAFT credit note against a validated invoice. No side effects yet —
// the ledger and stock legs fire at validation, mirroring the invoice flow.
export async function createCreditNote(input: CreditNoteInput) {
  await enforce("invoices:create");
  const user = await getCurrentUser();
  return prisma.$transaction((tx) => createCreditNoteTx(tx, input, user?.id ?? null));
}

// The body of `createCreditNote`, callable inside a wider transaction — see
// `createReturn`, which builds and posts in one go. `date` is the return's own
// business date; absent means now, as before.
async function createCreditNoteTx(
  tx: Prisma.TransactionClient,
  input: CreditNoteInput,
  userId: string | null,
  date?: Date,
) {
  const invoice = await tx.invoice.findUnique({
    where: { id: input.invoiceId },
    include: {
      lines: true,
      creditNotes: { where: { status: OPEN_CREDIT }, include: { lines: true } },
    },
  });
  if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
  // A draft has posted nothing to reverse, a cancelled document is already
  // void, and crediting a credit note is a loop with no meaning.
  if (invoice.type !== "INVOICE") throw new InvoiceError("NOT_CREDITABLE");
  if (invoice.status === "DRAFT" || invoice.status === "CANCELLED") {
    throw new InvoiceError("NOT_CREDITABLE");
  }

  const progress = creditableOf(invoice.lines, invoice.creditNotes);
  if ([...progress.values()].every((p) => p.remaining.lessThanOrEqualTo(0))) {
    throw new InvoiceError("NOTHING_TO_CREDIT");
  }

  const lineById = new Map(invoice.lines.map((l) => [l.id, l]));
  let subtotal = ZERO;
  let taxTotal = ZERO;
  const lines = input.lines
    .filter((p) => dec(p.quantity).greaterThan(0))
    .map((pick) => {
      const src = lineById.get(pick.invoiceLineId);
      // Naming a line that isn't on this invoice, or crediting more of it than
      // is left, are the same class of mistake as an over-receipt.
      if (!src) throw new InvoiceError("CREDIT_MISMATCH");
      const qty = dec(pick.quantity);
      if (qty.greaterThan(progress.get(src.id)!.remaining)) {
        throw new InvoiceError("CREDIT_MISMATCH");
      }
      // Goods can only go back on a shelf if they're a catalog product; a
      // free-text line has nothing to restock.
      if (input.returnToStock && src.productId && !pick.warehouseId) {
        throw new InvoiceError("WAREHOUSE_REQUIRED");
      }

      // Price, discount and tax are copied from the original line, never
      // re-entered — a credit must reverse at the rate actually charged. That
      // includes the invoice's document-wide discount: without it, crediting
      // one unit of a discounted invoice would hand back more than was taken.
      const amt = lineAmounts(qty, src.unitPrice, src.discountPct, src.taxRate, invoice.discountPct);
      subtotal = subtotal.plus(amt.lineSubtotal);
      taxTotal = taxTotal.plus(amt.lineTax);
      return {
        creditsLineId: src.id,
        warehouseId: input.returnToStock ? pick.warehouseId ?? null : null,
        productId: src.productId,
        description: src.description,
        quantity: qty,
        unitPrice: src.unitPrice,
        discountPct: src.discountPct,
        taxRate: src.taxRate,
        ...amt,
        // Priced at the bank rate on the sale, so its share reverses the
        // sale's bank rate difference (Phase 1c).
        bankPriced: src.bankPriced,
      };
    });
  if (lines.length === 0) throw new InvoiceError("NO_LINES");

  const isSale = invoice.direction === "SALE";
  const ref = await nextRef(tx, isSale ? "credit-note.sale" : "credit-note.purchase");
  const totals = baseTotals(money(subtotal), money(taxTotal), invoice.exchangeRate, invoice.usdRate);

  return tx.invoice.create({
    data: {
      ref,
      direction: invoice.direction,
      type: "CREDIT_NOTE",
      status: "DRAFT",
      creditsInvoiceId: invoice.id,
      returnToStock: input.returnToStock,
      customerId: invoice.customerId,
      currency: invoice.currency,
      discountPct: invoice.discountPct, // inherited — see the line math above
      // The credited invoice's rate, so a credit reverses at exactly the base
      // value that was booked. Crediting at today's rate would leave a
      // residue in base on a document that fully reverses in its own currency.
      exchangeRate: invoice.exchangeRate,
      // Its dollar rate too, but no rate links: a return follows its invoice,
      // not the rate table, so correcting a rate never moves it on its own.
      usdRate: invoice.usdRate,
      subtotal: money(subtotal),
      taxTotal: money(taxTotal),
      total: money(subtotal.plus(taxTotal)),
      ...totals,
      // A counter sale's price rate goes with it (Phase 1c, Decision 7), and the
      // note works out its own bank rate difference from its own lines, which
      // carry the sale lines' `bankPriced` — so a full return cancels the sale's
      // exactly. Refreshed at validation.
      priceRateType: invoice.priceRateType,
      priceRate: invoice.priceRate,
      bankRateDiffMain: bankRateDiffOf(invoice, lines),
      note: input.note ?? null,
      // The return's own day when one was given; the column defaults to now.
      ...(date && { date }),
      userId,
      lines: { create: lines },
    },
    include: invoiceInclude,
  });
}

/** A document's bank rate difference over `lines` — null unless priced at BANK. */
function bankRateDiffOf(
  doc: {
    priceRateType: RateType | null;
    priceRate: Prisma.Decimal | null;
    exchangeRate: Prisma.Decimal;
    usdRate: Prisma.Decimal | null;
  },
  lines: BankPricedLine[],
) {
  return doc.priceRateType === "BANK"
    ? counterBankRateDiffMain({
        lines,
        exchangeRate: doc.exchangeRate,
        usdRate: doc.usdRate,
        priceRate: doc.priceRate,
      })
    : null;
}

export type CreditNoteValidateOptions = {
  // The restock decision, re-confirmed at validation. Undefined keeps whatever
  // the draft was created with.
  returnToStock?: boolean;
  // Where returned goods land, per line. Keyed by InvoiceLine id. This is the
  // validate dialog's answer, so it OVERRIDES the line's stored warehouse: the
  // builder's pick is a default carried on the draft, and validation is the last
  // moment anyone can correct it before the stock actually moves.
  lineWarehouses?: Record<string, string>;
  // Whole-note fallback, for callers that have nothing per-line to say.
  warehouseId?: string | null;
  // Settle the resulting credit in CASH straight away, out of / into this
  // account. Null or absent leaves it on the الآجل ledger as a running credit
  // against the party's next document — which is the right answer often enough
  // that it stays the default, but not so often that it can be assumed. See the
  // Refunds section for what "cash" means on each side.
  refundAccountId?: string | null;
  // How much of it to pay back now. Absent = all of it (the validate dialog's
  // "they settled it there and then"); the return screen sends what was typed.
  refundAmount?: string;
  /** "1 of the note's currency = this much of the account's", when they differ. */
  refundRate?: string;
  // The cash leg's paperwork and day, when it has them.
  refundDate?: string;
  externalRef?: string;
};

// DRAFT → VALIDATED for a credit note. The side-effect hinge: reverses the
// balance and, if the goods came back, moves the stock.
//
// The restock decision is settled HERE, not at creation. It's the flag that
// moves stock, and until validation no stock has moved — so a note raised as a
// money-only credit can still become a real return (and back again) right up to
// the irreversible step. The builder sets an initial value; the validate dialog
// shows it again and may flip it.
/**
 * Throws unless every line of this DRAFT note is still within what its parent
 * invoice has left to credit, counting the OTHER validated notes against it.
 *
 * Split out rather than inlined because it is the second half of a pair: the
 * builder's check answers "can this be drafted", this one answers "is it still
 * true", and they must use the same `creditableOf` arithmetic or they will
 * disagree about a part-credited line.
 */
async function assertStillCreditable(
  tx: Prisma.TransactionClient,
  noteId: string,
  note: { creditsInvoiceId: string | null; lines: { creditsLineId: string | null; quantity: Prisma.Decimal }[] },
) {
  // A note with no parent credits nothing, so there is nothing to overrun.
  if (!note.creditsInvoiceId) return;
  const parent = await tx.invoice.findUnique({
    where: { id: note.creditsInvoiceId },
    include: {
      lines: true,
      // This note is still DRAFT so it could not match anyway; excluding it by
      // id keeps that true if the status check above ever moves.
      creditNotes: {
        where: { status: "VALIDATED", id: { not: noteId } },
        include: { lines: true },
      },
    },
  });
  if (!parent) return;

  const progress = creditableOf(parent.lines, parent.creditNotes);
  // Summed per invoice line first: one note may credit the same line twice, and
  // checking the picks individually would let two halves overrun together.
  const wanted = new Map<string, Prisma.Decimal>();
  for (const l of note.lines) {
    if (!l.creditsLineId) continue;
    wanted.set(l.creditsLineId, (wanted.get(l.creditsLineId) ?? ZERO).plus(l.quantity));
  }
  for (const [lineId, qty] of wanted) {
    if (qty.greaterThan(progress.get(lineId)?.remaining ?? ZERO)) {
      throw new InvoiceError("CREDIT_MISMATCH");
    }
  }
}

export async function validateCreditNote(id: string, opts: CreditNoteValidateOptions = {}) {
  await enforce("invoices:validate");
  const user = await getCurrentUser();
  return prisma.$transaction(
    async (tx) => (await validateCreditNoteTx(tx, id, opts, user?.id ?? null)).note,
  );
}

/**
 * A return in one step: build it, post it, and pay back whatever cash was
 * agreed — one transaction, so a return that fails anywhere (stock, cash, a
 * walk-in with no cash leg) leaves nothing behind. There is no draft: the
 * screen shows every figure before Confirm, and drafts left lying around used
 * to hold returnable quantity silently.
 *
 * Needs both rights, because it does both jobs.
 */
export async function createReturn(input: ReturnInput) {
  await enforce("invoices:create");
  await enforce("invoices:validate");
  const user = await getCurrentUser();
  const userId = user?.id ?? null;
  return prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({
      where: { id: input.invoiceId },
      select: { date: true },
    });
    if (!invoice) throw new InvoiceError("INVOICE_NOT_FOUND");
    const date = input.date ? new Date(input.date) : undefined;
    if (date) {
      // By day, like the refund floor: a return typed on the invoice's own day
      // is fine whatever the clock said when the invoice was saved.
      if (beforeDay(date, invoice.date)) throw new InvoiceError("RETURN_BEFORE_INVOICE");
      if (beforeDay(new Date(), date)) throw new InvoiceError("RETURN_IN_FUTURE");
    }

    const built = await createCreditNoteTx(tx, input, userId, date);
    return validateCreditNoteTx(
      tx,
      built.id,
      {
        refundAccountId: input.refundAccountId || null,
        // An account with nothing typed means "no cash"; the walk-in rule in
        // validation still insists on all of it for the counter's customer.
        refundAmount: input.refundAmount ?? "0",
        refundRate: input.refundRate,
        refundDate: input.date,
        externalRef: input.externalRef,
      },
      userId,
    );
  });
}

/**
 * What the goods of a return are worth, in USD, for the movement that records
 * them. A sale return takes the qty-weighted average cost the credited invoice's
 * delivery froze; a purchase return takes the same over the VALIDATED receipts
 * of the credited invoice's order. Where neither recorded a cost it falls back
 * to Product.costPriceMain, and to null when that is unknown too. Reading it
 * never moves Product.costPriceMain.
 */
async function returnUnitCostMain(
  tx: Prisma.TransactionClient,
  note: { direction: string; creditsInvoiceId: string | null },
  productId: string,
): Promise<Prisma.Decimal | null> {
  let rows: { quantity: Prisma.Decimal; unitCostMain: Prisma.Decimal | null }[] = [];
  if (note.creditsInvoiceId) {
    if (note.direction === "SALE") {
      rows = await tx.deliveryLine.findMany({
        where: { productId, delivery: { invoiceId: note.creditsInvoiceId } },
        select: { quantity: true, unitCostMain: true },
      });
    } else {
      const credited = await tx.invoice.findUnique({
        where: { id: note.creditsInvoiceId },
        select: { orderId: true },
      });
      if (credited?.orderId) {
        rows = await tx.receiptLine.findMany({
          where: { productId, receipt: { orderId: credited.orderId, status: "VALIDATED" } },
          select: { quantity: true, unitCostMain: true },
        });
      }
    }
  }
  let qty = ZERO;
  let value = ZERO;
  for (const r of rows) {
    if (r.unitCostMain === null) continue;
    qty = qty.plus(r.quantity);
    value = value.plus(r.quantity.times(r.unitCostMain));
  }
  if (qty.greaterThan(0)) return value.div(qty).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);
  const product = await tx.product.findUnique({ where: { id: productId }, select: { costPriceMain: true } });
  return product?.costPriceMain ?? null;
}

// The body of `validateCreditNote`, callable inside a wider transaction.
async function validateCreditNoteTx(
  tx: Prisma.TransactionClient,
  id: string,
  opts: CreditNoteValidateOptions,
  userId: string | null,
) {
  const note = await tx.invoice.findUnique({
    where: { id },
    include: { lines: true, customer: { select: { isWalkIn: true } } },
  });
  if (!note) throw new InvoiceError("INVOICE_NOT_FOUND");
  if (note.type !== "CREDIT_NOTE") throw new InvoiceError("NOT_CREDITABLE");
  if (note.status !== "DRAFT") throw new InvoiceError("INVOICE_NOT_DRAFT");
  // What is still creditable, RECOMPUTED at the moment the credit becomes
  // real. `createCreditNote` checks this too, but its answer goes stale the
  // instant another draft is raised: a draft deliberately does not reserve
  // quantity (nothing in the system can discard one, so a reservation would
  // wedge the invoice for good), so two drafts can each claim the same unit
  // and only one of them may be let through. Without this, three drafts of a
  // whole invoice validated into three times the credit.
  await assertStillCreditable(tx, id, note);
  // The sale's invariant, mirrored. Validating a credit note puts the party
  // IN CREDIT until the money is handed back, and a store credit standing
  // against the party every stranger shares is money the next stranger can
  // spend. So for the counter's customer the cash leg is not optional:
  // `refundAccountId` names the drawer it comes out of, in this same
  // transaction. `refundAtCounter` is the way this is normally reached.
  if (note.customer?.isWalkIn && !opts.refundAccountId) {
    throw new InvoiceError("WALK_IN_REQUIRES_PAYMENT");
  }

  const returnToStock = opts.returnToStock ?? note.returnToStock;
  // Each line answers for itself: a return can perfectly well have two parts
  // going back to one warehouse and three to another, which is how they left.
  // `lineWarehouses` wins: it's the answer given at validation, which is later
  // than the builder's and is the one the user is looking at when the stock
  // moves. The line's stored warehouse is the fallback for callers that say
  // nothing; `warehouseId` is the last-resort whole-note fallback.
  const warehouseOf = (line: { id: string; warehouseId: string | null }) =>
    opts.lineWarehouses?.[line.id] ?? line.warehouseId ?? opts.warehouseId ?? null;
  if (returnToStock && note.lines.some((l) => l.productId && !warehouseOf(l))) {
    throw new InvoiceError("WAREHOUSE_REQUIRED");
  }

  // Keep the stored lines honest about where the goods went — or that they
  // went nowhere, when the note ends up money-only.
  if (returnToStock) {
    for (const l of note.lines) {
      const warehouseId = warehouseOf(l);
      if (l.productId && warehouseId && l.warehouseId !== warehouseId) {
        await tx.invoiceLine.update({ where: { id: l.id }, data: { warehouseId } });
      }
    }
  } else if (note.lines.some((l) => l.warehouseId)) {
    await tx.invoiceLine.updateMany({ where: { invoiceId: id }, data: { warehouseId: null } });
  }

  let lineNets = ZERO;
  let taxTotal = ZERO;
  for (const l of note.lines) {
    lineNets = lineNets.plus(l.lineSubtotal);
    taxTotal = taxTotal.plus(l.lineTax);
  }
  const isSale = note.direction === "SALE";
  // Goods sold at 1000 and let off 50 later come back for 950: the return
  // carries its share of the invoice's late discounts (#21) and takes it out of
  // its own subtotal, so the ledger, the refund cap and the margin report all
  // see what the customer was actually charged. Worked out here, at the moment
  // the return becomes real, against the invoice as it stands.
  let lateDiscount = ZERO;
  if (isSale && note.creditsInvoiceId) {
    await lockInvoice(tx, note.creditsInvoiceId);
    const parent = await tx.invoice.findUniqueOrThrow({
      where: { id: note.creditsInvoiceId },
      select: {
        total: true,
        lateDiscount: true,
        creditNotes: {
          where: { id: { not: note.id } },
          select: { status: true, total: true, lateDiscount: true },
        },
      },
    });
    lateDiscount = discountShareOf(money(lineNets.plus(taxTotal)), parent);
  }
  const subtotal = money(lineNets).minus(lateDiscount);
  const total = money(subtotal.plus(taxTotal));
  // Own sequence, SALE only — a purchase credit note is the VENDOR's document,
  // recorded not issued, exactly like a vendor bill.
  const number = isSale ? await nextRef(tx, "credit-note.number") : null;

  const totals = baseTotals(subtotal, money(taxTotal), note.exchangeRate, note.usdRate);
  const updated = await tx.invoice.update({
    where: { id },
    data: {
      status: "VALIDATED",
      number,
      returnToStock,
      subtotal,
      taxTotal: money(taxTotal),
      total,
      ...totals,
      bankRateDiffMain: bankRateDiffOf(note, note.lines),
      lateDiscount,
      lateDiscountBase: money(lateDiscount.times(note.exchangeRate)),
      lateDiscountMain: toMain(money(lateDiscount.times(note.exchangeRate)), note.usdRate),
      validatedAt: new Date(),
    },
  });

  // آجل leg: the balance comes DOWN by the credited amount. ADJUSTMENT, not
  // SETTLEMENT — no cash was involved, which is what SETTLEMENT records.
  // `overflow: "CROSS"`: if the invoice is already settled there is nothing
  // left to credit against, and the remainder opens on the OPPOSITE side —
  // the party is now our creditor, which is exactly right. That credit is
  // discharged by a refund (cash), either immediately below when the user
  // said so, or later via `refundCreditNote` — or simply carried against their
  // next document.
  if (total.greaterThan(0)) {
    const side = isSale ? "RECEIVABLE" : "PAYABLE";
    const row = await postCreditEntry(tx, {
      counterpartyId: note.customerId,
      currency: note.currency,
      direction: side,
      type: "ADJUSTMENT",
      amountDelta: total.negated(),
      overflow: "CROSS",
      sourceType: "CREDIT_NOTE",
      sourceId: note.id,
      // The return's own date, so a backdated return sits where it happened on
      // the statement — the same rule the invoice's ACCRUED entry follows.
      valueDate: note.date,
      description: `Credit note ${number ?? note.ref}`,
      userId,
    });
    // The row comes back on the OTHER side only when part of the return
    // crossed — that part is the credit this return opened, and the most any
    // refund on it may ever pay back. See Invoice.creditOpened.
    if (row.direction !== side) {
      updated.creditOpened = money(row.amountDelta);
      await tx.invoice.update({
        where: { id },
        data: { creditOpened: updated.creditOpened },
      });
    }
  }

  // The invoice it returns may now have nothing left to collect.
  if (isSale && note.creditsInvoiceId) await refreshSettledStatus(tx, note.creditsInvoiceId);

  // Stock leg: a sale return comes back IN, a purchase return goes back OUT
  // (which can fail on INSUFFICIENT_STOCK and roll the whole thing back).
  if (returnToStock) {
    for (const l of note.lines) {
      const warehouseId = warehouseOf(l);
      if (!l.productId || !warehouseId) continue; // free-text lines hold no stock
      await applyMovement(tx, {
        productId: l.productId,
        warehouseId,
        type: isSale ? "SALE_RETURN_IN" : "PURCHASE_RETURN_OUT",
        qtyDelta: isSale ? l.quantity : l.quantity.negated(),
        unitCostMain: await returnUnitCostMain(tx, note, l.productId),
        sourceType: "CREDIT_NOTE",
        sourceId: note.id,
        userId,
      });
    }
  }

  // The journal entry for the note itself, before any refund settles against it.
  await postSource(tx, "CREDIT_NOTE", note.id, { createdById: userId });

  // Cash leg, when the user said the money actually moved. It runs LAST and in
  // this same transaction, because it can only see the credit the ADJUSTMENT
  // above just created — and because a refund must not outlive a validation
  // that later fails on INSUFFICIENT_STOCK.
  //
  // The amount defaults to everything the note has genuinely put the party in
  // credit by. The return screen may ask for less (`refundAmount`), leaving the
  // rest as credit; asking for more is OVER_REFUND from `postRefund`, which
  // rolls the whole return back. The counter's customer always gets it all —
  // credit left on the party every stranger shares is the thing to avoid.
  if (opts.refundAccountId) {
    const refundable = Prisma.Decimal.min(
      await openCreditOf(tx, note.customerId, note.currency, refundDirection(note.direction)),
      refundRoomOf(updated),
    );
    const amount =
      opts.refundAmount === undefined || note.customer?.isWalkIn
        ? refundable
        : money(dec(opts.refundAmount));
    if (amount.greaterThan(0)) {
      const { cashTxnId } = await postRefund(
        tx,
        note.id,
        updated,
        {
          accountId: opts.refundAccountId,
          amount: amount.toString(),
          rate: opts.refundRate,
          date: opts.refundDate,
          externalRef: opts.externalRef,
        },
        userId,
      );
      // Re-read: `updated` was fetched before the refund posted, so its
      // `refundedAmount` still says zero. Returning it would have this
      // function report a note as unrefunded in the very call that refunded
      // it — the caller's own receipt would contradict the ledger.
      return { note: await tx.invoice.findUniqueOrThrow({ where: { id: note.id } }), cashTxnId };
    }
  }

  return { note: updated, cashTxnId: null };
}

// ===========================================================================
// Refunds (استرداد نقدي) — cash moving against a credit note, BOTH directions.
//
// A validated credit note reverses part of an invoice on the آجل ledger. When
// that invoice was already PAID, there is nothing left on that side to reverse,
// so the remainder CROSSES to the other side as a positive position — and that
// position is a real debt somebody owes in cash:
//
//   SALE      the customer's RECEIVABLE runs out, opening a PAYABLE → WE owe
//             THEM. Refunding pays cash OUT (REFUND_OUT), floor-guarded.
//   PURCHASE  the vendor's PAYABLE runs out, opening a RECEIVABLE → THEY owe
//             US. Refunding takes cash IN (REFUND_IN) — we return goods we
//             already paid for, and the vendor sends the money back.
//
// Both then post an ordinary SETTLEMENT against that crossed position. The only
// things that differ are the sign of the cash leg and which ledger direction is
// read, so the two share every line below rather than being written twice — the
// purchase half used to simply not exist, which is why returning goods on a paid
// vendor invoice left the money nowhere.
//
// Capped by BOTH the credit still outstanding on the ledger AND the credit this
// note itself opened (less what it already refunded), so neither an over-refund,
// a double refund nor a refund of somebody else's credit is possible.
// ===========================================================================

// What a return may still pay back: the credit IT opened, less what has already
// gone back. Not the return's total — a return that only came off what the party
// owed put nobody in credit, and refunding it would hand out credit some OTHER
// document opened (a payment kept on account, another return).
function refundRoomOf(note: { creditOpened: Prisma.Decimal; refundedAmount: Prisma.Decimal }) {
  return Prisma.Decimal.max(note.creditOpened.minus(note.refundedAmount), ZERO);
}

// Which ledger a note's credit lives on. A sale credits the customer's
// receivable; a purchase credits the vendor's payable.
function refundDirection(noteDirection: "SALE" | "PURCHASE") {
  return noteDirection === "SALE" ? ("RECEIVABLE" as const) : ("PAYABLE" as const);
}

// The credit currently outstanding in a currency (0 when the party is square or
// still owes us). `direction` names the side the ORIGINAL invoice sat on, so the
// credit that reverses it lives on the OPPOSITE side: a credit note against a
// paid sale leaves us owing the customer, which is a PAYABLE.
//
// This used to read the negative part of `direction`'s own balance. Buckets no
// longer go negative — `postCreditEntry` crosses the overflow instead — so the
// figure is now simply the other bucket's balance, read as it stands.
async function openCreditOf(
  tx: Prisma.TransactionClient,
  counterpartyId: string,
  currency: Currency,
  direction: "RECEIVABLE" | "PAYABLE",
): Promise<Prisma.Decimal> {
  const bal = await tx.creditBalance.findUnique({
    where: {
      counterpartyId_currency_direction: {
        counterpartyId,
        currency,
        direction: oppositeDirection(direction),
      },
    },
    select: { balance: true },
  });
  const balance = bal?.balance ?? ZERO;
  return balance.greaterThan(0) ? balance : ZERO;
}

// How much cash can still move on this credit note right now — the lesser of the
// outstanding credit on the ledger and the note's unrefunded total. Drives the
// Refund button's visibility and the dialog's prefilled amount; "0" for anything
// that can't be refunded (wrong type/status, or the party is square).
/**
 * The cash actually handed back against a credit note, for its settlement tab.
 *
 * Read off the ledger by `sourceType`/`sourceId` rather than through a relation,
 * because a refund has none: `refundCreditNote` writes an AccountTransaction and
 * moves `refundedAmount`, and deliberately creates no PaymentAllocation — a
 * refund is not an allocation against the note. Which meant, until this tab
 * existed, that a refund could be recorded and then never seen again on the
 * document it settled.
 *
 * `amountDelta` comes back signed as the ledger stores it (out on a sale, in on
 * a purchase); the row builder reads the direction off that sign.
 */
export async function listCreditNoteRefunds(noteId: string) {
  await enforce("invoices:read");
  return prisma.accountTransaction.findMany({
    where: { sourceType: "CREDIT_NOTE_REFUND", sourceId: noteId },
    select: {
      id: true,
      ref: true,
      externalRef: true,
      valueDate: true,
      amountDelta: true,
      amountDeltaMain: true,
      account: { select: { id: true, name: true, nameEn: true } },
    },
    orderBy: { valueDate: "asc" },
  });
}

export async function getCreditNoteRefundable(id: string): Promise<string> {
  await enforce("invoices:read");
  const note = await prisma.invoice.findUnique({
    where: { id },
    select: {
      type: true,
      direction: true,
      status: true,
      customerId: true,
      currency: true,
      total: true,
      refundedAmount: true,
      creditOpened: true,
    },
  });
  if (!note || note.type !== "CREDIT_NOTE" || note.status !== "VALIDATED") {
    return decimalToString(ZERO);
  }
  const credit = await openCreditOf(
    prisma,
    note.customerId,
    note.currency,
    refundDirection(note.direction),
  );
  const noteRoom = refundRoomOf(note);
  return decimalToString(Prisma.Decimal.min(credit, noteRoom));
}

/**
 * The same floor as `refundFloor`, as a `YYYY-MM-DD` string for the refund
 * dialog's date input — so the picker greys out the days the service would
 * reject rather than letting one be chosen and bounced.
 *
 * Null when there is nothing to bound (not a credit note, or it has no date and
 * no parent), which the input reads as "no minimum".
 */
export async function getCreditNoteRefundFloor(id: string): Promise<string | null> {
  await enforce("invoices:read");
  const note = await prisma.invoice.findUnique({
    where: { id },
    select: { type: true, date: true, creditsInvoiceId: true },
  });
  if (!note || note.type !== "CREDIT_NOTE") return null;
  const floor = await refundFloor(prisma, note);
  return floor ? floor.toISOString().slice(0, 10) : null;
}

// The fields a refund needs off the note. Selected once and shared, so the
// standalone entry point and the validate-time one can't drift apart.
const refundNoteSelect = {
  type: true,
  direction: true,
  status: true,
  customerId: true,
  currency: true,
  ref: true,
  number: true,
  total: true,
  refundedAmount: true,
  refundedAmountBase: true,
  creditOpened: true,
  exchangeRate: true,
  usdRate: true,
  // The note's own date and the invoice it credits, both only so the refund can
  // be date-checked: cash cannot leave before the credit that justifies it
  // exists, nor before the cash it is reversing came in. See `refundFloor`.
  date: true,
  creditsInvoiceId: true,
} satisfies Prisma.InvoiceSelect;

type RefundNote = Prisma.InvoiceGetPayload<{ select: typeof refundNoteSelect }>;

/**
 * Post one refund inside an EXISTING transaction. Both legs plus the note's
 * running refunded totals — the whole money movement, and the only place it
 * happens.
 *
 * It takes an open `tx` rather than opening its own because validating a credit
 * note can refund in the same breath (the user is asked at that moment whether
 * the vendor actually sent the money back). A refund posted in a second
 * transaction could survive a validation that then rolled back, leaving cash
 * against a draft note.
 *
 * `status` is NOT checked here: at validate time the note is being moved to
 * VALIDATED in this very transaction, so the row on disk still reads DRAFT.
 * Callers gate on status themselves.
 */
/**
 * The earliest day a refund on this note may be dated.
 *
 * Cash cannot be handed back before the events that justify it: the credit note
 * itself, and the customer's payments against the invoice it credits. A refund
 * dated ahead of the receipt it reverses reads, on any statement, as money going
 * out before it ever came in — which is what the payments tab was showing (a
 * credit note refunded on the 6th against a payment banked on the 7th).
 *
 * Null when there is nothing to be ahead of. Only VALIDATED notes get here, so
 * the note's own date is always part of it in practice.
 */
async function refundFloor(
  tx: Prisma.TransactionClient,
  note: { date: Date; creditsInvoiceId: string | null },
): Promise<Date | null> {
  const dates: Date[] = [note.date];
  if (note.creditsInvoiceId) {
    const paid = await tx.paymentAllocation.findMany({
      where: { invoiceId: note.creditsInvoiceId },
      select: { cashTxn: { select: { valueDate: true } } },
    });
    for (const a of paid) if (a.cashTxn) dates.push(a.cashTxn.valueDate);
  }
  return dates.reduce<Date | null>((max, d) => (!max || d > max ? d : max), null);
}

/**
 * Compared by DAY, not by instant. A payment entered without a date is stamped
 * at the moment it was typed, while a refund dated through the picker arrives at
 * midnight — so an instant comparison would reject refunding on the very day the
 * money came in, which is the commonest case there is.
 */
function beforeDay(candidate: Date, floor: Date) {
  const day = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return day(candidate) < day(floor);
}

async function postRefund(
  tx: Prisma.TransactionClient,
  noteId: string,
  note: RefundNote,
  input: { accountId: string; amount: string; rate?: string; date?: string; note?: string; externalRef?: string },
  userId: string | null,
) {
  const isSale = note.direction === "SALE";
  const direction = refundDirection(note.direction);

  const account = await tx.bankAccount.findUnique({
    where: { id: input.accountId },
    select: { currency: true },
  });
  if (!account) throw new InvoiceError("ACCOUNT_NOT_FOUND");
  const amount = money(dec(input.amount));
  const credit = await openCreditOf(tx, note.customerId, note.currency, direction);
  const maxRefund = Prisma.Decimal.min(credit, refundRoomOf(note));
  if (amount.greaterThan(maxRefund)) throw new InvoiceError("OVER_REFUND");

  const valueDate = input.date ? new Date(input.date) : null;
  // Ordering, checked against the same instant the ledger will actually record:
  // an undated refund is posted "now", and now can still be earlier than a
  // forward-dated payment.
  const floor = await refundFloor(tx, note);
  if (floor && beforeDay(valueDate ?? new Date(), floor)) {
    // The floor comes back as the `YYYY-MM-DD` the picker speaks, so the message
    // names a day the user can actually select.
    throw new InvoiceError("REFUND_BEFORE_SETTLEMENT", floor.toISOString().slice(0, 10));
  }
  // What the counter took is what it gives back: the same dinars, at the sale's
  // own rate. Everyone else is owed the document's currency, so paying it in
  // another needs the rate of the day.
  const taken =
    account.currency === note.currency
      ? null
      : await tx.paymentAllocation.findFirst({
          where: {
            invoiceId: note.creditsInvoiceId ?? "",
            invoice: { customer: { isWalkIn: true } },
            cashTxn: { account: { currency: account.currency } },
          },
          select: { amount: true, cashTxn: { select: { amountDelta: true } } },
        });
  const rate = taken?.cashTxn
    ? taken.cashTxn.amountDelta.dividedBy(taken.amount)
    : resolveRate(note.currency, account.currency, input.rate);
  const cash = money(amount.times(rate));
  const fx = await settlementRates(tx, {
    documentCurrency: note.currency,
    accountCurrency: account.currency,
    rate,
    on: valueDate ?? new Date(),
  });
  const label = `Refund ${note.number ?? note.ref}`;
  // Measured at the NOTE's frozen rate: a refund reverses a credit that was
  // itself booked against the invoice's rate, so measuring it at today's rate
  // would leave a residue in base on a document that fully reverses in its own
  // currency.
  const refundBase = toBase(amount, note.exchangeRate);

  // Cash leg. OUT on a sale (we hand money back, floor-guarded like any
  // withdrawal); IN on a purchase (the vendor returns what we paid).
  const cashTxn = await postTransaction(tx, {
    accountId: input.accountId,
    type: isSale ? "REFUND_OUT" : "REFUND_IN",
    amountDelta: isSale ? cash.negated() : cash,
    counterpartyId: note.customerId,
    sourceType: "CREDIT_NOTE_REFUND",
    sourceId: noteId,
    valueDate,
    description: input.note ?? label,
    externalRef: input.externalRef ?? null,
    userId,
    exchangeRate: account.currency === note.currency ? note.exchangeRate : fx.accountToBase,
    usdRate: fx.usdRate,
  });

  // آجل leg: pay down the credit we owe them, on the side it actually sits on.
  //
  // The credit note crossed the overflow to `oppositeDirection(direction)` as a
  // positive position, so a refund is now an ORDINARY settlement of an ordinary
  // debt — a negative delta against a positive balance, needing no escape hatch.
  // `maxRefund` above already caps it at the open credit, and postCreditEntry's
  // own floor holds independently, so a partial refund simply leaves a smaller
  // positive balance behind.
  await postCreditEntry(tx, {
    counterpartyId: note.customerId,
    currency: note.currency,
    direction: oppositeDirection(direction),
    type: "SETTLEMENT",
    amountDelta: amount.negated(),
    cashTxnId: cashTxn.id,
    sourceType: "CREDIT_NOTE_REFUND",
    sourceId: noteId,
    description: label,
    userId,
    exchangeRate: note.exchangeRate,
  });

  const updated = await tx.invoice.update({
    where: { id: noteId },
    data: {
      refundedAmount: money(note.refundedAmount.plus(amount)),
      refundedAmountBase: note.refundedAmountBase.plus(refundBase),
      refundedAmountMain: toMain(note.refundedAmountBase.plus(refundBase), note.usdRate),
    },
  });
  await postSource(tx, "CREDIT_NOTE_REFUND", cashTxn.id, { createdById: userId });
  return { ...updated, cashTxnId: cashTxn.id };
}

// Settle cash against a validated credit note, either direction. See the section
// header for what "either direction" means to the signs.
export async function refundCreditNote(input: RefundInput) {
  await enforce("invoices:update");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const note = await tx.invoice.findUnique({
      where: { id: input.creditNoteId },
      select: refundNoteSelect,
    });
    if (!note) throw new InvoiceError("INVOICE_NOT_FOUND");
    if (note.type !== "CREDIT_NOTE" || note.status !== "VALIDATED") {
      throw new InvoiceError("NOT_REFUNDABLE");
    }
    return postRefund(tx, input.creditNoteId, note, input, user?.id ?? null);
  });
}
