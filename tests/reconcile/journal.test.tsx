import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeThirdParty } from "../helpers/fixtures";
import { setJournalMode } from "../helpers/ledger";
import { usdFlow } from "../helpers/reconcile-flow";
import { lateOrder, rate10 } from "../helpers/late-landed";
import { runChecks } from "@/lib/reconcile/run";
import { JOURNAL_CHECKS, recordJournalCheck } from "@/lib/reconcile/journal";
import { booksCheckStatus } from "@/lib/ledger/badge";
import { BooksBadge } from "@/components/dashboard/books-badge";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  createAdvance,
  createEmployee,
  createLoan,
  createPayslip,
  postCreditEntry,
  postTransaction,
} from "@/modules/banking/service";
import { postPartyOpeningBalance } from "@/modules/banking/manual";
import { applyMovement } from "@/modules/warehouses/service";

const D = (v: string | number) => new Prisma.Decimal(v);

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await setJournalMode("SHADOW");
});

async function failing(): Promise<Record<string, number>> {
  const results = await runChecks(prisma, JOURNAL_CHECKS);
  return Object.fromEntries(results.filter((r) => !r.ok).map((r) => [r.key, r.failures.length]));
}

/** usdFlow plus a loan, an advance, an unpaid payslip and a party opening. */
async function scenario() {
  const setup = await usdFlow({ partyOpenings: true });
  const p = await makeThirdParty({ isVendor: false });
  await postPartyOpeningBalance({ counterpartyId: p.id, currency: "USD", direction: "RECEIVABLE", amount: "250" });
  await createLoan({ counterpartyId: p.id, direction: "RECEIVABLE", currency: "LYD", principal: "700", accountId: setup.accountId });
  const emp = await createEmployee({ name: "ب", baseSalary: "1000", currency: "LYD", status: "ACTIVE" });
  await createAdvance({ employeeId: emp.id, amount: "100", accountId: setup.accountId });
  await createPayslip({ employeeId: emp.id, period: "2026-12" });
  return { ...setup, partyId: p.id };
}

