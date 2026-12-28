import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import type { CurrencyCode } from "@/lib/currencies";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeThirdParty } from "../helpers/fixtures";
import { BankError, postCreditEntry } from "@/modules/banking/service";
import {
  createPartySettlement,
  legDelta,
  positionEffect,
} from "@/modules/banking/settlements";

// ---------------------------------------------------------------------------
// Settlements between third parties — حوالة and مقاصة.
//
// The property under test is that a settlement never creates or destroys value:
// one leg costs us exactly what the other gains. Everything else here is a
// consequence of that, including same-party netting, which is not a separate
// feature but the case where both legs name the same party.
// ---------------------------------------------------------------------------

const ZERO = new Prisma.Decimal(0);

async function balance(
  counterpartyId: string,
  currency: CurrencyCode,
  direction: "RECEIVABLE" | "PAYABLE",
) {
  const row = await prisma.creditBalance.findUnique({
    where: { counterpartyId_currency_direction: { counterpartyId, currency, direction } },
    select: { balance: true },
  });
  return row?.balance ?? ZERO;
}

/** Seed an obligation directly, so a test starts from a known position. */
async function givePosition(
  counterpartyId: string,
  currency: CurrencyCode,
  direction: "RECEIVABLE" | "PAYABLE",
  amount: string,
) {
  await prisma.$transaction((tx) =>
    postCreditEntry(tx, {
      counterpartyId,
      currency: currency as never,
      direction,
      type: "ACCRUED",
      amountDelta: new Prisma.Decimal(amount),
    }),
  );
}

async function party(name: string) {
  return makeThirdParty({ name, code: name });
}

