import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import { postCreditEntry } from "@/modules/banking/service";
import {
  getPartyStatement,
  getPartyPositions,
  splitDebitCredit,
} from "@/modules/third-parties/statement";

// ---------------------------------------------------------------------------
// Statement of account.
//
// Two things here are easy to get silently wrong and expensive to discover from
// a customer's phone call:
//
//  1. The debit/credit column FLIPS between RECEIVABLE and PAYABLE. The payable
//     branch is the one nobody looks at again after writing it.
//  2. The running balance is accumulated in valueDate order from the opening
//     balance — NOT read off `CreditEntry.balanceAfter`, which was computed in
//     insertion order. Posting entries out of date order is the case that tells
//     these two apart, so that is what the ordering test does.
// ---------------------------------------------------------------------------

const day = (iso: string) => new Date(`${iso}T12:00:00Z`);

async function post(
  counterpartyId: string,
  direction: "RECEIVABLE" | "PAYABLE",
  amountDelta: ReturnType<typeof dec>,
  valueDate: Date,
  over: { currency?: "LYD" | "USD" | "AED"; description?: string } = {},
) {
  return prisma.$transaction((tx) =>
    postCreditEntry(tx, {
      counterpartyId,
      currency: over.currency ?? "LYD",
      direction,
      type: amountDelta.isNegative() ? "SETTLEMENT" : "ACCRUED",
      amountDelta,
      valueDate,
      description: over.description ?? null,
      exchangeRate: dec(1),
    }),
  );
}

describe("splitDebitCredit", () => {
  it("puts a growing RECEIVABLE in debit and its settlement in credit", () => {
    expect(splitDebitCredit("RECEIVABLE", dec(3000)).debit?.toString()).toBe("3000");
    expect(splitDebitCredit("RECEIVABLE", dec(3000)).credit).toBeNull();
    expect(splitDebitCredit("RECEIVABLE", dec(-1000)).credit?.toString()).toBe("1000");
    expect(splitDebitCredit("RECEIVABLE", dec(-1000)).debit).toBeNull();
  });

  it("mirrors it for a PAYABLE — a liability is credited as it grows", () => {
    expect(splitDebitCredit("PAYABLE", dec(5000)).credit?.toString()).toBe("5000");
    expect(splitDebitCredit("PAYABLE", dec(5000)).debit).toBeNull();
    expect(splitDebitCredit("PAYABLE", dec(-2000)).debit?.toString()).toBe("2000");
    expect(splitDebitCredit("PAYABLE", dec(-2000)).credit).toBeNull();
  });
});

