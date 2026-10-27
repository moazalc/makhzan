import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import { invoiceRemaining } from "@/lib/invoice-remaining";
import {
  InvoiceError,
  createCreditNote,
  getInvoiceCreditables,
  refundCreditNote,
  registerPayment,
  validateCreditNote,
} from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// What a sale still owes once a return has been paid back in cash.
//
// The invoice's balance used to read `total − paid − credited`, which treats a
// credit note as a permanent reduction of the receivable. It is not: it is a
// credit the customer holds, and handing the cash back EXTINGUISHES it. Sell
// 191, collect 191, return the goods, refund the 191 — the money is square and
// the invoice should say so. Before this, it said the customer was 191 in
// credit and the payments tab footed to 382 settled against a 191 total.
//
// The second invariant is the ordering: cash cannot be handed back before the
// cash it reverses came in, so a refund may not be dated ahead of the payment
// or of the note it settles.
// ---------------------------------------------------------------------------

async function balanceOf(invoiceId: string) {
  const invoice = await prisma.invoice.findUniqueOrThrow({
    where: { id: invoiceId },
    select: {
      total: true,
      paidAmount: true,
      lateDiscount: true,
      creditNotes: { select: { status: true, total: true, refundedAmount: true } },
    },
  });
  return invoiceRemaining(invoice);
}

/** Sell → collect in full → return the lot → validate the note. */
async function soldAndReturned(options: { paid?: string; payDate?: string } = {}) {
  const setup = await setupSale();
  const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 191 }]);

  await registerPayment({
    customerId: setup.customerId,
    accountId: setup.accountId,
    date: options.payDate,
    allocations: [{ invoiceId: invoice.id, amount: options.paid ?? "191" }],
  });

  const [line] = await getInvoiceCreditables(invoice.id);
  const note = await createCreditNote({
    invoiceId: invoice.id,
    returnToStock: false,
    lines: [{ invoiceLineId: line!.lineId, quantity: "1" }],
  });
  await validateCreditNote(note.id, { returnToStock: false });
  // The return happens on the payment's day. Left at "now", the note's own date
  // becomes the refund floor and outruns the fixed payment dates below as soon
  // as the calendar passes them.
  if (options.payDate) {
    await prisma.invoice.update({
      where: { id: note.id },
      data: { date: new Date(options.payDate) },
    });
  }
  return { setup, invoice, note };
}

describe("a refunded credit note leaves the invoice square", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("does not leave the customer in credit once the cash is handed back", async () => {
    const { setup, invoice, note } = await soldAndReturned();

    // Validated but not yet refunded: the customer really IS 191 in credit, and
    // the negative balance is the honest statement of that.
    expect((await balanceOf(invoice.id)).equals(dec(-191))).toBe(true);

    await refundCreditNote({
      creditNoteId: note.id,
      accountId: setup.accountId,
      amount: "191",
    });

    // Cash back in the customer's hand cancels the credit. Nothing is owed in
    // either direction.
    expect((await balanceOf(invoice.id)).isZero()).toBe(true);
  });

  it("counts a partial refund for exactly what was handed back", async () => {
    const { setup, invoice, note } = await soldAndReturned();

    await refundCreditNote({
      creditNoteId: note.id,
      accountId: setup.accountId,
      amount: "50",
    });

    // 191 credited, 50 of it returned — 141 of credit is still outstanding.
    expect((await balanceOf(invoice.id)).equals(dec(-141))).toBe(true);
  });
});

describe("a refund cannot be dated before the cash it reverses", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("rejects a refund dated before the payment that created the credit", async () => {
    const { setup, note } = await soldAndReturned({ payDate: "2026-09-07" });

    await expect(
      refundCreditNote({
        creditNoteId: note.id,
        accountId: setup.accountId,
        amount: "191",
        date: "2026-09-06",
      }),
    ).rejects.toMatchObject({ code: "REFUND_BEFORE_SETTLEMENT" });
  });

  it("accepts a refund dated on the payment's own day", async () => {
    const { setup, invoice, note } = await soldAndReturned({ payDate: "2026-09-07" });

    await refundCreditNote({
      creditNoteId: note.id,
      accountId: setup.accountId,
      amount: "191",
      date: "2026-09-07",
    });

    expect((await balanceOf(invoice.id)).isZero()).toBe(true);
  });

  it("allows the whole cycle to happen today — sold, returned and refunded", async () => {
    // The commonest case there is, and the one the floor must not get in the
    // way of: the customer buys, changes their mind, and walks out with their
    // money the same afternoon. Nothing here carries an explicit date, so the
    // payment is stamped at the instant it was typed and the refund at the
    // instant it was posted — a few milliseconds LATER, but the picker submits
    // midnight, which is earlier. That is why the floor compares whole days.
    const { setup, invoice, note } = await soldAndReturned();

    await refundCreditNote({
      creditNoteId: note.id,
      accountId: setup.accountId,
      amount: "191",
      date: new Date().toISOString().slice(0, 10),
    });

    expect((await balanceOf(invoice.id)).isZero()).toBe(true);
  });

  it("allows a refund posted with no date at all", async () => {
    // The refund-at-validation shortcut takes this path: it never asks for a
    // date, so the guard has to judge "now" against the same floor without
    // tripping over a payment banked earlier the same day.
    const { setup, invoice, note } = await soldAndReturned();

    await refundCreditNote({
      creditNoteId: note.id,
      accountId: setup.accountId,
      amount: "191",
    });

    expect((await balanceOf(invoice.id)).isZero()).toBe(true);
  });

  it("carries the earliest allowed day, so the message can name it", async () => {
    // The blocking date usually sits on ANOTHER document — a payment banked on
    // the invoice, not on the note being refunded — so "too early" on its own
    // leaves the reader with nothing to correct. The detail rides on the error
    // and the dialog substitutes it into the sentence.
    const { setup, note } = await soldAndReturned({ payDate: "2026-09-18" });

    await expect(
      refundCreditNote({
        creditNoteId: note.id,
        accountId: setup.accountId,
        amount: "191",
        date: "2026-09-06",
      }),
    ).rejects.toMatchObject({
      code: "REFUND_BEFORE_SETTLEMENT",
      detail: "2026-09-18",
    });
  });

  it("is a domain error, so the dialog can name the day instead of crashing", async () => {
    const { setup, note } = await soldAndReturned({ payDate: "2026-09-07" });

    await expect(
      refundCreditNote({
        creditNoteId: note.id,
        accountId: setup.accountId,
        amount: "191",
        date: "2026-01-01",
      }),
    ).rejects.toBeInstanceOf(InvoiceError);
  });
});
