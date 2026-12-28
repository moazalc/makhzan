import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import type { Currency } from "@/lib/generated/prisma/client";
import { runExpenseSummary } from "@/modules/banking/reports";
import { resolvePeriod, type PeriodSettings } from "@/lib/reports/period";

// ---------------------------------------------------------------------------
// The expense summary that sits beside gross margin.
//
// It is here because "profits" will not survive contact with a page that shows
// margin alone: the next question is always "where are my expenses?". Showing
// them beside margin answers it in the place it gets asked.
//
// What it must NEVER become is a profit-and-loss statement. Makhzan is
// single-entry with no chart of accounts, so there is no accrual, no
// depreciation and no provision behind these figures — only what somebody
// typed in. The one derived line is named "gross margin less recorded
// expenses" and the naming is load-bearing: a line called "net profit" would
// get reconciled against a tax return.
// ---------------------------------------------------------------------------

const SETTINGS: PeriodSettings = { fiscalYearStartMonth: 1, timezone: "Africa/Tripoli", weekStartDay: 0 };
const on = (day: string) => new Date(`${day}T10:00:00.000Z`);

const may = resolvePeriod(
  { period: "custom", from: "2026-05-01", to: "2026-05-31" },
  SETTINGS,
  on("2026-05-15"),
);

async function category(name: string) {
  return prisma.expenseCategory.create({ data: { name, nameEn: name } });
}

async function expense(
  categoryId: string,
  {
    amountBase,
    day,
    currency = "LYD",
    amount = amountBase,
    rate = "1",
    amountMain,
  }: { amountBase: string; day: string; currency?: Currency; amount?: string; rate?: string; amountMain?: string },
) {
  return prisma.expense.create({
    data: {
      ref: `E${Math.random().toString(36).slice(2, 8)}`,
      categoryId,
      amount: dec(amount),
      amountBase: dec(amountBase),
      amountMain: amountMain === undefined ? null : dec(amountMain),
      exchangeRate: dec(rate),
      currency,
      status: "PAID",
      date: on(day),
    },
  });
}

const num = (value: string) => Number(value);

describe("expense summary", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("groups the period's expenses by category, biggest first", async () => {
    const rent = await category("Rent");
    const fuel = await category("Fuel");
    await expense(rent.id, { amountBase: "3000", day: "2026-05-02" });
    await expense(fuel.id, { amountBase: "500", day: "2026-05-03" });
    await expense(fuel.id, { amountBase: "250", day: "2026-05-04" });

    const result = await runExpenseSummary(may);

    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].label).toBe("Rent");
    expect(num(result.rows[0].amountBase)).toBe(3000);
    expect(num(result.rows[1].amountBase)).toBe(750);
    expect(result.rows[1].count).toBe(2);
    expect(num(result.totalBase)).toBe(3750);
  });

  it("excludes expenses outside the window at both ends", async () => {
    const rent = await category("Rent");
    await expense(rent.id, { amountBase: "100", day: "2026-04-30" });
    await expense(rent.id, { amountBase: "200", day: "2026-05-10" });
    await expense(rent.id, { amountBase: "400", day: "2026-06-01" });

    const result = await runExpenseSummary(may);
    expect(num(result.totalBase)).toBe(200);
  });

  it("reports in base currency at the rate frozen on the document", async () => {
    const freight = await category("Freight");
    // $100 booked at 5 → 500 base. The report never re-converts.
    await expense(freight.id, {
      amount: "100",
      amountBase: "500",
      rate: "5",
      currency: "USD",
      day: "2026-05-06",
    });
    await expense(freight.id, { amountBase: "100", day: "2026-05-07" });

    const result = await runExpenseSummary(may);
    expect(num(result.totalBase)).toBe(600);
    expect(result.baseCurrency).toBe("LYD");
  });

  it("returns an empty summary rather than nothing when no expense was recorded", async () => {
    // A zero is a real answer here, and it is what makes the caveat honest:
    // "no expenses recorded" reads very differently from a missing section.
    const result = await runExpenseSummary(may);
    expect(result.rows).toHaveLength(0);
    expect(num(result.totalBase)).toBe(0);
  });
});

