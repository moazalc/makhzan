import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { makeValidatedInvoice, reload, setupSale } from "../helpers/invoice-flow";
import { returnStatus } from "@/modules/invoices/credit-note-status";
import { applyMovement } from "@/modules/warehouses/service";
import {
  InvoiceError,
  confirmOrder,
  createCreditNote,
  createInvoiceFromPO,
  createPurchaseOrder,
  deliverInvoice,
  getOrderReceivables,
  receivePurchaseOrder,
  validateVendorInvoice,
  discardCreditNote,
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

// The 3-unit and 2-unit lines of a two-line invoice. getInvoiceCreditables
// reads the lines unordered, so picking them by position flakes.
async function linesByQuantity(invoiceId: string) {
  const rows = await getInvoiceCreditables(invoiceId);
  const byQty = (q: string) => rows.find((r) => dec(r.invoiced).equals(dec(q)));
  return [byQty("3"), byQty("2")] as const;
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
    const [a, b] = await linesByQuantity(invoice.id);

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
    const [a, b] = await linesByQuantity(invoice.id);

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
      // The 3-unit line first: both lines share a description, so ordering by
      // it left the pair in whatever order Postgres returned them.
      orderBy: { quantity: "desc" },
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

  it("a refunded return reads REFUNDED from its derived status while the row stays VALIDATED", async () => {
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
    expect(returnStatus(beforeRefund)).toBe("CREDIT");

    await refundCreditNote({
      creditNoteId: note.id,
      accountId: setup.accountId,
      amount: "40",
    });
    expect(returnStatus(await reload(note.id))).toBe("PARTLY_REFUNDED");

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
    expect(returnStatus(settled)).toBe("REFUNDED");
  });
});

describe("stacked draft credit notes cannot over-credit an invoice", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  // Creation now refuses an overlapping draft, so this can no longer be reached
  // through the API — but it is still the state of every invoice that collected
  // stacked drafts BEFORE drafts reserved anything, and those drafts are still
  // sitting there waiting to be validated. Validation is the last line, and it
  // has to hold on its own: it recomputes what is left rather than trusting the
  // draft's own arithmetic, which was captured whenever it happened to be built.
  it("refuses to validate a draft whose units were credited after it was raised", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 2, unitPrice: 55 }]);
    const line = await firstCreditableLine(invoice.id);

    const first = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line.lineId, quantity: "1" }],
    });
    const stale = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line.lineId, quantity: "1" }],
    });
    // Widened behind the guard's back, standing in for a draft raised when
    // nothing stopped it claiming the whole line.
    await prisma.invoiceLine.updateMany({
      where: { invoiceId: stale.id },
      data: { quantity: dec(2) },
    });

    await validateCreditNote(first.id, { returnToStock: false });

    await expect(
      validateCreditNote(stale.id, { returnToStock: false }),
    ).rejects.toMatchObject({ code: "CREDIT_MISMATCH" });

    // One unit credited, for what was actually sold.
    const validated = await prisma.invoice.findMany({
      where: { creditsInvoiceId: invoice.id, status: "VALIDATED" },
      select: { total: true },
    });
    expect(validated.reduce((s, c) => s + Number(c.total), 0)).toBe(55);
  });

  it("still lets a second note credit the units the first one left", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 3, unitPrice: 55 }]);
    const line = await firstCreditableLine(invoice.id);

    const first = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line.lineId, quantity: "1" }],
    });
    const second = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line.lineId, quantity: "2" }],
    });

    // Partial returns arriving separately are ordinary; the guard must only
    // catch the OVERLAP, never a legitimate second instalment.
    await validateCreditNote(first.id, { returnToStock: false });
    await validateCreditNote(second.id, { returnToStock: false });

    expect((await reload(second.id)).status).toBe("VALIDATED");
  });
});

