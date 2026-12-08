import { beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser, useViewer } from "../helpers/auth";
import { makeBankAccount } from "../helpers/fixtures";
import { setJournalMode } from "../helpers/ledger";
import { cr, dr, post } from "./helpers";
import { cashAccountId, systemAccountId } from "@/lib/ledger/accounts";
import { currentPeriod, prevPeriod } from "@/lib/ledger/periods";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { BooksError } from "@/modules/books/accounts";
import { closePeriod, listPeriods, reopenPeriod, reviewClose } from "@/modules/books/periods";
import { getSettings } from "@/modules/settings/service";

beforeEach(resetDb);

/** One LYD bank whose balance always matches the journal, so the journal checks stay green. */
async function lydBank() {
  const bank = await makeBankAccount({ currency: "LYD" });
  const cash = await cashAccountId(prisma, bank.id);
  const capital = await systemAccountId(prisma, "ownerCapital");
  return {
    bank,
    cash,
    /** Deposits `lyd` dinars booked at 6.5, dated `date`. */
    async deposit(date: string, lyd: string) {
      const usd = (Number(lyd) / 6.5).toFixed(2);
      await post(date, [dr(cash, usd, { amount: lyd, currency: "LYD", rate: "6.5" }, { bankAccountId: bank.id }), cr(capital, usd)]);
      await prisma.bankAccount.update({ where: { id: bank.id }, data: { balance: { increment: lyd } } });
    },
  };
}

/** A month-end cash rate different from the booked 6.5, so March has something to revalue. */
const marchRate = () =>
  prisma.exchangeRate.create({ data: { currency: "USD", rateToBase: "6.25", effectiveFrom: new Date("2026-03-20T10:00:00Z") } });

/** Writes that a refusal must not leave behind. */
async function snapshot() {
  return {
    entries: await prisma.journalEntry.count(),
    periods: await prisma.accountingPeriod.count({ where: { closedAt: { not: null } } }),
    audit: await prisma.auditLog.count({ where: { action: "accounting-period.close", result: "OK" } }),
  };
}

async function expectRefused(promise: Promise<unknown>, code: string) {
  const err = await promise.catch((e) => e);
  expect(err).toBeInstanceOf(BooksError);
  expect((err as BooksError).code).toBe(code);
}