describe("journal checks", () => {
  it("every journal check passes after a full shadow scenario", async () => {
    await scenario();
    expect(JOURNAL_CHECKS.map((c) => c.key)).toEqual([
      "journal-cash", "journal-parties", "journal-stock", "journal-transit", "journal-to-pay", "journal-coverage",
    ]);
    expect(await prisma.journalFailure.count()).toBe(0);
    expect(await failing()).toEqual({});
  });

  it("a cash row written without posting fails cash and coverage", async () => {
    const { accountId } = await scenario();
    await prisma.$transaction((tx) =>
      postTransaction(tx, { accountId, type: "ADJUSTMENT", amountDelta: D(-5), sourceType: "MANUAL", allowNegative: true }),
    );
    expect(await failing()).toEqual({ "journal-cash": 1, "journal-coverage": 1 });
  });

  it("a credit entry written without posting fails parties and coverage", async () => {
    const { partyId } = await scenario();
    await prisma.$transaction((tx) =>
      postCreditEntry(tx, { counterpartyId: partyId, currency: "USD", direction: "RECEIVABLE", type: "ADJUSTMENT", amountDelta: D(10), sourceType: "MANUAL" }),
    );
    expect(await failing()).toEqual({ "journal-parties": 1, "journal-coverage": 1 });
  });

  it("a stock movement written without posting fails stock and coverage", async () => {
    const { productId, warehouseId } = await scenario();
    await prisma.$transaction((tx) =>
      applyMovement(tx, { productId, warehouseId, type: "ADJUSTMENT", qtyDelta: D(-1), unitCostMain: D(10), sourceType: "MANUAL", userId: null }),
    );
    expect(await failing()).toEqual({ "journal-stock": 1, "journal-coverage": 1 });
  });

  it("an open failure counts as covered", async () => {
    const { accountId } = await scenario();
    const t = await prisma.$transaction((tx) =>
      postTransaction(tx, { accountId, type: "ADJUSTMENT", amountDelta: D(-5), sourceType: "MANUAL", allowNegative: true }),
    );
    await prisma.journalFailure.create({ data: { sourceType: "MANUAL_CASH", sourceId: t.id, action: "POST", code: "X", message: "x" } });
    expect(await failing()).toEqual({ "journal-cash": 1 });
  });

  it("an unposted payslip fails what is owed to staff", async () => {
    await scenario();
    const emp = await prisma.employee.findFirstOrThrow({ where: { name: "ب" } });
    await prisma.payslip.create({
      data: { ref: "PS-X", employeeId: emp.id, period: "2026-10", currency: "LYD", grossSalary: D(1000), exchangeRate: D(1), grossSalaryBase: D(1000), usdRate: D(5), grossSalaryMain: D(200) },
    });
    expect(await failing()).toEqual({ "journal-to-pay": 1, "journal-coverage": 1 });
  });

  it("record writes a JournalCheckRun and the badge reads it", async () => {
    await scenario();
    expect(await booksCheckStatus(prisma)).toEqual({ ranAt: null, problems: 0, ok: null });
    const run = await recordJournalCheck(prisma);
    expect(run.ok).toBe(true);
    expect(await prisma.journalCheckRun.count()).toBe(1);
    await prisma.journalFailure.create({ data: { sourceType: "EXPENSE", sourceId: "x", action: "POST", code: "X", message: "x" } });
    const status = await booksCheckStatus(prisma);
    expect([status.ok, status.problems]).toEqual([true, 1]);
    const dict = await getDictionary("en");
    expect(renderToStaticMarkup(<BooksBadge status={status} labels={dict.dashboard.books} />)).toContain("Books check: 1 problem");
  });

  it("the badge says passed when nothing is wrong", async () => {
    const dict = await getDictionary("en");
    const html = renderToStaticMarkup(<BooksBadge status={{ ranAt: new Date(), problems: 0, ok: true }} labels={dict.dashboard.books} />);
    expect(html).toContain("Books check: passed");
  });
});

// Books 3d: a landed cost entered, edited or deleted after the goods arrived
// posts an adjustment. The checks must count it: its stock share per product,
// and what it moved out of transit on an order still open.
describe("journal checks after a late landed cost", () => {
  const transit = async () => {
    const [row] = await prisma.$queryRawUnsafe<{ usd: string | null }[]>(`
      SELECT SUM(l."debitMain" - l."creditMain")::text AS usd
      FROM "JournalLine" l JOIN "LedgerAccount" la ON la."id" = l."accountId"
      WHERE la."systemKey" = 'goodsInTransit'`);
    return D(row?.usd ?? 0).toFixed(2);
  };

  it("journal-stock passes after a late cost on stock on hand, then again after a sale at the raised average", async () => {
    await rate10();
    const s = await lateOrder();
    await s.receive("10");
    await s.sell(6);
    await s.landed("100");
    const adj = await prisma.landedCostAdjustmentLine.findFirstOrThrow();
    expect(adj.stockMain.toFixed(2)).toBe("40.00");
    expect(await prisma.journalFailure.count()).toBe(0);
    expect(await failing()).toEqual({});

    await s.sell(2);
    const sold = await prisma.deliveryLine.findFirstOrThrow({ orderBy: { id: "desc" }, where: { quantity: D(2) } });
    expect(sold.unitCostMain!.toFixed(2)).toBe("20.00");
    expect(await failing()).toEqual({});
  });

  it("journal-transit passes on a partly received order with a late cost, and after it completes", async () => {
    await rate10();
    const s = await lateOrder();
    await s.receive("4");
    await s.landed("100");
    // $100 goods + $100 freight − $40 received − $40 the adjustment moved.
    expect(await transit()).toBe("120.00");
    expect(await failing()).toEqual({});

    await s.receive("6");
    expect(await transit()).toBe("0.00");
    expect(await prisma.journalFailure.count()).toBe(0);
    expect(await failing()).toEqual({});
  });
});
