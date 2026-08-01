import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeWarehouse } from "../helpers/fixtures";
import { makeValidatedInvoice, reload, setupSale } from "../helpers/invoice-flow";
import { creditNoteDisplayStatus } from "@/modules/invoices/credit-note-status";
import {
  InvoiceError,
  createCreditNote,
  getInvoiceCreditables,
  refundCreditNote,
  registerPayment,
  validateCreditNote,
} from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// Credit notes: the restock decision, and refund progress.
//
// Two invariants that had gone wrong in the UI and are pinned here instead:
//   • The restock flag decides whether stock moves, and nothing moves until
//     validation — so it must remain CHANGEABLE right up to that step, in both
//     directions, with the stored lines kept honest about where goods went.
//   • A credit note's stored status never leaves VALIDATED; "paid" for a note
//     means refunded. Anything showing a note's payment state has to derive it,
//     or a fully refunded note reads Unpaid forever.
// ---------------------------------------------------------------------------

async function firstCreditableLine(invoiceId: string) {
  const rows = await getInvoiceCreditables(invoiceId);
  return rows[0]!;
}

async function movementCount(sourceId: string) {
  return prisma.stockMovement.count({ where: { sourceType: "CREDIT_NOTE", sourceId } });
}

async function noteLines(noteId: string) {
  return prisma.invoiceLine.findMany({
    where: { invoiceId: noteId },
    select: { warehouseId: true, productId: true },
  });
}