describe("expense summary — in dollars", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("expenses are summed in dollars", async () => {
    const rent = await category("Rent");
    await expense(rent.id, { amountBase: "700", amountMain: "100", day: "2026-05-02" });
    await expense(rent.id, { amountBase: "140", amountMain: "20", day: "2026-05-03" });

    const result = await runExpenseSummary(may);
    expect(result.rows[0].amountMain).toBe("120");
    expect(result.totalMain).toBe("120");
    expect(result.unmeasured).toBe(0);
    expect(result.measureCurrency).toBe("USD");
  });

  it("an expense with no dollar value is left out and counted", async () => {
    const rent = await category("Rent");
    await expense(rent.id, { amountBase: "700", amountMain: "100", day: "2026-05-02" });
    await expense(rent.id, { amountBase: "140", amountMain: "20", day: "2026-05-03" });
    await expense(rent.id, { amountBase: "50", day: "2026-05-04" });

    const result = await runExpenseSummary(may);
    expect(result.totalMain).toBe("120");
    expect(result.unmeasured).toBe(1);
    expect(num(result.totalBase)).toBe(890);
  });

  it("a category with no measured expense has a null dollar amount", async () => {
    const rent = await category("Rent");
    const fuel = await category("Fuel");
    await expense(rent.id, { amountBase: "700", amountMain: "100", day: "2026-05-02" });
    await expense(fuel.id, { amountBase: "50", day: "2026-05-04" });

    const result = await runExpenseSummary(may);
    expect(result.rows.find((r) => r.label === "Fuel")!.amountMain).toBeNull();
    expect(result.rows.find((r) => r.label === "Rent")!.amountMain).toBe("100");
    expect(result.totalMain).toBe("100");
    expect(result.unmeasured).toBe(1);
  });

  it("a period whose expenses all lack a dollar value has an unknown dollar total, never zero", async () => {
    const rent = await category("Rent");
    await expense(rent.id, { amountBase: "50", day: "2026-05-04" });

    const result = await runExpenseSummary(may);
    expect(result.totalMain).toBeNull();
    expect(result.unmeasured).toBe(1);
    // Nothing to subtract from a known margin: the line is unknown too.
    expect(result.marginLessExpensesMain("400")).toBeNull();
  });

  it("a period with no expenses at all has a dollar total of zero", async () => {
    const result = await runExpenseSummary(may);
    expect(result.totalMain).toBe("0");
    expect(result.marginLessExpensesMain("400")).toBe("400");
  });

  it("margin less expenses in dollars", async () => {
    const rent = await category("Rent");
    await expense(rent.id, { amountBase: "700", amountMain: "100", day: "2026-05-02" });
    await expense(rent.id, { amountBase: "140", amountMain: "20", day: "2026-05-03" });

    const result = await runExpenseSummary(may);
    expect(result.marginLessExpensesMain("400")).toBe("280");
    expect(result.marginLessExpensesMain(null)).toBeNull();
  });
});

describe("expense summary — the derived line", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("subtracts recorded expenses from a known gross margin", async () => {
    const rent = await category("Rent");
    await expense(rent.id, { amountBase: "1000", day: "2026-05-02" });

    const result = await runExpenseSummary(may);
    expect(num(result.marginLessExpenses("4000")!)).toBe(3000);
  });

  it("refuses to compute the line when the margin itself is not known", async () => {
    // A margin blanked by an uncosted line cannot be netted against anything.
    // Showing expenses subtracted from an unknown would invent a number.
    const rent = await category("Rent");
    await expense(rent.id, { amountBase: "1000", day: "2026-05-02" });

    const result = await runExpenseSummary(may);
    expect(result.marginLessExpenses(null)).toBeNull();
  });
});