describe("closePeriod", () => {
  it("closes the earliest ended month and posts its revaluation", async () => {
    const admin = await asSuperAdmin();
    await setJournalMode("SHADOW");
    await marchRate();
    const b = await lydBank();
    await b.deposit("2026-03-10T10:00:00Z", "650");

    const out = await closePeriod("2026-03");
    expect(out.revaluationEntryId).not.toBeNull();

    const row = await prisma.accountingPeriod.findUniqueOrThrow({ where: { period: "2026-03" } });
    expect(row.closedAt).not.toBeNull();
    expect(row.closedById).toBe(admin.id);

    const reval = await prisma.journalEntry.findUniqueOrThrow({ where: { id: out.revaluationEntryId! } });
    expect(reval).toMatchObject({ kind: "REVALUATION", sourceId: "2026-03", period: "2026-03" });
    expect(await prisma.journalEntry.count({ where: { reversesId: reval.id, period: "2026-04" } })).toBe(1);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "accounting-period.close", result: "OK" } });
    expect(audit).toMatchObject({ entityType: "AccountingPeriod", entityRef: "2026-03" });
  });

  it("an empty month closes", async () => {
    await asSuperAdmin();
    await setJournalMode("SHADOW");
    const b = await lydBank();
    await b.deposit("2026-03-10T10:00:00Z", "650");
    await b.deposit("2026-05-10T10:00:00Z", "65");

    await closePeriod("2026-03");
    // April has no entries of its own; its carried dinars still revalue.
    await closePeriod("2026-04");
    expect((await prisma.accountingPeriod.findUniqueOrThrow({ where: { period: "2026-04" } })).closedAt).not.toBeNull();
  });

  describe("refuses each failed check, writing nothing", () => {
    it("JOURNAL_OFF", async () => {
      await asSuperAdmin();
      await setJournalMode("OFF");
      const b = await lydBank();
      await b.deposit("2026-03-10T10:00:00Z", "650");
      const before = await snapshot();
      await expectRefused(closePeriod("2026-03"), "JOURNAL_OFF");
      expect(await snapshot()).toEqual(before);
    });

    it("PERIOD_NOT_ENDED", async () => {
      await asSuperAdmin();
      await setJournalMode("SHADOW");
      const now = currentPeriod(new Date(), (await getSettings()).timezone);
      const before = await snapshot();
      await expectRefused(closePeriod(now), "PERIOD_NOT_ENDED");
      expect(await snapshot()).toEqual(before);
    });

    it("ALREADY_CLOSED", async () => {
      await asSuperAdmin();
      await setJournalMode("SHADOW");
      const b = await lydBank();
      await b.deposit("2026-03-10T10:00:00Z", "650");
      await closePeriod("2026-03");
      const before = await snapshot();
      await expectRefused(closePeriod("2026-03"), "ALREADY_CLOSED");
      expect(await snapshot()).toEqual(before);
    });

    it("EARLIER_OPEN", async () => {
      await asSuperAdmin();
      await setJournalMode("SHADOW");
      const b = await lydBank();
      await b.deposit("2026-03-10T10:00:00Z", "650");
      await b.deposit("2026-04-10T10:00:00Z", "65");
      const before = await snapshot();
      await expectRefused(closePeriod("2026-04"), "EARLIER_OPEN");
      expect(await snapshot()).toEqual(before);
    });

    it("OPEN_FAILURES", async () => {
      await asSuperAdmin();
      await setJournalMode("SHADOW");
      const b = await lydBank();
      await b.deposit("2026-03-10T10:00:00Z", "650");
      // An old failure, resolved, does not count; an unresolved one of any date does.
      await prisma.journalFailure.create({
        data: { sourceType: "TRANSFER", sourceId: "x1", action: "POST", code: "X", message: "x", resolvedAt: new Date() },
      });
      await prisma.journalFailure.create({ data: { sourceType: "TRANSFER", sourceId: "x2", action: "POST", code: "X", message: "x" } });
      const before = await snapshot();
      await expectRefused(closePeriod("2026-03"), "OPEN_FAILURES");
      expect(await snapshot()).toEqual(before);
    });

    it("CHECKS_FAILED", async () => {
      await asSuperAdmin();
      await setJournalMode("SHADOW");
      const b = await lydBank();
      await b.deposit("2026-03-10T10:00:00Z", "650");
      await prisma.bankAccount.update({ where: { id: b.bank.id }, data: { balance: { increment: "1" } } });
      const before = await snapshot();
      await expectRefused(closePeriod("2026-03"), "CHECKS_FAILED");
      expect(await snapshot()).toEqual(before);
    });

    it("NO_RATE", async () => {
      await asSuperAdmin();
      await setJournalMode("SHADOW");
      const b = await lydBank();
      await b.deposit("2026-03-10T10:00:00Z", "650");
      await prisma.exchangeRate.deleteMany({ where: { currency: "USD" } });
      const before = await snapshot();
      await expectRefused(closePeriod("2026-03"), "NO_RATE");
      expect(await snapshot()).toEqual(before);
    });
  });

  it("needs books:close", async () => {
    await setJournalMode("SHADOW");
    await asUser(["books:read"]);
    await expect(closePeriod("2026-03")).rejects.toBeInstanceOf(ForbiddenError);
    expect(await prisma.accountingPeriod.count()).toBe(0);
  });
});

describe("reopenPeriod", () => {
  it("reopen is super admin only, latest only, with a reason", async () => {
    const admin = await asSuperAdmin();
    await setJournalMode("SHADOW");
    const b = await lydBank();
    await b.deposit("2026-03-10T10:00:00Z", "650");
    await b.deposit("2026-04-10T10:00:00Z", "65");
    await closePeriod("2026-03");
    await closePeriod("2026-04");

    await asUser(["books:close", "books:read"]);
    await expect(reopenPeriod("2026-04", { reason: "fix" })).rejects.toBeInstanceOf(ForbiddenError);

    useViewer(admin);
    await expectRefused(reopenPeriod("2026-03", { reason: "fix" }), "NOT_LATEST_CLOSED");
    await expect(reopenPeriod("2026-04", { reason: "   " })).rejects.toBeInstanceOf(ZodError);

    await reopenPeriod("2026-04", { reason: "  wrong rate  " });
    const row = await prisma.accountingPeriod.findUniqueOrThrow({ where: { period: "2026-04" } });
    expect(row.closedAt).toBeNull();
    expect(row.closedById).toBeNull();
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "accounting-period.reopen", result: "OK" } });
    expect(audit).toMatchObject({ entityType: "AccountingPeriod", entityRef: "2026-04" });
    expect(audit.meta).toMatchObject({ reason: "wrong rate" });

    // March is now the latest closed month.
    await reopenPeriod("2026-03", { reason: "again" });
    expect((await prisma.accountingPeriod.findUniqueOrThrow({ where: { period: "2026-03" } })).closedAt).toBeNull();
  });

  it("refuses a month that is not closed", async () => {
    await asSuperAdmin();
    await setJournalMode("SHADOW");
    await expectRefused(reopenPeriod("2026-03", { reason: "x" }), "NOT_CLOSED");
  });
});