describe("discarding a draft credit note", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  // The escape hatch that makes reserving quantity safe. A draft now holds the
  // units it claims, so without a way to throw one away, one abandoned draft
  // would block its invoice from ever being credited again.
  it("frees the units it was holding", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 55 }]);
    const line = await firstCreditableLine(invoice.id);

    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line.lineId, quantity: "1" }],
    });
    // Everything is spoken for, so a second one has nothing to credit.
    await expect(
      createCreditNote({
        invoiceId: invoice.id,
        returnToStock: false,
        lines: [{ invoiceLineId: line.lineId, quantity: "1" }],
      }),
    ).rejects.toBeInstanceOf(InvoiceError);

    await discardCreditNote(note.id);

    expect(await prisma.invoice.findUnique({ where: { id: note.id } })).toBeNull();
    // Its lines go with it, rather than being left pointing at nothing.
    expect(await prisma.invoiceLine.count({ where: { invoiceId: note.id } })).toBe(0);
    // And the unit is creditable again.
    expect(Number((await firstCreditableLine(invoice.id)).remaining)).toBe(1);
  });

  it("refuses to discard one that has already been validated", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 1, unitPrice: 55 }]);
    const line = await firstCreditableLine(invoice.id);

    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line.lineId, quantity: "1" }],
    });
    await validateCreditNote(note.id, { returnToStock: false });

    // A validated note has posted to the ledger; deleting the row would leave
    // the credit behind with no document to explain it.
    await expect(discardCreditNote(note.id)).rejects.toMatchObject({
      code: "INVOICE_NOT_DRAFT",
    });
  });
});

describe("a draft credit note reserves what it claims", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("leaves the rest of the line creditable", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 3, unitPrice: 55 }]);
    const line = await firstCreditableLine(invoice.id);

    await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line.lineId, quantity: "1" }],
    });

    // Two of the three are still free, and a second draft may take them.
    expect(Number((await firstCreditableLine(invoice.id)).remaining)).toBe(2);
    const second = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line.lineId, quantity: "2" }],
    });
    expect(second.id).toBeTruthy();

    // But not a third unit that nobody has left.
    await expect(
      createCreditNote({
        invoiceId: invoice.id,
        returnToStock: false,
        lines: [{ invoiceLineId: line.lineId, quantity: "1" }],
      }),
    ).rejects.toBeInstanceOf(InvoiceError);
  });
});

describe("what a return opened as credit", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("a return on a paid invoice records what it opened as credit", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 5, unitPrice: 20 }]);
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: invoice.id, amount: "100" }],
    });
    const line = await firstCreditableLine(invoice.id);
    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line.lineId, quantity: "2" }],
    });
    await validateCreditNote(note.id, { returnToStock: false });

    const after = await reload(note.id);
    expect(after.creditOpened.equals(dec(40))).toBe(true);
    expect(returnStatus(after)).toBe("CREDIT");
  });

  it("a return on an unpaid invoice opens no credit", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 5, unitPrice: 20 }]);
    const line = await firstCreditableLine(invoice.id);
    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: false,
      lines: [{ invoiceLineId: line.lineId, quantity: "2" }],
    });
    await validateCreditNote(note.id, { returnToStock: false });

    const after = await reload(note.id);
    expect(after.creditOpened.equals(dec(0))).toBe(true);
    expect(returnStatus(after)).toBe("ABSORBED");
  });

  it("refunds are capped at what the return itself opened", async () => {
    const setup = await setupSale();
    const { invoice: paid } = await makeValidatedInvoice(setup, [{ quantity: 5, unitPrice: 20 }]);
    await registerPayment({
      customerId: setup.customerId,
      accountId: setup.accountId,
      allocations: [{ invoiceId: paid.id, amount: "100" }],
    });

    // The paid invoice's return leaves the customer 40 in credit...
    const paidLine = await firstCreditableLine(paid.id);
    const crossing = await createCreditNote({
      invoiceId: paid.id,
      returnToStock: false,
      lines: [{ invoiceLineId: paidLine.lineId, quantity: "2" }],
    });
    await validateCreditNote(crossing.id, { returnToStock: false });

    // Billed only now, so the 40 above had nothing to land on and stayed credit.
    const { invoice: open } = await makeValidatedInvoice(setup, [{ quantity: 5, unitPrice: 20 }]);

    // ...and the open invoice's return is swallowed by what they still owe.
    const openLine = await firstCreditableLine(open.id);
    const absorbed = await createCreditNote({
      invoiceId: open.id,
      returnToStock: false,
      lines: [{ invoiceLineId: openLine.lineId, quantity: "1" }],
    });
    await validateCreditNote(absorbed.id, { returnToStock: false });

    // The 40 belongs to the other return; this one put nobody in credit.
    await expect(
      refundCreditNote({ creditNoteId: absorbed.id, accountId: setup.accountId, amount: "10" }),
    ).rejects.toMatchObject({ code: "OVER_REFUND" });
  });
});

// ---------------------------------------------------------------------------
// A return movement records what the goods are worth, so the books can post
// the stock leg at that cost (Phase 2b). It never moves Product.costPriceMain.
// ---------------------------------------------------------------------------

