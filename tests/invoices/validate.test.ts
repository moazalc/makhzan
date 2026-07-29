import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { makeDraftInvoice, makeValidatedInvoice, reload, setupSale } from "../helpers/invoice-flow";
import { InvoiceError, updateInvoice, validateInvoice } from "@/modules/invoices/service";
import { ForbiddenError } from "@/lib/rbac/enforce";

// ---------------------------------------------------------------------------
// Invoice validation invariants (architecture §15). Validation is "the
// side-effect hinge": it assigns the permanent number, freezes the totals, and
// posts the receivable to the الآجل ledger. Every one of those must happen
// exactly once — a double-posted receivable is a bookkeeping error nobody
// notices until a statement is reconciled.
// ---------------------------------------------------------------------------

describe("invoice validation", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("assigns a permanent number, freezes totals and stamps validatedAt", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [
      { quantity: "2", unitPrice: "100", taxRate: "10" },
    ]);

    expect(invoice.status).toBe("VALIDATED");
    expect(invoice.number).toBeTruthy();
    expect(invoice.validatedAt).toBeInstanceOf(Date);
    expect(invoice.subtotal.equals(dec(200))).toBe(true);
    expect(invoice.taxTotal.equals(dec(20))).toBe(true);
    expect(invoice.total.equals(dec(220))).toBe(true);
  });

  it("posts the full total to the الآجل ledger as a receivable, exactly once", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [{ quantity: "1", unitPrice: "350" }]);

    const entries = await prisma.creditEntry.findMany({ where: { sourceId: invoice.id } });
    expect(entries).toHaveLength(1);
    expect(entries[0].type).toBe("ACCRUED");
    expect(entries[0].amountDelta.equals(dec(350))).toBe(true);
    expect(entries[0].direction).toBe("RECEIVABLE");

    const balance = await prisma.creditBalance.findUniqueOrThrow({
      where: {
        counterpartyId_currency_direction: {
          counterpartyId: setup.customerId,
          currency: "LYD",
          direction: "RECEIVABLE",
        },
      },
    });
    expect(balance.balance.equals(dec(350))).toBe(true);
  });

  it("refuses to validate twice (no second number, no second posting)", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup);

    await expect(validateInvoice(invoice.id)).rejects.toThrow(InvoiceError);

    const after = await reload(invoice.id);
    expect(after.number).toBe(invoice.number);
    expect(await prisma.creditEntry.count({ where: { sourceId: invoice.id } })).toBe(1);
  });

  it("issues sequential, distinct numbers", async () => {
    const setup = await setupSale();
    const first = await makeValidatedInvoice(setup);
    const second = await makeValidatedInvoice(setup);

    expect(first.invoice.number).not.toBe(second.invoice.number);
    // Whatever the format, the pair must be unique and non-null — the DB-level
    // guarantee the print layer and the customer both depend on.
    const numbers = await prisma.invoice.findMany({
      where: { number: { not: null } },
      select: { number: true },
    });
    expect(new Set(numbers.map((row) => row.number)).size).toBe(numbers.length);
  });

  it("a validated invoice can no longer be edited", async () => {
    // Editing a posted document would silently desynchronize it from the
    // receivable already sitting in the الآجل ledger.
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup);

    await expect(
      updateInvoice(invoice.id, {
        customerId: setup.customerId,
        currency: "LYD",
        discountPct: "0",
        lines: [
          {
            productId: setup.productId,
            description: "tampered",
            quantity: "99",
            unitPrice: "1",
            discountPct: "0",
            taxRate: "0",
          },
        ],
      }),
    ).rejects.toThrow(InvoiceError);

    const after = await reload(invoice.id);
    expect(after.total.equals(invoice.total)).toBe(true);
  });

  it("a draft has no number and no ledger posting", async () => {
    const setup = await setupSale();
    const { invoice } = await makeDraftInvoice(setup);

    expect(invoice.status).toBe("DRAFT");
    expect(invoice.number).toBeNull();
    expect(await prisma.creditEntry.count()).toBe(0);
  });

  it("computes line discounts into the frozen totals", async () => {
    const setup = await setupSale();
    const { invoice } = await makeValidatedInvoice(setup, [
      { quantity: "10", unitPrice: "50", discountPct: "10", taxRate: "0" },
    ]);
    // 10 × 50 = 500, less 10% = 450
    expect(invoice.subtotal.equals(dec(450))).toBe(true);
    expect(invoice.total.equals(dec(450))).toBe(true);
  });

  it("requires invoices:validate", async () => {
    const setup = await setupSale();
    const { invoice } = await makeDraftInvoice(setup);

    await asUser(["invoices:read", "invoices:create", "invoices:update"]);
    await expect(validateInvoice(invoice.id)).rejects.toThrow(ForbiddenError);

    expect((await reload(invoice.id)).status).toBe("DRAFT");
    expect(await prisma.creditEntry.count()).toBe(0);
  });

  it("rejects an unknown invoice id", async () => {
    await expect(validateInvoice("does-not-exist")).rejects.toThrow(InvoiceError);
  });

  // NOTE: validation's own rollback path is not directly reachable — with a
  // positive total, `postCreditEntry` cannot fail for a valid customer, so
  // there is no legitimate way to make the second half of the transaction throw.
  // Transaction atomicity is covered where it IS reachable: the multi-line stock
  // transfer (tests/warehouses/movements.test.ts), the unfundable bank transfer
  // (tests/banking/ledger.test.ts) and the over-allocated payment
  // (tests/invoices/payments.test.ts).
});
