import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeBankAccount, makeThirdParty } from "../helpers/fixtures";
import { setJournalMode } from "../helpers/ledger";
import { usdFlow } from "../helpers/reconcile-flow";
import { cr, dr, post } from "../books/helpers";
import { cashAccountId, systemAccountId } from "@/lib/ledger/accounts";
import { periodEnd } from "@/lib/ledger/periods";
import { periodOf } from "@/lib/ledger/post";
import { computeRevaluation, postRevaluation } from "@/lib/ledger/revaluation";
import { perUsdRateOn } from "@/lib/fx";
import { runChecks } from "@/lib/reconcile/run";
import { JOURNAL_CHECKS } from "@/lib/reconcile/journal";
import { BooksError } from "@/modules/books/accounts";
import { getSettings } from "@/modules/settings/service";

const D = (v: string) => new Prisma.Decimal(v);

beforeEach(resetDb);

/** A cash rate (units of base per unit) in force from `date`. */
const rate = (currency: "USD" | "AED", rateToBase: string, date = "2026-03-20T10:00:00Z") =>
  prisma.exchangeRate.create({ data: { currency, rateToBase, effectiveFrom: new Date(date) } });

const lyd = (amount: string, r: string) => ({ amount, currency: "LYD" as const, rate: r });

const compute = (p: string) => prisma.$transaction((tx) => computeRevaluation(tx, p));
const postReval = (p: string) => prisma.$transaction((tx) => postRevaluation(tx, p, null));

async function tz() {
  return (await getSettings()).timezone;
}

/** USD per group up to period `p`, keyed by account|party|bank|currency. */
async function usdUpTo(p: string, accountId: string) {
  const lines = await prisma.journalLine.findMany({
    where: { accountId, entry: { status: "POSTED", period: { lte: p } } },
  });
  return lines.reduce((s, l) => s.plus(l.debitUsd).minus(l.creditUsd), D("0"));
}