describe("credit note restock decision", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("a money-only draft can be turned into a real return at validation", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 4, unitPrice: 25 }]);
    const line = await firstCreditableLine(invoice.id);

    // Created with the box unticked, so the lines carry no warehouse at all.
    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line.lineId, quantity: "4" }],
    });
    expect((await noteLines(note.id)).every((l) => l.warehouseId === null)).toBe(true);

    await validateCreditNote(note.id, {
      returnToStock: true,
      warehouseId: setup.warehouseId,
    });

    const after = await reload(note.id);
    expect(after.returnToStock).toBe(true);
    // The warehouse chosen at validation is written back onto the lines, so the
    // document records where the goods actually landed.
    expect((await noteLines(note.id)).map((l) => l.warehouseId)).toEqual([setup.warehouseId]);
    expect(await movementCount(note.id)).toBe(1);

    const level = await prisma.stockLevel.findUniqueOrThrow({
      where: {
        productId_warehouseId: { productId: setup.productId, warehouseId: setup.warehouseId },
      },
      select: { quantity: true },
    });
    expect(level.quantity.equals(dec(4))).toBe(true);
  });

  it("a restocking draft can be turned back into a money-only credit at validation", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 4, unitPrice: 25 }]);
    const line = await firstCreditableLine(invoice.id);

    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: true,
      lines: [
        { invoiceLineId: line.lineId, quantity: "4", warehouseId: setup.warehouseId },
      ],
    });

    await validateCreditNote(note.id, { returnToStock: false });

    const after = await reload(note.id);
    expect(after.returnToStock).toBe(false);
    // No stock moved, and the lines no longer claim a destination.
    expect(await movementCount(note.id)).toBe(0);
    expect((await noteLines(note.id)).every((l) => l.warehouseId === null)).toBe(true);
  });

  it("turning restock on with nowhere to put the goods is refused", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 4, unitPrice: 25 }]);
    const line = await firstCreditableLine(invoice.id);

    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line.lineId, quantity: "4" }],
    });

    await expect(validateCreditNote(note.id, { returnToStock: true })).rejects.toThrow(
      InvoiceError,
    );
    // Nothing partially applied: still a draft, still no movements.
    expect((await reload(note.id)).status).toBe("DRAFT");
    expect(await movementCount(note.id)).toBe(0);
  });

  it("returns each line to the warehouse it names, not to one warehouse for the note", async () => {
    const setup = await setupSale();
    const other = await makeWarehouse();
    const { invoice } = await makeValidatedInvoice(setup, [
      { quantity: 3, unitPrice: 25 },
      { quantity: 2, unitPrice: 25 },
    ]);
    const [a, b] = await getInvoiceCreditables(invoice.id);

    // Two parts of one return going back to two different places, because that
    // is where they left from. The old validate dialog asked for a single
    // warehouse and could not express this at all.
    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: true,
      lines: [
        { invoiceLineId: a!.lineId, quantity: "3", warehouseId: setup.warehouseId },
        { invoiceLineId: b!.lineId, quantity: "2", warehouseId: other.id },
      ],
    });

    // The lines already answer per line, so the whole-note fallback has nothing
    // to say — pass one and watch it be ignored.
    await validateCreditNote(note.id, {
      returnToStock: true,
      warehouseId: setup.warehouseId,
    });

    const levels = await prisma.stockLevel.findMany({
      where: { productId: setup.productId },
      select: { warehouseId: true, quantity: true },
    });
    const at = (id: string) => levels.find((l) => l.warehouseId === id)?.quantity ?? dec(0);
    expect(at(setup.warehouseId).equals(dec(3))).toBe(true);
    expect(at(other.id).equals(dec(2))).toBe(true);
  });

  it("fills only the gaps when a money-only draft becomes a multi-warehouse return", async () => {
    const setup = await setupSale();
    const other = await makeWarehouse();
    const { invoice } = await makeValidatedInvoice(setup, [
      { quantity: 3, unitPrice: 25 },
      { quantity: 2, unitPrice: 25 },
    ]);
    const [a, b] = await getInvoiceCreditables(invoice.id);

    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [
        { invoiceLineId: a!.lineId, quantity: "3" },
        { invoiceLineId: b!.lineId, quantity: "2" },
      ],
    });

    // Nothing was decided at creation, so the dialog asks per line — and the
    // answer is still allowed to differ line by line.
    const lines = await prisma.invoiceLine.findMany({
      where: { invoiceId: note.id },
      orderBy: { description: "asc" },
    });
    await validateCreditNote(note.id, {
      returnToStock: true,
      lineWarehouses: {
        [lines[0]!.id]: setup.warehouseId,
        [lines[1]!.id]: other.id,
      },
    });

    const levels = await prisma.stockLevel.findMany({
      where: { productId: setup.productId },
      select: { warehouseId: true, quantity: true },
    });
    const at = (id: string) => levels.find((l) => l.warehouseId === id)?.quantity ?? dec(0);
    expect(at(setup.warehouseId).equals(dec(3))).toBe(true);
    expect(at(other.id).equals(dec(2))).toBe(true);
  });

  it("the warehouse answered at validation overrides the one the draft named", async () => {
    const setup = await setupSale();
    const other = await makeWarehouse();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 3, unitPrice: 25 }]);
    const line = await firstCreditableLine(invoice.id);

    // Built as a return to the main store…
    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: true,
      lines: [
        { invoiceLineId: line.lineId, quantity: "3", warehouseId: setup.warehouseId },
      ],
    });

    // …but the goods actually came back to the branch, and validation is the
    // last moment anyone can say so before the stock moves.
    const [noteLine] = await prisma.invoiceLine.findMany({ where: { invoiceId: note.id } });
    await validateCreditNote(note.id, {
      returnToStock: true,
      lineWarehouses: { [noteLine!.id]: other.id },
    });

    const levels = await prisma.stockLevel.findMany({
      where: { productId: setup.productId },
      select: { warehouseId: true, quantity: true },
    });
    const at = (id: string) => levels.find((l) => l.warehouseId === id)?.quantity ?? dec(0);
    expect(at(other.id).equals(dec(3))).toBe(true);
    expect(at(setup.warehouseId).equals(dec(0))).toBe(true);
    // And the line is corrected too, so the document agrees with the ledger.
    expect((await noteLines(note.id)).map((l) => l.warehouseId)).toEqual([other.id]);
  });

  it("omitting the option keeps whatever the draft was built with", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 2, unitPrice: 25 }]);
    const line = await firstCreditableLine(invoice.id);

    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: true,
      lines: [
        { invoiceLineId: line.lineId, quantity: "2", warehouseId: setup.warehouseId },
      ],
    });

    await validateCreditNote(note.id);

    expect((await reload(note.id)).returnToStock).toBe(true);
    expect(await movementCount(note.id)).toBe(1);
  });
});

describe("credit note refund progress", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("a refunded note reads PAID from its derived status while the row stays VALIDATED", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 100 }]);

    // Pay in full first: that's what leaves the customer in credit once the note
    // is validated, which is what makes a refund possible at all.
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "100" }],
    });

    const line = await firstCreditableLine(invoice.id);
    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line.lineId, quantity: "1" }],
    });
    await validateCreditNote(note.id, { returnToStock: false });

    const beforeRefund = await reload(note.id);
    expect(creditNoteDisplayStatus(beforeRefund)).toBe("VALIDATED");

    await refundCreditNote({
      creditNoteId: note.id,
      accountId: setup.accountId,
      amount: "40",
    });
    expect(creditNoteDisplayStatus(await reload(note.id))).toBe("PARTIALLY_PAID");

    await refundCreditNote({
      creditNoteId: note.id,
      accountId: setup.accountId,
      amount: "60",
    });

    const settled = await reload(note.id);
    // The stored status is deliberately untouched by refunds — which is exactly
    // why every surface has to derive the chip rather than read `status`.
    expect(settled.status).toBe("VALIDATED");
    expect(settled.refundedAmount.equals(dec(100))).toBe(true);
    expect(creditNoteDisplayStatus(settled)).toBe("PAID");
  });
});
