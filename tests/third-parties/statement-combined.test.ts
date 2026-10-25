import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import { postCreditEntry } from "@/modules/banking/service";
import { getPartyStatement, getPartyPositions } from "@/modules/third-parties/statement";
import { listPartyFigures } from "@/modules/third-parties/service";

// ---------------------------------------------------------------------------
// The one-table statement (COMBINED layout, the default).
//
// The ledger still stores what a party owes us and what we owe them as two
// buckets. This layout only DISPLAYS them as one debit/credit table per
// currency, with one signed running balance: positive means they owe us,
// negative means we owe them. The case that made it necessary is a vendor we
// paid an advance to — the advance sat in "owes you" and every bill in "you
// owe", and nobody could read the real position off either table.
// ---------------------------------------------------------------------------

const day = (iso: string) => new Date(`${iso}T12:00:00Z`);

async function post(
  counterpartyId: string,
  direction: "RECEIVABLE" | "PAYABLE",
  amountDelta: ReturnType<typeof dec>,
  valueDate: Date,
  over: { currency?: "LYD" | "USD"; type?: "OPENING" } = {},
) {
  return prisma.$transaction((tx) =>
    postCreditEntry(tx, {
      counterpartyId,
      currency: over.currency ?? "USD",
      direction,
      type: over.type ?? (amountDelta.isNegative() ? "SETTLEMENT" : "ACCRUED"),
      amountDelta,
      valueDate,
      exchangeRate: dec(1),
    }),
  );
}

/** A vendor with an advance paid to them, three bills, and one bill paid. */
async function vendorWithAdvance() {
  const party = await makeThirdParty();
  await post(party.id, "PAYABLE", dec(31935), day("2026-08-22"));
  await post(party.id, "PAYABLE", dec(27686), day("2026-08-23"));
  await post(party.id, "RECEIVABLE", dec(15000), day("2026-08-26"), { type: "OPENING" });
  await post(party.id, "PAYABLE", dec(120), day("2026-08-27"));
  await post(party.id, "PAYABLE", dec(-31935), day("2026-09-19"));
  return party;
}

describe("getPartyStatement — one table", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("is the default layout", async () => {
    const party = await vendorWithAdvance();
    const statement = await getPartyStatement({ partyId: party.id, to: day("2026-10-01") });
    expect(statement.blocks).toHaveLength(1);
    expect(statement.blocks[0].direction).toBe("NET");
  });

  it("merges both sides into one date-ordered table with one running balance", async () => {
    const party = await vendorWithAdvance();
    const statement = await getPartyStatement({
      partyId: party.id,
      to: day("2026-10-01"),
      layout: "COMBINED",
    });

    const [block] = statement.blocks;
    expect(block.currency).toBe("USD");
    expect(block.lines.map((l) => l.balance.toString())).toEqual([
      "-31935",
      "-59621",
      "-44621",
      "-44741",
      "-12806",
    ]);
    // Their bills are credits; the advance and our payment are debits.
    expect(block.lines.map((l) => [l.debit?.toString() ?? null, l.credit?.toString() ?? null])).toEqual([
      [null, "31935"],
      [null, "27686"],
      ["15000", null],
      [null, "120"],
      ["31935", null],
    ]);
    expect(block.closing.toString()).toBe("-12806");
    expect(block.totalDebit.toString()).toBe("46935");
    expect(block.totalCredit.toString()).toBe("59741");
    // Each line still says which side of the ledger it came from.
    expect(block.lines.map((l) => l.direction)).toEqual([
      "PAYABLE",
      "PAYABLE",
      "RECEIVABLE",
      "PAYABLE",
      "PAYABLE",
    ]);
  });

  it("nets the opening balance of both sides when the period has a start", async () => {
    const party = await vendorWithAdvance();
    const statement = await getPartyStatement({
      partyId: party.id,
      from: day("2026-08-25"),
      to: day("2026-10-01"),
      layout: "COMBINED",
    });

    const [block] = statement.blocks;
    expect(block.opening.toString()).toBe("-59621");
    expect(block.lines).toHaveLength(3);
    expect(block.closing.toString()).toBe("-12806");
  });

  it("keeps one table per currency", async () => {
    const party = await makeThirdParty();
    await post(party.id, "RECEIVABLE", dec(500), day("2026-01-05"), { currency: "LYD" });
    await post(party.id, "PAYABLE", dec(200), day("2026-01-06"), { currency: "USD" });

    const statement = await getPartyStatement({
      partyId: party.id,
      to: day("2026-02-01"),
      layout: "COMBINED",
    });
    expect(statement.blocks.map((b) => [b.currency, b.closing.toString()])).toEqual([
      ["LYD", "500"],
      ["USD", "-200"],
    ]);
  });

  it("hides a table only when the NET balance is settled", async () => {
    const party = await makeThirdParty();
    await post(party.id, "RECEIVABLE", dec(500), day("2026-01-05"));
    await post(party.id, "PAYABLE", dec(500), day("2026-01-06"));

    const shown = await getPartyStatement({
      partyId: party.id,
      to: day("2026-02-01"),
      layout: "COMBINED",
    });
    expect(shown.blocks).toHaveLength(1);
    expect(shown.blocks[0].closing.toString()).toBe("0");

    const hidden = await getPartyStatement({
      partyId: party.id,
      to: day("2026-02-01"),
      layout: "COMBINED",
      hideSettled: true,
    });
    expect(hidden.blocks).toHaveLength(0);
  });

  it("states the net position in the summary", async () => {
    const party = await vendorWithAdvance();
    const statement = await getPartyStatement({
      partyId: party.id,
      to: day("2026-10-01"),
      layout: "COMBINED",
    });
    expect(statement.summary.receivable).toEqual([]);
    expect(statement.summary.payable.map((p) => [p.currency, p.balance.toString()])).toEqual([
      ["USD", "12806"],
    ]);
  });

  it("still splits the two sides when asked", async () => {
    const party = await vendorWithAdvance();
    const statement = await getPartyStatement({
      partyId: party.id,
      to: day("2026-10-01"),
      layout: "SPLIT",
    });
    expect(statement.blocks.map((b) => [b.direction, b.closing.toString()])).toEqual([
      ["RECEIVABLE", "15000"],
      ["PAYABLE", "27806"],
    ]);
  });
});

describe("net positions", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("nets the party's current position per currency", async () => {
    const party = await vendorWithAdvance();
    const net = await getPartyPositions(party.id, "COMBINED");
    expect(net.receivable).toEqual([]);
    expect(net.payable.map((p) => [p.currency, p.balance.toString()])).toEqual([["USD", "12806"]]);

    const split = await getPartyPositions(party.id, "SPLIT");
    expect(split.receivable.map((p) => p.balance.toString())).toEqual(["15000"]);
    expect(split.payable.map((p) => p.balance.toString())).toEqual(["27806"]);
  });

  it("drops a position that nets to zero", async () => {
    const party = await makeThirdParty();
    await post(party.id, "RECEIVABLE", dec(500), day("2026-01-05"));
    await post(party.id, "PAYABLE", dec(500), day("2026-01-06"));
    const net = await getPartyPositions(party.id, "COMBINED");
    expect(net.receivable).toEqual([]);
    expect(net.payable).toEqual([]);
  });

  it("nets the balances beside each row of the parties list", async () => {
    const party = await vendorWithAdvance();
    const figures = await listPartyFigures([party.id], { balances: true, invoices: false });
    const row = figures.get(party.id)!;
    expect(row.receivable).toEqual([]);
    expect(row.payable).toEqual([{ currency: "USD", balance: "12806" }]);
  });
});
