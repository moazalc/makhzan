import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { makeProduct, makeThirdParty } from "../helpers/fixtures";
import { makeValidatedInvoice } from "../helpers/invoice-flow";
import { listInvoices } from "@/modules/invoices/service";
import { getPartyHistory } from "@/modules/invoices/sales-pulse";
import { ageOpenInvoices, dueState } from "@/modules/invoices/party-aging";
import { ForbiddenError } from "@/lib/rbac/enforce";

// ---------------------------------------------------------------------------
// The party page's Overview (2026-09-22 redesign). Three claims:
//
//   1. "Late" means what it means on the dashboard — past the due date PLUS the
//      grace period — so a party is never fine on one screen and behind on the
//      other.
//   2. The history card is the sales report scoped to one party: another
//      customer's sales never leak into the bars.
//   3. The invoice list can be narrowed to one party (the Invoices tab, and the
//      sales report's drill-down, which linked with ?customerId= to a list that
//      ignored it).
// ---------------------------------------------------------------------------

const NOW = new Date("2026-09-22T10:00:00.000Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

describe("dueState", () => {
  it("is late only once the grace period has passed, counted from the due date", () => {
    expect(dueState(daysAgo(3), 5, NOW)).toEqual({ kind: "due", days: 0 });
    expect(dueState(daysAgo(12), 5, NOW)).toEqual({ kind: "late", days: 12 });
  });

  it("counts days until a future due date, and has nothing to say without one", () => {
    expect(dueState(daysAgo(-4), 0, NOW)).toEqual({ kind: "due", days: 4 });
    expect(dueState(null, 0, NOW)).toEqual({ kind: "none" });
  });
});

describe("ageOpenInvoices", () => {
  it("buckets late balances per currency from the grace cutoff, and never mixes currencies", () => {
    const aging = ageOpenInvoices(
      [
        { currency: "LYD", dueDate: daysAgo(10), remaining: "100" }, // 5 past cutoff
        { currency: "LYD", dueDate: daysAgo(45), remaining: "200" }, // 40 past
        { currency: "LYD", dueDate: daysAgo(100), remaining: "300" }, // 95 past
        { currency: "LYD", dueDate: daysAgo(2), remaining: "999" }, // inside grace
        { currency: "LYD", dueDate: null, remaining: "999" }, // never late
        { currency: "USD", dueDate: daysAgo(20), remaining: "50" },
      ],
      5,
      NOW,
    );

    expect(aging.map((a) => a.currency)).toEqual(["LYD", "USD"]);
    const lyd = aging[0];
    expect([lyd.late, lyd.d30, lyd.d60, lyd.d90].map(Number)).toEqual([600, 100, 200, 300]);
    expect(Number(aging[1].late)).toBe(50);
  });
});

describe("party history and invoice list", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  async function sellTo(customerId: string, unitPrice: number, day: string) {
    const product = await makeProduct();
    const { invoice } = await makeValidatedInvoice(
      { customerId, productId: product.id },
      [{ quantity: 1, unitPrice }],
      "LYD",
    );
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { date: new Date(`${day}T10:00:00.000Z`) },
    });
    return invoice;
  }

  it("scopes the 12-month history to the one party", async () => {
    const [ours, theirs] = await Promise.all([makeThirdParty(), makeThirdParty()]);
    await sellTo(ours.id, 400, "2026-08-10");
    await sellTo(ours.id, 600, "2026-09-05");
    await sellTo(theirs.id, 9999, "2026-09-06");

    const history = await getPartyHistory(ours.id, "sale", NOW);

    // In dollars, at the seeded rate of 5.
    expect(history.currency).toBe("USD");
    expect(history.trend.map((p) => [p.month, p.revenue])).toEqual([
      ["2026-08", 80],
      ["2026-09", 120],
    ]);
    expect(history.thisYear).toBe(200);
    expect(history.averageDocument).toBe(100);
  });

  it("is refused without the sales report permission", async () => {
    const party = await makeThirdParty();
    await asUser(["invoices:read"]);
    await expect(getPartyHistory(party.id, "sale", NOW)).rejects.toThrow(ForbiddenError);
  });

  it("narrows the invoice list to one party", async () => {
    const [ours, theirs] = await Promise.all([makeThirdParty(), makeThirdParty()]);
    const mine = await sellTo(ours.id, 100, "2026-09-01");
    await sellTo(theirs.id, 100, "2026-09-01");

    const { rows, total } = await listInvoices({
      page: 1,
      pageSize: 20,
      q: "",
      sort: null,
      type: "INVOICE",
      customerId: ours.id,
    });

    expect(total).toBe(1);
    expect(rows[0].id).toBe(mine.id);
  });
});