describe("computeRevaluation / postRevaluation", () => {
  it("revalues an LYD cash account", async () => {
    await rate("USD", "6.25");
    const bank = await makeBankAccount({ currency: "LYD" });
    const cash = await cashAccountId(prisma, bank.id);
    const capital = await systemAccountId(prisma, "ownerCapital");
    await post("2026-03-10T10:00:00Z", [dr(cash, "100", lyd("650", "6.5"), { bankAccountId: bank.id }), cr(capital, "100")]);

    const r = await compute("2026-03");
    expect(r.missingRates).toEqual([]);
    expect(r.lines).toHaveLength(1);
    const [line] = r.lines;
    expect(line).toMatchObject({ accountId: cash, bankAccountId: bank.id, currency: "LYD", counterpartyId: null });
    expect(line.held.toString()).toBe("650");
    expect(line.usd.toString()).toBe("100");
    expect(line.target.toFixed(2)).toBe("104.00");
    expect(line.diff.toFixed(2)).toBe("4.00");
    expect(line.rate.toString()).toBe("6.25");
    expect(r.total.toFixed(2)).toBe("4.00");

    const posted = await postReval("2026-03");
    expect(posted).not.toBeNull();
    const fx = await systemAccountId(prisma, "unrealisedFx");
    const rounding = await systemAccountId(prisma, "rounding");
    const entry = await prisma.journalEntry.findUniqueOrThrow({ where: { id: posted!.entryId }, include: { lines: true } });
    expect(entry).toMatchObject({
      kind: "REVALUATION",
      sourceType: "REVALUATION",
      sourceId: "2026-03",
      period: "2026-03",
      reason: "Month-end revaluation 2026-03",
    });
    expect(entry.date.getTime()).toBe(periodEnd("2026-03", await tz()).getTime());
    expect(entry.lines).toHaveLength(2);
    expect(entry.lines.some((l) => l.accountId === rounding)).toBe(false);
    const cashLine = entry.lines.find((l) => l.accountId === cash)!;
    expect(cashLine.debitUsd.toFixed(2)).toBe("4.00");
    expect(cashLine.creditUsd.toFixed(2)).toBe("0.00");
    expect(cashLine.amount.toString()).toBe("0");
    expect(cashLine.rate.toString()).toBe("6.25");
    expect(cashLine.currency).toBe("LYD");
    expect(cashLine.bankAccountId).toBe(bank.id);
    const fxLine = entry.lines.find((l) => l.accountId === fx)!;
    expect(fxLine.creditUsd.toFixed(2)).toBe("4.00");
    expect(fxLine).toMatchObject({ currency: "USD" });
    expect(fxLine.amount.toFixed(2)).toBe("4.00");
    expect(fxLine.rate.toString()).toBe("1");

    const reversal = await prisma.journalEntry.findUniqueOrThrow({ where: { id: posted!.reversalId }, include: { lines: true } });
    expect(reversal).toMatchObject({ kind: "REVERSAL", reversesId: entry.id, period: "2026-04", reason: "Revaluation reversal 2026-03" });
    // The reversal reads 1 April: UTC midnight, still April in the business timezone.
    expect(reversal.date.toISOString()).toBe("2026-04-01T00:00:00.000Z");
    expect(periodOf(reversal.date, await tz())).toBe("2026-04");
    expect(reversal.lines.find((l) => l.accountId === cash)!.creditUsd.toFixed(2)).toBe("4.00");
    expect(reversal.lines.find((l) => l.accountId === fx)!.debitUsd.toFixed(2)).toBe("4.00");
  });

  it("revalues party balances per party and currency", async () => {
    await rate("USD", "6.25");
    const recv = await systemAccountId(prisma, "receivables");
    const pay = await systemAccountId(prisma, "payables");
    const sales = await systemAccountId(prisma, "sales");
    const stock = await systemAccountId(prisma, "stock");
    const a = await makeThirdParty({ name: "A", code: "A" });
    const b = await makeThirdParty({ name: "B", code: "B" });
    await post("2026-03-05T10:00:00Z", [dr(recv, "100", lyd("650", "6.5"), { counterpartyId: a.id }), cr(sales, "100")]);
    await post("2026-03-06T10:00:00Z", [dr(stock, "50"), cr(pay, "50", lyd("325", "6.5"), { counterpartyId: b.id })]);
    await post("2026-03-07T10:00:00Z", [dr(recv, "20", {}, { counterpartyId: a.id }), cr(sales, "20")]);

    const r = await compute("2026-03");
    expect(r.lines).toHaveLength(2);
    const la = r.lines.find((l) => l.counterpartyId === a.id)!;
    const lb = r.lines.find((l) => l.counterpartyId === b.id)!;
    expect(la).toMatchObject({ accountId: recv, currency: "LYD" });
    expect(la.diff.toFixed(2)).toBe("4.00");
    expect(lb).toMatchObject({ accountId: pay, currency: "LYD" });
    expect(lb.held.toString()).toBe("-325");
    expect(lb.target.toFixed(2)).toBe("-52.00");
    expect(lb.diff.toFixed(2)).toBe("-2.00");
    expect(r.total.toFixed(2)).toBe("2.00");

    const posted = await postReval("2026-03");
    const lines = await prisma.journalLine.findMany({ where: { entryId: posted!.entryId } });
    expect(lines.find((l) => l.counterpartyId === b.id)!.creditUsd.toFixed(2)).toBe("2.00");
    expect(lines.find((l) => l.counterpartyId === a.id)!.debitUsd.toFixed(2)).toBe("4.00");
  });

  it("revalues AED at the cross rate", async () => {
    await rate("USD", "6.25");
    await rate("AED", "1.7");
    const bank = await makeBankAccount({ currency: "AED" });
    const cash = await cashAccountId(prisma, bank.id);
    const capital = await systemAccountId(prisma, "ownerCapital");
    await post("2026-03-10T10:00:00Z", [dr(cash, "100", { amount: "367", currency: "AED", rate: "3.67" }, { bankAccountId: bank.id }), cr(capital, "100")]);

    const perUsd = D("6.25").div(D("1.7")).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);
    expect((await perUsdRateOn("AED", periodEnd("2026-03", await tz())))!.toString()).toBe(perUsd.toString());
    const [line] = (await compute("2026-03")).lines;
    expect(line.rate.toString()).toBe(perUsd.toString());
    const target = D("367").div(perUsd).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    expect(line.target.toString()).toBe(target.toString());
    expect(line.diff.toString()).toBe(target.minus(100).toString());
  });

  it("a zero-dinar group is cleared", async () => {
    await rate("USD", "6.25");
    const recv = await systemAccountId(prisma, "receivables");
    const sales = await systemAccountId(prisma, "sales");
    const stock = await systemAccountId(prisma, "stock");
    const a = await makeThirdParty();
    await post("2026-03-05T10:00:00Z", [dr(recv, "100.01", lyd("650", "6.4994"), { counterpartyId: a.id }), cr(sales, "100.01")]);
    await post("2026-03-06T10:00:00Z", [dr(stock, "100"), cr(recv, "100", lyd("650", "6.5"), { counterpartyId: a.id })]);

    const [line] = (await compute("2026-03")).lines;
    expect(line.held.toString()).toBe("0");
    expect(line.target.toString()).toBe("0");
    expect(line.diff.toFixed(2)).toBe("-0.01");
  });

  it("re-close posts only the difference", async () => {
    await rate("USD", "6.25");
    const bank1 = await makeBankAccount({ currency: "LYD" });
    const bank2 = await makeBankAccount({ currency: "LYD" });
    const cash1 = await cashAccountId(prisma, bank1.id);
    const cash2 = await cashAccountId(prisma, bank2.id);
    const capital = await systemAccountId(prisma, "ownerCapital");
    await post("2026-03-10T10:00:00Z", [dr(cash1, "100", lyd("650", "6.5"), { bankAccountId: bank1.id }), cr(capital, "100")]);
    await postReval("2026-03");
    expect((await compute("2026-03")).lines).toEqual([]);

    await post("2026-03-15T10:00:00Z", [dr(cash2, "10", lyd("65", "6.5"), { bankAccountId: bank2.id }), cr(capital, "10")]);
    const r = await compute("2026-03");
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0].accountId).toBe(cash2);
    expect(r.lines[0].diff.toFixed(2)).toBe("0.40");

    await postReval("2026-03");
    expect((await usdUpTo("2026-03", cash1)).toFixed(2)).toBe("104.00");
    expect((await usdUpTo("2026-03", cash2)).toFixed(2)).toBe("10.40");
    // April starts back at the booked cost.
    expect((await usdUpTo("2026-04", cash1)).toFixed(2)).toBe("100.00");
  });

  it("journal checks stay green after revaluation", async () => {
    await asSuperAdmin();
    await setJournalMode("SHADOW");
    await usdFlow({ partyOpenings: true });
    const failing = async () =>
      (await runChecks(prisma, JOURNAL_CHECKS)).filter((c) => !c.ok).map((c) => c.key);
    expect(await failing()).toEqual([]);

    // A month-end rate different from the one the flow booked at.
    const now = new Date();
    await rate("USD", "6.1", now.toISOString());
    const p = periodOf(now, await tz());
    const before = await compute(p);
    expect(before.lines.length).toBeGreaterThan(0);
    const posted = await postReval(p);
    expect(posted).not.toBeNull();
    expect(await failing()).toEqual([]);
  });

  it("nothing to revalue posts nothing", async () => {
    const recv = await systemAccountId(prisma, "receivables");
    const sales = await systemAccountId(prisma, "sales");
    const a = await makeThirdParty();
    await post("2026-03-05T10:00:00Z", [dr(recv, "100", {}, { counterpartyId: a.id }), cr(sales, "100")]);
    expect(await postReval("2026-03")).toBeNull();
    expect(await prisma.journalEntry.count({ where: { kind: "REVALUATION" } })).toBe(0);
  });

  it("a missing rate is refused", async () => {
    await prisma.exchangeRate.deleteMany({ where: { currency: "USD" } });
    const bank = await makeBankAccount({ currency: "LYD" });
    const cash = await cashAccountId(prisma, bank.id);
    const capital = await systemAccountId(prisma, "ownerCapital");
    await post("2026-03-10T10:00:00Z", [dr(cash, "100", lyd("650", "6.5"), { bankAccountId: bank.id }), cr(capital, "100")]);

    expect((await compute("2026-03")).missingRates).toEqual(["LYD"]);
    const err = await postReval("2026-03").catch((e) => e);
    expect(err).toBeInstanceOf(BooksError);
    expect((err as BooksError).code).toBe("NO_RATE");
  });
});
