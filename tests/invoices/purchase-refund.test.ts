import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { createAccount } from "@/modules/banking/service";
import {
  confirmOrder,
  createCreditNote,
  createInvoiceFromPO,
  createPurchaseOrder,
  getCreditNoteRefundable,
  getInvoiceCreditables,
  getOrderReceivables,
  payVendor,
  receivePurchaseOrder,
  refundCreditNote,
  validateCreditNote,
  validateVendorInvoice,
} from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// Returning goods on a PAID vendor invoice has to bring the MONEY back too.
//
// The reported bug: pay a vendor invoice in full, return some of the goods,
// and the stock moved and the آجل ledger moved — but the bank account never
// did. `refundCreditNote` rejected anything that wasn't a SALE note, so the
// purchase half of the flow simply had no cash leg to run.
//
// These pin the mirror: cash comes IN (REFUND_IN), the negative PAYABLE is
// settled back toward zero, and the two routes to it — at validation, or
// afterwards — agree.
// ---------------------------------------------------------------------------

const OPENING = 10000;

async function setup() {
  const [vendor, product, warehouse] = await Promise.all([
    makeThirdParty(),
    makeProduct(),
    makeWarehouse(),
  ]);
  const account = await createAccount({
    name: "الصندوق",
    type: "CASH",
    currency: "LYD",
    isDefault: false,
    openingBalance: String(OPENING),
  });
  return {
    vendorId: vendor.id,
    productId: product.id,
    warehouseId: warehouse.id,
    accountId: account.id,
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;

/** A VALIDATED vendor invoice for 10 units at 50 (=500, no tax). */
async function vendorInvoice(s: Setup, vendorRef: string) {
  const order = await createPurchaseOrder({
    customerId: s.vendorId,
    currency: "LYD",
    discountPct: "0",
    lines: [
      {
        productId: s.productId,
        description: "Part",
        quantity: "10",
        unitPrice: "50",
        discountPct: "0",
        taxRate: "0",
      },
    ],
  });
  await confirmOrder(order.id);
  const draft = await createInvoiceFromPO(order.id);
  const invoice = await validateVendorInvoice(draft.id, vendorRef);
  return { order, invoice };
}

/** Take the goods in, so a return has something to send back out. */
async function receiveAll(orderId: string, s: Setup) {
  const outstanding = (await getOrderReceivables(orderId)).filter((r) => Number(r.remaining) > 0);
  await receivePurchaseOrder({
    orderId,
    lines: outstanding.map((r) => ({
      productId: r.productId,
      warehouseId: s.warehouseId,
      quantity: r.remaining,
    })),
  });
}

/**
 * The reported scenario end to end: goods received, invoice paid in full. This
 * is the state in which a return has to give money back.
 */
async function paidVendorInvoice(s: Setup) {
  const { order, invoice } = await vendorInvoice(s, "V-1");
  await receiveAll(order.id, s);
  await payVendor({
    customerId: s.vendorId,
    accountId: s.accountId,
    allocations: [{ invoiceId: invoice.id, amount: "500" }],
  });
  return invoice;
}

const balanceOf = async (accountId: string) =>
  (await prisma.bankAccount.findUniqueOrThrow({ where: { id: accountId } })).balance;

const payableOf = async (counterpartyId: string) =>
  (
    await prisma.creditBalance.findUnique({
      where: {
        counterpartyId_currency_direction: {
          counterpartyId,
          currency: "LYD",
          direction: "PAYABLE",
        },
      },
    })
  )?.balance ?? dec(0);

// Where a vendor credit now sits. A credit note against a PAID purchase runs
// the payable out and crosses the remainder here: the vendor owes US.
const receivableOf = async (counterpartyId: string) =>
  (
    await prisma.creditBalance.findUnique({
      where: {
        counterpartyId_currency_direction: {
          counterpartyId,
          currency: "LYD",
          direction: "RECEIVABLE",
        },
      },
    })
  )?.balance ?? dec(0);

/** A DRAFT purchase credit note for `quantity` units off the invoice. */
async function draftNote(invoiceId: string, quantity: string, warehouseId?: string) {
  const [line] = await getInvoiceCreditables(invoiceId);
  return createCreditNote({
    invoiceId,
    returnToStock: Boolean(warehouseId),
    lines: [{ invoiceLineId: line!.lineId, quantity, warehouseId }],
  });
}

describe("purchase credit note refunds", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("an invoice with nothing left to pay is PAID, whichever came first", async () => {
    for (const paidFirst of [true, false]) {
      const s = await setup();
      const { order, invoice } = await vendorInvoice(s, `V-${paidFirst}`);
      await receiveAll(order.id, s);
      const pay = () =>
        payVendor({
          customerId: s.vendorId,
          accountId: s.accountId,
          allocations: [{ invoiceId: invoice.id, amount: "400" }],
        });
      const giveBack = async () => {
        const [line] = await getInvoiceCreditables(invoice.id);
        const note = await createCreditNote({
          invoiceId: invoice.id,
          returnToStock: true,
          lines: [{ invoiceLineId: line.lineId, quantity: "2", warehouseId: s.warehouseId }],
        });
        await validateCreditNote(note.id, { returnToStock: true, warehouseId: s.warehouseId });
      };
      if (paidFirst) {
        await pay();
        await giveBack();
      } else {
        await giveBack();
        await pay();
      }
      const after = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
      expect(after.status).toBe("PAID");
    }
  });

  it("settling in cash at validation brings the money back into the account", async () => {
    const s = await setup();
    const invoice = await paidVendorInvoice(s);
    // 500 went out to the vendor.
    expect((await balanceOf(s.accountId)).equals(dec(OPENING - 500))).toBe(true);

    // Return 4 of the 10 units — 200 back.
    const note = await draftNote(invoice.id, "4", s.warehouseId);
    await validateCreditNote(note.id, {
      returnToStock: true,
      warehouseId: s.warehouseId,
      refundAccountId: s.accountId,
    });

    // The cash leg is the whole point: money came IN, not out.
    expect((await balanceOf(s.accountId)).equals(dec(OPENING - 300))).toBe(true);
    const cash = await prisma.accountTransaction.findFirstOrThrow({
      where: { sourceType: "CREDIT_NOTE_REFUND", sourceId: note.id },
    });
    expect(cash.type).toBe("REFUND_IN");
    // Signed: POSITIVE, because the money is arriving. This is the single
    // assertion that separates the fix from the bug it replaced.
    expect(cash.amountDelta.equals(dec(200))).toBe(true);

    // And the vendor is square again: the note's credit was discharged in full,
    // so nothing is left hanging on the الآجل ledger or on the note.
    expect((await payableOf(s.vendorId)).equals(dec(0))).toBe(true);
    const reloaded = await prisma.invoice.findUniqueOrThrow({ where: { id: note.id } });
    expect(reloaded.refundedAmount.equals(dec(200))).toBe(true);
    expect(await getCreditNoteRefundable(note.id)).toBe("0");
  });

  it("leaving it as credit moves no cash, and it can still be refunded later", async () => {
    const s = await setup();
    const invoice = await paidVendorInvoice(s);
    const afterPayment = await balanceOf(s.accountId);

    const note = await draftNote(invoice.id, "4", s.warehouseId);
    await validateCreditNote(note.id, { returnToStock: true, warehouseId: s.warehouseId });

    // Nothing moved — the credit is carried against the vendor's next purchase.
    expect((await balanceOf(s.accountId)).equals(afterPayment)).toBe(true);
    expect((await payableOf(s.vendorId)).equals(dec(0))).toBe(true);
    expect((await receivableOf(s.vendorId)).equals(dec(200))).toBe(true);
    expect(await getCreditNoteRefundable(note.id)).toBe("200");

    // Changing your mind later reaches the same place as settling at validation.
    await refundCreditNote({
      creditNoteId: note.id,
      accountId: s.accountId,
      amount: "200",
    });
    expect((await balanceOf(s.accountId)).equals(afterPayment.plus(dec(200)))).toBe(true);
    expect((await receivableOf(s.vendorId)).equals(dec(0))).toBe(true);
  });

  it("refunds partially, and never beyond what the vendor actually owes back", async () => {
    const s = await setup();
    const invoice = await paidVendorInvoice(s);
    const afterPayment = await balanceOf(s.accountId);

    const note = await draftNote(invoice.id, "4", s.warehouseId);
    await validateCreditNote(note.id, { returnToStock: true, warehouseId: s.warehouseId });

    // A partial refund leaves 80 still standing on the crossed receivable, which
    // is an ordinary positive balance — nothing here needs an escape hatch.
    await refundCreditNote({ creditNoteId: note.id, accountId: s.accountId, amount: "120" });
    expect((await balanceOf(s.accountId)).equals(afterPayment.plus(dec(120)))).toBe(true);
    expect((await receivableOf(s.vendorId)).equals(dec(80))).toBe(true);
    expect(await getCreditNoteRefundable(note.id)).toBe("80");

    // The remaining 80 is the ceiling; anything above it is refused outright.
    await expect(
      refundCreditNote({ creditNoteId: note.id, accountId: s.accountId, amount: "81" }),
    ).rejects.toThrow(/OVER_REFUND/);
    expect((await balanceOf(s.accountId)).equals(afterPayment.plus(dec(120)))).toBe(true);
  });

  it("an UNPAID purchase invoice creates no refundable credit", async () => {
    const s = await setup();
    // Same flow, but the vendor was never paid — the note just cancels part of
    // what is owed, so there is no cash to come back.
    const { order, invoice } = await vendorInvoice(s, "V-2");
    await receiveAll(order.id, s);

    const note = await draftNote(invoice.id, "4", s.warehouseId);
    await validateCreditNote(note.id, {
      returnToStock: true,
      warehouseId: s.warehouseId,
      // Asking for cash is harmless: there is no credit to settle, so the
      // refund is skipped rather than manufacturing a payment.
      refundAccountId: s.accountId,
    });

    expect((await balanceOf(s.accountId)).equals(dec(OPENING))).toBe(true);
    expect((await payableOf(s.vendorId)).equals(dec(300))).toBe(true);
    expect(await getCreditNoteRefundable(note.id)).toBe("0");
  });
});