describe("return movements record their cost", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  /** Sell and deliver 3 units, with the product costing 10 USD at delivery. */
  async function deliveredSale() {
    const setup = await setupSale();
    await prisma.product.update({ where: { id: setup.productId }, data: { costPriceMain: dec(10) } });
    await applyMovement(prisma, {
      productId: setup.productId,
      warehouseId: setup.warehouseId,
      type: "ADJUSTMENT",
      qtyDelta: dec(10),
    });
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: 3, unitPrice: 25 }]);
    await deliverInvoice({
      invoiceId: invoice.id,
      lines: [{ productId: setup.productId, warehouseId: setup.warehouseId, quantity: "3" }],
    });
    return { setup, invoice };
  }

  async function returnOne(setup: Awaited<ReturnType<typeof setupSale>>, invoiceId: string) {
    const line = await firstCreditableLine(invoiceId);
    const note = await createCreditNote({
      invoiceId,
      returnToStock: true,
      lines: [{ invoiceLineId: line.lineId, quantity: "1", warehouseId: setup.warehouseId }],
    });
    await validateCreditNote(note.id, { returnToStock: true });
    return note;
  }

  it("a sale return movement records the delivery cost", async () => {
    const { setup, invoice } = await deliveredSale();
    const delivered = await prisma.deliveryLine.findFirstOrThrow({ where: { productId: setup.productId } });
    expect(delivered.unitCostMain!.equals(dec(10))).toBe(true);
    await prisma.product.update({ where: { id: setup.productId }, data: { costPriceMain: dec(12) } });

    const note = await returnOne(setup, invoice.id);

    const move = await prisma.stockMovement.findFirstOrThrow({
      where: { sourceType: "CREDIT_NOTE", sourceId: note.id, type: "SALE_RETURN_IN" },
    });
    expect(move.unitCostMain!.equals(dec(10))).toBe(true);
    const product = await prisma.product.findUniqueOrThrow({ where: { id: setup.productId } });
    expect(product.costPriceMain!.equals(dec(12))).toBe(true);
  });

  it("a sale return with no recorded delivery uses the product cost", async () => {
    const { setup, invoice } = await deliveredSale();
    await prisma.deliveryLine.updateMany({ where: { productId: setup.productId }, data: { unitCostMain: null } });
    await prisma.product.update({ where: { id: setup.productId }, data: { costPriceMain: dec(12) } });

    const note = await returnOne(setup, invoice.id);

    const move = await prisma.stockMovement.findFirstOrThrow({
      where: { sourceType: "CREDIT_NOTE", sourceId: note.id, type: "SALE_RETURN_IN" },
    });
    expect(move.unitCostMain!.equals(dec(12))).toBe(true);
  });

  it("a purchase return movement records the receipt cost", async () => {
    const [vendor, product, warehouse] = await Promise.all([makeThirdParty(), makeProduct(), makeWarehouse()]);
    const order = await createPurchaseOrder({
      customerId: vendor.id,
      currency: "LYD",
      discountPct: "0",
      lines: [
        { productId: product.id, description: "Part", quantity: "5", unitPrice: "50", discountPct: "0", taxRate: "0" },
      ],
    });
    await confirmOrder(order.id);
    const draft = await createInvoiceFromPO(order.id);
    const invoice = await validateVendorInvoice(draft.id, "V-1");
    const outstanding = await getOrderReceivables(order.id);
    await receivePurchaseOrder({
      orderId: order.id,
      lines: outstanding.map((r) => ({ productId: r.productId, warehouseId: warehouse.id, quantity: r.remaining })),
    });
    await prisma.receiptLine.updateMany({ where: { productId: product.id }, data: { unitCostMain: dec(110) } });
    await prisma.product.update({ where: { id: product.id }, data: { costPriceMain: dec(99) } });

    const [line] = await getInvoiceCreditables(invoice.id);
    const note = await createCreditNote({
      invoiceId: invoice.id,
      returnToStock: true,
      lines: [{ invoiceLineId: line!.lineId, quantity: "2", warehouseId: warehouse.id }],
    });
    await validateCreditNote(note.id, { returnToStock: true });

    const move = await prisma.stockMovement.findFirstOrThrow({
      where: { sourceType: "CREDIT_NOTE", sourceId: note.id, type: "PURCHASE_RETURN_OUT" },
    });
    expect(move.unitCostMain!.equals(dec(110))).toBe(true);
  });
});