describe("getPartyStatement", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("keeps each currency in its own block and never totals them", async () => {
    const party = await makeThirdParty();
    await post(party.id, "RECEIVABLE", dec(3000), day("2026-01-05"), { currency: "USD" });
    await post(party.id, "RECEIVABLE", dec(82000), day("2026-02-02"), { currency: "LYD" });

    const statement = await getPartyStatement({ layout: "SPLIT", partyId: party.id, to: day("2026-03-01") });

    expect(statement.blocks).toHaveLength(2);
    const usd = statement.blocks.find((b) => b.currency === "USD");
    const lyd = statement.blocks.find((b) => b.currency === "LYD");
    expect(usd?.closing.equals(dec(3000))).toBe(true);
    expect(lyd?.closing.equals(dec(82000))).toBe(true);
  });

  it("splits RECEIVABLE from PAYABLE for a party that is both, without netting", async () => {
    const party = await makeThirdParty({ isCustomer: true, isVendor: true });
    await post(party.id, "RECEIVABLE", dec(3000), day("2026-01-05"));
    await post(party.id, "PAYABLE", dec(5000), day("2026-01-11"));

    const statement = await getPartyStatement({ layout: "SPLIT", partyId: party.id, to: day("2026-03-01") });

    const receivable = statement.blocks.find((b) => b.direction === "RECEIVABLE");
    const payable = statement.blocks.find((b) => b.direction === "PAYABLE");
    expect(receivable?.closing.equals(dec(3000))).toBe(true);
    expect(payable?.closing.equals(dec(5000))).toBe(true);
    // Receivable first, and the two are never combined into one figure.
    expect(statement.blocks.map((b) => b.direction)).toEqual(["RECEIVABLE", "PAYABLE"]);
  });

  it("runs the balance in valueDate order even when entries were posted out of order", async () => {
    const party = await makeThirdParty();
    // Posted late-first: `balanceAfter` on these rows is 1000 then 1300, which
    // is NOT the date-ordered sequence. Reading it would print 1000, 1300.
    await post(party.id, "RECEIVABLE", dec(1000), day("2026-02-10"));
    await post(party.id, "RECEIVABLE", dec(300), day("2026-01-04"));

    const statement = await getPartyStatement({ layout: "SPLIT", partyId: party.id, to: day("2026-03-01") });
    const block = statement.blocks[0];

    expect(block.lines.map((line) => line.balance.toString())).toEqual(["300", "1300"]);
    expect(block.closing.equals(dec(1300))).toBe(true);
  });

  it("derives the opening balance from entries before `from` and reconciles the totals", async () => {
    const party = await makeThirdParty();
    await post(party.id, "RECEIVABLE", dec(1200), day("2025-12-20"));
    await post(party.id, "RECEIVABLE", dec(3000), day("2026-01-05"));
    await post(party.id, "RECEIVABLE", dec(-1000), day("2026-01-20"));

    const statement = await getPartyStatement({
      layout: "SPLIT",
      partyId: party.id,
      from: day("2026-01-01"),
      to: day("2026-01-31"),
    });
    const block = statement.blocks[0];

    expect(block.opening.equals(dec(1200))).toBe(true);
    expect(block.lines).toHaveLength(2);
    expect(block.totalDebit.equals(dec(3000))).toBe(true);
    expect(block.totalCredit.equals(dec(1000))).toBe(true);
    // The identity a statement lives or dies by.
    expect(block.opening.plus(block.totalDebit).minus(block.totalCredit).equals(block.closing)).toBe(
      true,
    );
    expect(block.closing.equals(dec(3200))).toBe(true);
  });

  it("still shows a bucket that has an opening balance but no movement in range", async () => {
    const party = await makeThirdParty();
    await post(party.id, "RECEIVABLE", dec(3000), day("2025-11-02"));

    const statement = await getPartyStatement({
      layout: "SPLIT",
      partyId: party.id,
      from: day("2026-01-01"),
      to: day("2026-01-31"),
    });

    // A customer who owed 3,000 and did nothing this month still owes 3,000 —
    // dropping this block is the failure that makes a statement dangerous.
    expect(statement.blocks).toHaveLength(1);
    expect(statement.blocks[0].lines).toHaveLength(0);
    expect(statement.blocks[0].opening.equals(dec(3000))).toBe(true);
    expect(statement.blocks[0].closing.equals(dec(3000))).toBe(true);
  });

  it("drops a bucket settled to zero with no movement in range", async () => {
    const party = await makeThirdParty();
    await post(party.id, "RECEIVABLE", dec(500), day("2025-11-02"));
    await post(party.id, "RECEIVABLE", dec(-500), day("2025-11-20"));

    const statement = await getPartyStatement({
      layout: "SPLIT",
      partyId: party.id,
      from: day("2026-01-01"),
      to: day("2026-01-31"),
    });

    expect(statement.blocks).toHaveLength(0);
  });

  it("includes entries dated on the `to` day itself", async () => {
    const party = await makeThirdParty();
    await post(party.id, "RECEIVABLE", dec(750), day("2026-01-31"));

    const statement = await getPartyStatement({
      layout: "SPLIT",
      partyId: party.id,
      from: day("2026-01-01"),
      to: day("2026-01-31"),
    });

    expect(statement.blocks[0].lines).toHaveLength(1);
    expect(statement.blocks[0].closing.equals(dec(750))).toBe(true);
  });

  it("narrows to one currency or one side, and still offers every currency to the filter", async () => {
    const party = await makeThirdParty({ isCustomer: true, isVendor: true });
    await post(party.id, "RECEIVABLE", dec(3000), day("2026-01-05"), { currency: "USD" });
    await post(party.id, "RECEIVABLE", dec(82000), day("2026-01-06"));
    await post(party.id, "PAYABLE", dec(5000), day("2026-01-11"));

    const usdOnly = await getPartyStatement({
      layout: "SPLIT",
      partyId: party.id,
      to: day("2026-03-01"),
      currency: ["USD"],
    });
    expect(usdOnly.blocks).toHaveLength(1);
    expect(usdOnly.blocks[0].currency).toBe("USD");
    // The dropdown must not collapse to the currency you just picked.
    expect(usdOnly.currencies).toEqual(["LYD", "USD"]);

    const payableOnly = await getPartyStatement({
      layout: "SPLIT",
      partyId: party.id,
      to: day("2026-03-01"),
      direction: "PAYABLE",
    });
    expect(payableOnly.blocks.map((b) => b.direction)).toEqual(["PAYABLE"]);
  });

  it("hides a fully settled block only when asked, and keeps it otherwise", async () => {
    const party = await makeThirdParty();
    await post(party.id, "RECEIVABLE", dec(900), day("2026-01-05"));
    await post(party.id, "RECEIVABLE", dec(-900), day("2026-01-25"));
    await post(party.id, "RECEIVABLE", dec(400), day("2026-01-08"), { currency: "USD" });

    const range = { layout: "SPLIT" as const, partyId: party.id, from: day("2026-01-01"), to: day("2026-01-31") };

    // By default the settled block stays: the period is exactly what explains
    // how it reached zero, which is what someone auditing the month wants.
    const shown = await getPartyStatement(range);
    expect(shown.blocks).toHaveLength(2);
    expect(shown.blocks.find((b) => b.currency === "LYD")?.closing.isZero()).toBe(true);

    const hidden = await getPartyStatement({ ...range, hideSettled: true });
    expect(hidden.blocks.map((b) => b.currency)).toEqual(["USD"]);
  });

  it("omits a currency with no rate on file rather than failing the statement", async () => {
    // The harness seeds a rate for every non-base currency, so the "no rate"
    // case has to be arranged by removing one. This is the path where `rateOn`
    // would throw NO_RATE and take the whole page down with it.
    await prisma.exchangeRate.deleteMany({ where: { currency: "AED" } });

    const party = await makeThirdParty();
    await post(party.id, "RECEIVABLE", dec(400), day("2026-01-05"));
    await post(party.id, "RECEIVABLE", dec(100), day("2026-01-06"), { currency: "AED" });

    const statement = await getPartyStatement({ layout: "SPLIT", partyId: party.id, to: day("2026-02-01") });

    // The AED block still renders with its own balance — only the indicative
    // base figure is withheld, and the summary says which currency it dropped.
    expect(statement.blocks).toHaveLength(2);
    expect(statement.summary.missingRates).toContain("AED");
    expect(statement.summary.receivableBase.equals(dec(400))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The details-tab summary.
//
// It reads the denormalized `CreditBalance` rows rather than accumulating the
// ledger, which buys a cheap query and one obligation: the two must never
// disagree. That is what the first test pins — if `postCreditEntry` ever
// updates the balance differently from how the statement accumulates it, the
// details tab and the statement tab would quote different figures for the same
// party, and the person holding both printouts would be right to distrust us.
// ---------------------------------------------------------------------------

describe("getPartyPositions", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("agrees with the closing balance of an unfiltered statement", async () => {
    const party = await makeThirdParty();
    await post(party.id, "RECEIVABLE", dec(3000), day("2026-01-05"));
    await post(party.id, "RECEIVABLE", dec(-1200), day("2026-01-20"));
    await post(party.id, "PAYABLE", dec(800), day("2026-01-25"), { currency: "USD" });

    const statement = await getPartyStatement({ layout: "SPLIT", partyId: party.id, to: day("2026-03-01") });
    const summary = await getPartyPositions(party.id, "SPLIT");

    const closing = (direction: "RECEIVABLE" | "PAYABLE", currency: string) =>
      statement.blocks.find((b) => b.direction === direction && b.currency === currency)!.closing;

    expect(summary.receivable).toHaveLength(1);
    expect(summary.receivable[0].balance.equals(closing("RECEIVABLE", "LYD"))).toBe(true);
    expect(summary.receivable[0].balance.equals(dec(1800))).toBe(true);
    expect(summary.payable).toHaveLength(1);
    expect(summary.payable[0].balance.equals(closing("PAYABLE", "USD"))).toBe(true);
  });

  it("drops a settled position — a zero is not something to report", async () => {
    const party = await makeThirdParty();
    await post(party.id, "RECEIVABLE", dec(500), day("2026-01-05"));
    await post(party.id, "RECEIVABLE", dec(-500), day("2026-01-06"));
    await post(party.id, "PAYABLE", dec(900), day("2026-01-07"));

    const summary = await getPartyPositions(party.id, "SPLIT");

    expect(summary.receivable).toHaveLength(0);
    expect(summary.receivableBase.isZero()).toBe(true);
    expect(summary.payable.map((p) => p.balance.toString())).toEqual(["900"]);
  });

  it("returns empty sides for a party with no credit activity at all", async () => {
    // The details tab renders this for every party that has never been sold to
    // on credit, so it must be a quiet empty rather than a throw.
    const party = await makeThirdParty();
    const summary = await getPartyPositions(party.id, "SPLIT");

    expect(summary.receivable).toHaveLength(0);
    expect(summary.payable).toHaveLength(0);
    expect(summary.missingRates).toEqual([]);
  });

  it("withholds only the base figure when a currency has no rate on file", async () => {
    await prisma.exchangeRate.deleteMany({ where: { currency: "AED" } });
    const party = await makeThirdParty();
    await post(party.id, "RECEIVABLE", dec(400), day("2026-01-05"));
    await post(party.id, "RECEIVABLE", dec(100), day("2026-01-06"), { currency: "AED" });

    const summary = await getPartyPositions(party.id, "SPLIT");

    expect(summary.receivable).toHaveLength(2);
    expect(summary.missingRates).toContain("AED");
    expect(summary.receivableBase.equals(dec(400))).toBe(true);
  });
});
