import { perMainOf } from "@/lib/measure";
import { perMain } from "../helpers/rates";
import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import { createAccount, createTransfer, postCreditEntry } from "@/modules/banking/service";
import {
  postManualTransaction,
  postPartyOpeningBalance,
  reverseManualTransaction,
} from "@/modules/banking/manual";
import { createPartySettlement, positionEffect } from "@/modules/banking/settlements";

// ---------------------------------------------------------------------------
// The two ledger chokepoints freeze a USD value beside their base value
// (lib/measure.ts): base ÷ usdRate, where usdRate is the row's own rate for a
// USD row and the table USD rate at its moment otherwise.
// ---------------------------------------------------------------------------

const account = (over: Partial<Parameters<typeof createAccount>[0]> = {}) => ({
  name: "حساب",
  type: "CASH" as const,
  currency: "LYD" as const,
  isDefault: false,
  ...over,
});

const usdRate = (rate: string, effectiveFrom = new Date(Date.now() - 3_600_000)) =>
  prisma.currencyRate.create({ data: { currency: "LYD", effectiveFrom, rateToMain: perMain(rate) } });

const str = (value: Prisma.Decimal | null) => (value === null ? null : value.toFixed(2));

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await usdRate("10");
});

describe("cash ledger", () => {
  it("an LYD cash movement measures at the table USD rate", async () => {
    const acc = await createAccount(account({ openingBalance: "1000" }));
    const row = await prisma.accountTransaction.findFirstOrThrow({ where: { accountId: acc.id } });
    expect(row.type).toBe("OPENING");
    expect(perMainOf(row.rateToMain!).toString()).toBe("10");
    expect(str(row.amountDeltaMain)).toBe("100.00");
  });

  it("a USD cash movement measures to its own amount even at a negotiated rate", async () => {
    const usd = await createAccount(account({ currency: "USD", openingBalance: "100" }));
    const lyd = await createAccount(account());
    const transfer = await createTransfer({
      fromAccountId: usd.id,
      toAccountId: lyd.id,
      fromAmount: "100",
      rate: "11.5",
    });
    const out = await prisma.accountTransaction.findFirstOrThrow({
      where: { transferId: transfer.id, accountId: usd.id },
    });
    expect(out.rateToMain!.toString()).toBe("1");
    expect(str(out.amountDeltaMain)).toBe("-100.00");
  });

  it("a reversal is measured at its original's rate, so the two cancel", async () => {
    const acc = await createAccount(account());
    const party = await makeThirdParty();
    await prisma.creditBalance.create({
      data: { counterpartyId: party.id, currency: "LYD", direction: "RECEIVABLE", balance: dec(5000) },
    });
    const original = await postManualTransaction({
      kind: "RECEIVE",
      accountId: acc.id,
      counterpartyId: party.id,
      amount: "1200",
    });
    await usdRate("12", new Date());
    const reversal = await reverseManualTransaction(original.id, { reason: "خطأ" });

    const first = await prisma.accountTransaction.findUniqueOrThrow({ where: { id: original.id } });
    expect(str(first.amountDeltaMain)).toBe("120.00");
    expect(str(reversal.amountDeltaMain)).toBe("-120.00");
  });

  it("with no rate on file, that currency's money is refused, never guessed", async () => {
    await prisma.currencyRate.deleteMany();
    await expect(createAccount(account({ openingBalance: "500" }))).rejects.toMatchObject({ code: "NO_RATE" });
    // The main currency needs none.
    const usd = await createAccount(account({ currency: "USD", openingBalance: "500" }));
    const row = await prisma.accountTransaction.findFirstOrThrow({ where: { accountId: usd.id } });
    expect(str(row.amountDeltaMain)).toBe("500.00");
  });
});

describe("credit ledger", () => {
  it("a credit entry measures like a cash movement", async () => {
    const party = await makeThirdParty();
    const lyd = await postPartyOpeningBalance({
      counterpartyId: party.id,
      currency: "LYD",
      direction: "RECEIVABLE",
      amount: "1000",
    });
    expect(perMainOf(lyd.rateToMain!).toString()).toBe("10");
    expect(str(lyd.amountDeltaMain)).toBe("100.00");

    const usd = await postPartyOpeningBalance({
      counterpartyId: party.id,
      currency: "USD",
      direction: "RECEIVABLE",
      amount: "100",
    });
    expect(usd.rateToMain!.toString()).toBe("1");
    expect(str(usd.amountDeltaMain)).toBe("100.00");
  });

  it("a crossing credit movement measures both rows", async () => {
    const party = await makeThirdParty();
    const post = (amountDelta: string, overflow?: "CROSS") =>
      prisma.$transaction((tx) =>
        postCreditEntry(tx, {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          type: overflow ? "SETTLEMENT" : "ACCRUED",
          amountDelta: dec(amountDelta),
          overflow,
        }),
      );
    await post("300");
    await post("-800", "CROSS");

    const rows = await prisma.creditEntry.findMany({
      where: { counterpartyId: party.id, type: "SETTLEMENT" },
      orderBy: { createdAt: "asc" },
    });
    expect(rows.map((r) => perMainOf(r.rateToMain!).toString())).toEqual(["10", "10"]);
    expect(rows.map((r) => str(r.amountDeltaMain))).toEqual(["-30.00", "50.00"]);
  });
});

describe("party settlements", () => {
  it("a cross-currency settlement records its USD difference", async () => {
    const a = await makeThirdParty({ name: "A", code: "A" });
    const b = await makeThirdParty({ name: "B", code: "B" });
    for (const [id, currency, direction, amount] of [
      [a.id, "USD", "RECEIVABLE", "1000"],
      [b.id, "AED", "PAYABLE", "5000"],
    ] as const) {
      await prisma.$transaction((tx) =>
        postCreditEntry(tx, { counterpartyId: id, currency, direction, type: "ACCRUED", amountDelta: dec(amount) }),
      );
    }

    const settlement = await createPartySettlement({
      fromPartyId: a.id,
      fromCurrency: "USD",
      fromDirection: "RECEIVABLE",
      fromAmount: "1000",
      toPartyId: b.id,
      toCurrency: "AED",
      toDirection: "PAYABLE",
      rate: "3.6",
    });

    const legs = await prisma.creditEntry.findMany({
      where: { sourceType: "SETTLEMENT", sourceId: settlement.id },
    });
    expect(legs).toHaveLength(2);
    const sum = legs.reduce(
      (acc, leg) => acc.plus(positionEffect(leg.direction, leg.amountDeltaMain!)),
      dec(0),
    );
    // 1,000 USD given up (−1000.00) against 3,600 AED × 0.272 = 979.20 gained.
    expect(str(settlement.fxDifferenceMain)).toBe(sum.toFixed(2));
    expect(str(settlement.fxDifferenceMain)).toBe("-20.80");
      });
});
