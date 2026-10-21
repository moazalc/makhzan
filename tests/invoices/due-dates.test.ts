import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeThirdParty } from "../helpers/fixtures";
import { makeDraftInvoice, makeValidatedInvoice, reload, setupSale } from "../helpers/invoice-flow";
import {
  addTermDays,
  confirmOrder,
  countInvoiceViews,
  countOrderViews,
  createInvoiceFromOrder,
  createOrder,
  listInvoices,
  listOrders,
  plannedDueDate,
  setInvoiceDueDate,
  validateInvoice,
} from "@/modules/invoices/service";
import { thirdPartyInputSchema } from "@/modules/third-parties/schema";

// ---------------------------------------------------------------------------
// Due dates and the sales lists (2026-09-22 redesign).
//
// Before this, nothing in the app ever set `Invoice.dueDate`, so no invoice
// could ever be late: the dashboard's "collect" list, the party page's "N days
// late" and every aging bucket past "current" were permanently empty. A due
// date is now stamped at validation from the party's terms, else the default.
// ---------------------------------------------------------------------------

const DAY = 86_400_000;
const page = { page: 1, pageSize: 50, q: "", sort: null };

async function setDefaultTerms(days: number) {
  await prisma.appSettings.upsert({
    where: { id: "app" },
    update: { defaultPaymentTermsDays: days },
    create: { id: "app", defaultPaymentTermsDays: days },
  });
}

describe("due date at validation", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("is the invoice date plus the default terms", async () => {
    await setDefaultTerms(30);
    const s = await setupSale();
    const { invoice } = await makeValidatedInvoice(s);
    expect(invoice.dueDate?.getTime()).toBe(invoice.date.getTime() + 30 * DAY);
  });

  it("follows the customer's own terms over the default", async () => {
    await setDefaultTerms(30);
    const s = await setupSale();
    const slow = await makeThirdParty({ paymentTermsDays: 60 });
    const { invoice } = await makeValidatedInvoice({ ...s, customerId: slow.id });
    expect(invoice.dueDate?.getTime()).toBe(invoice.date.getTime() + 60 * DAY);
  });

  it("keeps a due date already set on the draft", async () => {
    const s = await setupSale();
    const { invoice: draft } = await makeDraftInvoice(s);
    const agreed = new Date("2027-01-15T12:00:00.000Z");
    await prisma.invoice.update({ where: { id: draft.id }, data: { dueDate: agreed } });
    const validated = await validateInvoice(draft.id);
    expect(validated.dueDate?.toISOString()).toBe(agreed.toISOString());
  });

  it("a draft previews the date validation will stamp, and setting one through the dialog's path wins", async () => {
    await setDefaultTerms(30);
    const s = await setupSale();
    const { invoice: draft } = await makeDraftInvoice(s);
    const preview = await plannedDueDate({ ...draft, direction: "SALE" });
    expect(preview.getTime()).toBe(draft.date.getTime() + 30 * DAY);

    const agreed = addTermDays(draft.date, 10);
    await setInvoiceDueDate(draft.id, agreed);
    expect((await validateInvoice(draft.id)).dueDate?.toISOString()).toBe(agreed.toISOString());
  });
});

describe("moving a due date", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("moves it, clears it, and refuses one before the invoice date", async () => {
    const s = await setupSale();
    const { invoice } = await makeValidatedInvoice(s);
    const later = addTermDays(invoice.date, 45);

    await setInvoiceDueDate(invoice.id, later);
    expect((await reload(invoice.id)).dueDate?.toISOString()).toBe(later.toISOString());

    await setInvoiceDueDate(invoice.id, null);
    expect((await reload(invoice.id)).dueDate).toBeNull();

    await expect(setInvoiceDueDate(invoice.id, addTermDays(invoice.date, -10))).rejects.toMatchObject({
      code: "DUE_BEFORE_DATE",
    });
  });
});

describe("list views", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("'late' is unpaid and past due beyond the grace period — the dashboard's rule", async () => {
    await prisma.appSettings.upsert({
      where: { id: "app" },
      update: { overdueInvoiceAlertDays: 3 },
      create: { id: "app", overdueInvoiceAlertDays: 3 },
    });
    const s = await setupSale();
    const [{ invoice: late }, { invoice: inGrace }, { invoice: notDue }] = [
      await makeValidatedInvoice(s),
      await makeValidatedInvoice(s),
      await makeValidatedInvoice(s),
    ];
    await prisma.invoice.update({ where: { id: late.id }, data: { dueDate: new Date(Date.now() - 10 * DAY) } });
    await prisma.invoice.update({ where: { id: inGrace.id }, data: { dueDate: new Date(Date.now() - 1 * DAY) } });
    void notDue; // due in 30 days
    await makeDraftInvoice(s);

    const { rows } = await listInvoices({ ...page, type: "INVOICE", view: "late" });
    expect(rows.map((r) => r.id)).toEqual([late.id]);

    const counts = await countInvoiceViews({ type: "INVOICE" });
    expect(counts).toEqual({ drafts: 1, unpaid: 3, late: 1, paid: 0, counter: 0 });
  });

  it("'to invoice' is a confirmed order with no invoice yet", async () => {
    const s = await setupSale();
    const line = { productId: s.productId, description: "Part", quantity: "1", unitPrice: "10", discountPct: "0", taxRate: "0" };
    const waiting = await createOrder({ customerId: s.customerId, currency: "LYD", discountPct: "0", lines: [line] });
    await confirmOrder(waiting.id);
    const billed = await createOrder({ customerId: s.customerId, currency: "LYD", discountPct: "0", lines: [line] });
    await confirmOrder(billed.id);
    await createInvoiceFromOrder(billed.id);
    await createOrder({ customerId: s.customerId, currency: "LYD", discountPct: "0", lines: [line] });

    const { rows } = await listOrders({ ...page, view: "toInvoice" });
    expect(rows.map((r) => r.id)).toEqual([waiting.id]);
    expect(await countOrderViews({})).toEqual({ drafts: 1, toInvoice: 1, invoiced: 1, cancelled: 0 });
  });
});

describe("party payment terms", () => {
  const base = { kind: "COMPANY", name: "Acme", isCustomer: true, isVendor: false };

  it("blank means the default; a number of days is kept; nonsense is refused", () => {
    expect(thirdPartyInputSchema.parse({ ...base, paymentTermsDays: "" }).paymentTermsDays).toBeUndefined();
    expect(thirdPartyInputSchema.parse({ ...base, paymentTermsDays: "45" }).paymentTermsDays).toBe(45);
    expect(thirdPartyInputSchema.safeParse({ ...base, paymentTermsDays: "abc" }).success).toBe(false);
    expect(thirdPartyInputSchema.safeParse({ ...base, paymentTermsDays: "-1" }).success).toBe(false);
  });
});