describe("reviewClose", () => {
  it("review lists every check and the preview", async () => {
    await asUser(["books:read"]);
    await setJournalMode("SHADOW");
    await marchRate();
    const b = await lydBank();
    await b.deposit("2026-03-10T10:00:00Z", "650");
    const before = await snapshot();

    const r = await reviewClose("2026-03");
    expect(r.checks.map((c) => c.key)).toEqual(["mode", "ended", "order", "failures", "checks", "rates"]);
    expect(r.checks.every((c) => c.ok)).toBe(true);
    expect(r.revaluation.lines).toHaveLength(1);
    expect(r.revaluation.lines[0].diff.toFixed(2)).toBe("4.00");
    expect(await snapshot()).toEqual(before);
  });

  it("names what fails", async () => {
    await asUser(["books:read"]);
    await setJournalMode("SHADOW");
    const b = await lydBank();
    await b.deposit("2026-03-10T10:00:00Z", "650");
    await b.deposit("2026-04-10T10:00:00Z", "65");
    await prisma.exchangeRate.deleteMany({ where: { currency: "USD" } });
    const r = await reviewClose("2026-04");
    const byKey = Object.fromEntries(r.checks.map((c) => [c.key, c]));
    expect(byKey.order.ok).toBe(false);
    expect(byKey.rates.ok).toBe(false);
    expect(byKey.rates.detail).toContain("LYD");
    expect(byKey.mode.ok).toBe(true);
  });
});

describe("listPeriods", () => {
  it("is empty with an empty journal", async () => {
    await asUser(["books:read"]);
    expect(await listPeriods()).toEqual([]);
  });

  it("spans the first journal month to last month; close the earliest open, reopen the latest closed", async () => {
    await asSuperAdmin({ name: "Owner" });
    await setJournalMode("SHADOW");
    await marchRate();
    const b = await lydBank();
    await b.deposit("2026-03-10T10:00:00Z", "650");
    await closePeriod("2026-03");

    const tz = (await getSettings()).timezone;
    const last = prevPeriod(currentPeriod(new Date(), tz));
    const rows = await listPeriods();
    expect(rows[0].period).toBe("2026-03");
    expect(rows.at(-1)!.period).toBe(last);
    expect(rows[0]).toMatchObject({ closedBy: "Owner", canClose: false, canReopen: true });
    expect(rows[0].closedAt).not.toBeNull();
    expect(rows[0].revaluationEntry).not.toBeNull();
    expect(rows[0].closed).toBe(true);
    expect(rows[1]).toMatchObject({ period: "2026-04", closed: false, closedAt: null, closedBy: null, canClose: true, canReopen: false });
    expect(rows.filter((r) => r.canClose)).toHaveLength(1);
    expect(rows.filter((r) => r.canReopen)).toHaveLength(1);
  });
  it("months before the latest closed one count as closed without their own row", async () => {
    await asSuperAdmin();
    await setJournalMode("SHADOW");
    await marchRate();
    const b = await lydBank();
    // An entry in 2025-11 from before the rule: the journal starts there, but only March has a row.
    await b.deposit("2025-11-10T10:00:00Z", "65");
    await b.deposit("2026-03-10T10:00:00Z", "650");
    await prisma.accountingPeriod.create({ data: { period: "2026-03", closedAt: new Date() } });

    const rows = await listPeriods();
    expect(rows[0].period).toBe("2025-11");
    for (const r of rows.filter((r) => r.period <= "2026-03")) expect(r.closed).toBe(true);
    expect(rows.find((r) => r.period === "2026-04")).toMatchObject({ closed: false, canClose: true });
    expect(rows.filter((r) => r.canClose)).toHaveLength(1);
    expect(rows.find((r) => r.canReopen)!.period).toBe("2026-03");

    await expectRefused(closePeriod("2025-12"), "ALREADY_CLOSED");
    const review = await reviewClose("2026-04");
    expect(review.checks.find((c) => c.key === "order")!.ok).toBe(true);
  });
});
