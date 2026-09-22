import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import { makeValidatedInvoice, setupSale } from "../helpers/invoice-flow";
import {
  countThirdPartyViews,
  listPartyFigures,
  listThirdParties,
} from "@/modules/third-parties/service";

// ---------------------------------------------------------------------------
// The address book's chips and the money beside each row (2026-09-22).
// ---------------------------------------------------------------------------

const DAY = 86_400_000;
const page = { page: 1, pageSize: 50, q: "", sort: null };

async function owes(partyId: string, direction: "RECEIVABLE" | "PAYABLE", amount: string, currency: "LYD" | "USD" = "LYD") {
  await prisma.creditBalance.create({
    data: { counterpartyId: partyId, currency, direction, balance: dec(amount) },
  });
}

describe("third-party chips", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("'owe us', 'we owe' and 'late' each find their parties; a settled balance is nobody's", async () => {
    const debtor = await makeThirdParty();
    const creditor = await makeThirdParty({ isVendor: true });
    const settled = await makeThirdParty();
    await owes(debtor.id, "RECEIVABLE", "500");
    await owes(creditor.id, "PAYABLE", "200");
    await owes(settled.id, "RECEIVABLE", "0");

    const s = await setupSale();
    const { invoice } = await makeValidatedInvoice(s);
    await prisma.invoice.update({ where: { id: invoice.id }, data: { dueDate: new Date(Date.now() - 40 * DAY) } });

    const ids = async (view: "owesUs" | "weOwe" | "late") =>
      (await listThirdParties({ ...page, view })).rows.map((r) => r.id);
    // The unpaid sale puts its customer in "owe us" too.
    expect(new Set(await ids("owesUs"))).toEqual(new Set([debtor.id, s.customerId]));
    expect(await ids("weOwe")).toEqual([creditor.id]);
    expect(await ids("late")).toEqual([s.customerId]);

    expect(await countThirdPartyViews({})).toEqual({ owesUs: 2, weOwe: 1, late: 1 });
    // Counted within the role and status chosen.
    expect((await countThirdPartyViews({ type: "customer" })).late).toBe(1);
    expect((await countThirdPartyViews({ status: "archived" })).late).toBe(0);
  });
});

describe("listPartyFigures", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("states balances per currency, late invoices and the last invoice", async () => {
    const s = await setupSale();
    await owes(s.customerId, "RECEIVABLE", "300", "USD");
    const { invoice } = await makeValidatedInvoice(s);
    const due = new Date(Date.now() - 10 * DAY);
    await prisma.invoice.update({ where: { id: invoice.id }, data: { dueDate: due } });

    const figures = (await listPartyFigures([s.customerId], { balances: true, invoices: true })).get(s.customerId)!;
    expect(figures.receivable.map((b) => b.currency)).toContain("USD");
    expect(figures.late).toEqual({ count: 1, oldestDue: due });
    expect(figures.lastInvoiceAt?.getTime()).toBe(invoice.date.getTime());
  });

  it("leaves out what the reader may not see", async () => {
    const s = await setupSale();
    await owes(s.customerId, "RECEIVABLE", "300", "USD");
    await makeValidatedInvoice(s);
    const figures = (await listPartyFigures([s.customerId], { balances: false, invoices: false })).get(s.customerId)!;
    expect(figures).toEqual({ receivable: [], payable: [], late: null, lastInvoiceAt: null });
  });
});