describe("settlements between third parties", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  // -------------------------------------------------------------------------
  // The pure functions. Isolated because an inverted sign here balances
  // arithmetically while meaning the opposite of what happened.
  // -------------------------------------------------------------------------

  describe("positionEffect", () => {
    it("values a RECEIVABLE going up as a gain and a PAYABLE going up as a loss", () => {
      expect(positionEffect("RECEIVABLE", new Prisma.Decimal(100)).toString()).toBe("100");
      expect(positionEffect("PAYABLE", new Prisma.Decimal(100)).toString()).toBe("-100");
      expect(positionEffect("RECEIVABLE", new Prisma.Decimal(-100)).toString()).toBe("-100");
      expect(positionEffect("PAYABLE", new Prisma.Decimal(-100)).toString()).toBe("100");
    });
  });

  describe("legDelta", () => {
    // This is the whole model in four assertions: whichever direction a leg
    // has, the `from` side must cost us the amount and the `to` side gain it.
    it("makes every `from` leg cost exactly the amount", () => {
      const amount = new Prisma.Decimal(100);
      for (const direction of ["RECEIVABLE", "PAYABLE"] as const) {
        const delta = legDelta("from", direction, amount);
        expect(positionEffect(direction, delta).toString()).toBe("-100");
      }
    });

    it("makes every `to` leg gain exactly the amount", () => {
      const amount = new Prisma.Decimal(100);
      for (const direction of ["RECEIVABLE", "PAYABLE"] as const) {
        const delta = legDelta("to", direction, amount);
        expect(positionEffect(direction, delta).toString()).toBe("100");
      }
    });

    it("reduces a receivable but INCREASES a payable on the `from` side", () => {
      // Both cost us; they just do it in opposite directions on the ledger,
      // which is the confusion the model exists to make checkable.
      expect(legDelta("from", "RECEIVABLE", new Prisma.Decimal(100)).toString()).toBe("-100");
      expect(legDelta("from", "PAYABLE", new Prisma.Decimal(100)).toString()).toBe("100");
    });
  });

  // -------------------------------------------------------------------------
  // The three business cases, all one operation.
  // -------------------------------------------------------------------------

  it("a customer paying our vendor drops both obligations", async () => {
    // A owes us 10,000. We owe B 10,000. A pays B directly.
    const a = await party("A");
    const b = await party("B");
    await givePosition(a.id, "USD", "RECEIVABLE", "10000");
    await givePosition(b.id, "USD", "PAYABLE", "10000");

    await createPartySettlement({
      fromPartyId: a.id,
      fromCurrency: "USD",
      fromDirection: "RECEIVABLE",
      fromAmount: "10000",
      toPartyId: b.id,
      toCurrency: "USD",
      toDirection: "PAYABLE",
    });

    expect((await balance(a.id, "USD", "RECEIVABLE")).toString()).toBe("0");
    expect((await balance(b.id, "USD", "PAYABLE")).toString()).toBe("0");
  });

  it("moving a debt to another party leaves our net position unchanged", async () => {
    // A owes us 5,000; A says collect from C instead.
    const a = await party("A");
    const c = await party("C");
    await givePosition(a.id, "USD", "RECEIVABLE", "5000");

    await createPartySettlement({
      fromPartyId: a.id,
      fromCurrency: "USD",
      fromDirection: "RECEIVABLE",
      fromAmount: "5000",
      toPartyId: c.id,
      toCurrency: "USD",
      toDirection: "RECEIVABLE",
    });

    expect((await balance(a.id, "USD", "RECEIVABLE")).toString()).toBe("0");
    expect((await balance(c.id, "USD", "RECEIVABLE")).toString()).toBe("5000");
  });

  it("nets a party's receivable against its own payable (مقاصة) with no extra machinery", async () => {
    // The same operation with both legs on one party — this is the case that
    // was supposed to fall out for free, so it is tested as such.
    const a = await party("A");
    await givePosition(a.id, "USD", "RECEIVABLE", "10000");
    await givePosition(a.id, "USD", "PAYABLE", "4000");

    await createPartySettlement({
      fromPartyId: a.id,
      fromCurrency: "USD",
      fromDirection: "RECEIVABLE",
      fromAmount: "4000",
      toPartyId: a.id,
      toCurrency: "USD",
      toDirection: "PAYABLE",
    });

    expect((await balance(a.id, "USD", "RECEIVABLE")).toString()).toBe("6000");
    expect((await balance(a.id, "USD", "PAYABLE")).toString()).toBe("0");
  });

  // -------------------------------------------------------------------------
  // Refusals.
  // -------------------------------------------------------------------------

  it("refuses to settle more than the party owes", async () => {
    const a = await party("A");
    const b = await party("B");
    await givePosition(a.id, "USD", "RECEIVABLE", "1000");
    await givePosition(b.id, "USD", "PAYABLE", "5000");

    await expect(
      createPartySettlement({
        fromPartyId: a.id,
        fromCurrency: "USD",
        fromDirection: "RECEIVABLE",
        fromAmount: "2000",
        toPartyId: b.id,
        toCurrency: "USD",
        toDirection: "PAYABLE",
      }),
    ).rejects.toThrow(BankError);

    // And nothing was written — the costing leg aborts before the gaining one,
    // and the whole thing is one transaction.
    expect((await balance(a.id, "USD", "RECEIVABLE")).toString()).toBe("1000");
    expect((await balance(b.id, "USD", "PAYABLE")).toString()).toBe("5000");
    expect(await prisma.partySettlement.count()).toBe(0);
  });

  it("refuses the no-op: same party, same currency, same direction", async () => {
    const a = await party("A");
    await givePosition(a.id, "USD", "RECEIVABLE", "1000");

    await expect(
      createPartySettlement({
        fromPartyId: a.id,
        fromCurrency: "USD",
        fromDirection: "RECEIVABLE",
        fromAmount: "500",
        toPartyId: a.id,
        toCurrency: "USD",
        toDirection: "RECEIVABLE",
      }),
    ).rejects.toThrow(BankError);
  });

  it("requires an agreed rate when the two legs are in different currencies", async () => {
    const a = await party("A");
    const b = await party("B");
    await givePosition(a.id, "USD", "RECEIVABLE", "1000");

    await expect(
      createPartySettlement({
        fromPartyId: a.id,
        fromCurrency: "USD",
        fromDirection: "RECEIVABLE",
        fromAmount: "1000",
        toPartyId: b.id,
        toCurrency: "AED",
        toDirection: "PAYABLE",
      }),
    ).rejects.toThrow(BankError);
  });

  // -------------------------------------------------------------------------
  // Cross-currency.
  // -------------------------------------------------------------------------

  it("converts at the agreed rate and records the base-value gap", async () => {
    // A owes us $1,000. B is owed AED. Agreed 1 USD = 3.6 AED.
    // Book rates from the harness: USD → 5 base, AED → 1.36 base.
    //   from leg: 1,000 USD  ×5    = 5,000 base given up
    //   to   leg: 3,600 AED  ×1.36 = 4,896 base gained
    //   difference = 4,896 − 5,000 = −104
    const a = await party("A");
    const b = await party("B");
    await givePosition(a.id, "USD", "RECEIVABLE", "1000");
    await givePosition(b.id, "AED", "PAYABLE", "5000");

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

    expect(settlement.toAmount.toString()).toBe("3600");
    expect(settlement.fxDifferenceMain!.toFixed(2)).toBe("-20.80");
    expect((await balance(a.id, "USD", "RECEIVABLE")).toString()).toBe("0");
    expect((await balance(b.id, "AED", "PAYABLE")).toString()).toBe("1400");
  });

  it("leaves no base-value gap when both legs share a currency", async () => {
    const a = await party("A");
    const b = await party("B");
    await givePosition(a.id, "USD", "RECEIVABLE", "1000");
    await givePosition(b.id, "USD", "PAYABLE", "1000");

    const settlement = await createPartySettlement({
      fromPartyId: a.id,
      fromCurrency: "USD",
      fromDirection: "RECEIVABLE",
      fromAmount: "1000",
      toPartyId: b.id,
      toCurrency: "USD",
      toDirection: "PAYABLE",
    });
    expect(settlement.fxDifferenceMain!.toString()).toBe("0");
    expect(settlement.rate.toString()).toBe("1");
  });

  // -------------------------------------------------------------------------
  // What it leaves behind.
  // -------------------------------------------------------------------------

  it("writes two credit entries, both with no cash leg, both pointing at the settlement", async () => {
    const a = await party("A");
    const b = await party("B");
    await givePosition(a.id, "USD", "RECEIVABLE", "1000");
    await givePosition(b.id, "USD", "PAYABLE", "1000");

    const settlement = await createPartySettlement({
      fromPartyId: a.id,
      fromCurrency: "USD",
      fromDirection: "RECEIVABLE",
      fromAmount: "600",
      toPartyId: b.id,
      toCurrency: "USD",
      toDirection: "PAYABLE",
    });

    const entries = await prisma.creditEntry.findMany({
      where: { sourceType: "SETTLEMENT", sourceId: settlement.id },
      orderBy: { createdAt: "asc" },
    });
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      // A حوالة moves no money of ours: no bank account is touched.
      expect(entry.cashTxnId).toBeNull();
      expect(entry.type).toBe("PARTY_SETTLEMENT");
    }
    // The costing leg is posted first, so an over-settlement aborts early.
    expect(entries[0].counterpartyId).toBe(a.id);
    expect(entries[0].amountDelta.toString()).toBe("-600");
    expect(entries[1].counterpartyId).toBe(b.id);
    expect(entries[1].amountDelta.toString()).toBe("-600");
  });

  it("takes its number from the document sequence", async () => {
    const a = await party("A");
    const b = await party("B");
    await givePosition(a.id, "USD", "RECEIVABLE", "1000");
    await givePosition(b.id, "USD", "PAYABLE", "1000");

    const one = await createPartySettlement({
      fromPartyId: a.id,
      fromCurrency: "USD",
      fromDirection: "RECEIVABLE",
      fromAmount: "100",
      toPartyId: b.id,
      toCurrency: "USD",
      toDirection: "PAYABLE",
    });
    const two = await createPartySettlement({
      fromPartyId: a.id,
      fromCurrency: "USD",
      fromDirection: "RECEIVABLE",
      fromAmount: "100",
      toPartyId: b.id,
      toCurrency: "USD",
      toDirection: "PAYABLE",
    });
    expect(one.ref).toBe("S0001");
    expect(two.ref).toBe("S0002");
  });
});
