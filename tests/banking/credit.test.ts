import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import type { CurrencyCode } from "@/lib/currencies";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import {
  BankError,
  createAccount,
  createLoan,
  postCreditEntry,
  repayLoan,
} from "@/modules/banking/service";

// ---------------------------------------------------------------------------
// The الآجل (credit) ledger invariants (architecture §13). This is the second
// ledger: obligations keyed by counterparty, with `CreditBalance` unique on
// (counterparty, currency, direction) and `CreditEntry` immutable beneath it.
//
// Loans are the operation that writes BOTH ledgers, so they're tested here as
// the integration point: a loan's own `outstanding` and the party-level
// `CreditBalance` must move together and independently of other loans.
// ---------------------------------------------------------------------------

const account = (over = {}) => ({
  name: "حساب",
  type: "CASH" as const,
  currency: "LYD" as const,
  isDefault: false,
  ...over,
});

async function creditBalance(
  counterpartyId: string,
  currency: CurrencyCode,
  direction: "RECEIVABLE" | "PAYABLE",
) {
  const row = await prisma.creditBalance.findUnique({
    where: { counterpartyId_currency_direction: { counterpartyId, currency, direction } },
    select: { balance: true },
  });
  return row?.balance ?? null;
}

async function entrySum(counterpartyId: string, currency: string, direction: string) {
  const rows = await prisma.creditEntry.findMany({
    where: { counterpartyId, currency: currency as never, direction: direction as never },
    select: { amountDelta: true },
  });
  return rows.reduce((total, row) => total.plus(row.amountDelta), new Prisma.Decimal(0));
}

describe("الآجل credit ledger", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  describe("postCreditEntry", () => {
    it("creates the balance on the first entry and keeps it equal to the entry sum", async () => {
      const party = await makeThirdParty();

      for (const delta of [dec(1000), dec(-250), dec("-99.5")]) {
        await prisma.$transaction((tx) =>
          postCreditEntry(tx, {
            counterpartyId: party.id,
            currency: "LYD",
            direction: "RECEIVABLE",
            type: delta.isNegative() ? "SETTLEMENT" : "ACCRUED",
            amountDelta: delta,
          }),
        );
      }

      const balance = await creditBalance(party.id, "LYD", "RECEIVABLE");
      expect(balance?.equals(dec("650.5"))).toBe(true);
      expect(balance?.equals(await entrySum(party.id, "LYD", "RECEIVABLE"))).toBe(true);
    });

    it("blocks a settlement larger than the obligation (OVER_SETTLEMENT)", async () => {
      const party = await makeThirdParty();
      await prisma.$transaction((tx) =>
        postCreditEntry(tx, {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          type: "ACCRUED",
          amountDelta: dec(100),
        }),
      );

      await expect(
        prisma.$transaction((tx) =>
          postCreditEntry(tx, {
            counterpartyId: party.id,
            currency: "LYD",
            direction: "RECEIVABLE",
            type: "SETTLEMENT",
            amountDelta: dec("-100.01"),
          }),
        ),
      ).rejects.toThrow(BankError);

      expect((await creditBalance(party.id, "LYD", "RECEIVABLE"))?.equals(dec(100))).toBe(true);
      expect(await prisma.creditEntry.count()).toBe(1);
    });

    it("CROSS opens the overflow on the other side instead of going negative", async () => {
      // A customer who returns goods on a fully-paid invoice is owed money. That
      // is a real liability, and it is recorded as one: a PAYABLE of 50, not a
      // RECEIVABLE of −50 sitting in a bucket that says they owe us.
      const party = await makeThirdParty();
      await prisma.$transaction((tx) =>
        postCreditEntry(tx, {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          type: "ADJUSTMENT",
          amountDelta: dec(-50),
          overflow: "CROSS",
        }),
      );
      // No RECEIVABLE row at all: the bucket was already at zero, so the
      // to-zero leg would have been a no-op and is skipped rather than written
      // as a zero-amount entry nobody can read a meaning into.
      expect(await creditBalance(party.id, "LYD", "RECEIVABLE")).toBeNull();
      expect((await creditBalance(party.id, "LYD", "PAYABLE"))?.equals(dec(50))).toBe(true);
      expect(await prisma.creditEntry.count()).toBe(1);
    });

    it("CROSS lands the original bucket on zero before crossing the rest", async () => {
      // The half that matters for a statement: the receivable is not simply
      // abandoned at 300, it is closed with its own row so the block reconciles.
      const party = await makeThirdParty();
      const post = (amountDelta: Prisma.Decimal, overflow?: "CROSS") =>
        prisma.$transaction((tx) =>
          postCreditEntry(tx, {
            counterpartyId: party.id,
            currency: "LYD",
            direction: "RECEIVABLE",
            type: "SETTLEMENT",
            amountDelta,
            overflow,
          }),
        );

      await post(dec(300));
      await post(dec(-800), "CROSS");

      expect((await creditBalance(party.id, "LYD", "RECEIVABLE"))?.equals(dec(0))).toBe(true);
      expect((await creditBalance(party.id, "LYD", "PAYABLE"))?.equals(dec(500))).toBe(true);

      const rows = await prisma.creditEntry.findMany({
        where: { counterpartyId: party.id },
        orderBy: { createdAt: "asc" },
        select: { direction: true, amountDelta: true, balanceAfter: true },
      });
      expect(rows).toHaveLength(3);
      expect(rows[1].direction).toBe("RECEIVABLE");
      expect(rows[1].amountDelta.equals(dec(-300))).toBe(true);
      expect(rows[1].balanceAfter.equals(dec(0))).toBe(true);
      expect(rows[2].direction).toBe("PAYABLE");
      expect(rows[2].amountDelta.equals(dec(500))).toBe(true);
    });

    it("REJECT is the default, so an ordinary settlement cannot overshoot", async () => {
      const party = await makeThirdParty();
      await expect(
        prisma.$transaction((tx) =>
          postCreditEntry(tx, {
            counterpartyId: party.id,
            currency: "LYD",
            direction: "RECEIVABLE",
            type: "SETTLEMENT",
            amountDelta: dec(-50),
          }),
        ),
      ).rejects.toThrow("OVER_SETTLEMENT");
      expect(await prisma.creditEntry.count()).toBe(0);
    });

    it("keeps currency and direction as separate books for the same party", async () => {
      // Money never crosses currency, and a receivable is not a payable. The
      // uniqueness key is (counterparty, currency, direction) for this reason.
      const party = await makeThirdParty();
      const combos = [
        { currency: "LYD" as const, direction: "RECEIVABLE" as const, amount: dec(100) },
        { currency: "LYD" as const, direction: "PAYABLE" as const, amount: dec(70) },
        { currency: "USD" as const, direction: "RECEIVABLE" as const, amount: dec(40) },
      ];

      for (const combo of combos) {
        await prisma.$transaction((tx) =>
          postCreditEntry(tx, {
            counterpartyId: party.id,
            currency: combo.currency,
            direction: combo.direction,
            type: "ACCRUED",
            amountDelta: combo.amount,
          }),
        );
      }

      expect(await prisma.creditBalance.count({ where: { counterpartyId: party.id } })).toBe(3);
      for (const combo of combos) {
        expect(
          (await creditBalance(party.id, combo.currency, combo.direction))?.equals(combo.amount),
        ).toBe(true);
      }
    });
  });

  describe("loans (both ledgers at once)", () => {
    it("a lent loan moves cash out and books a receivable", async () => {
      const [party, acc] = await Promise.all([makeThirdParty(), createAccount(account({ openingBalance: "1000" }))]);

      const loan = await createLoan({
        counterpartyId: party.id,
        direction: "RECEIVABLE",
        currency: "LYD",
        principal: "400",
        accountId: acc.id,
      });

      expect(loan.outstanding.equals(dec(400))).toBe(true);
      const cash = await prisma.bankAccount.findUniqueOrThrow({ where: { id: acc.id } });
      expect(cash.balance.equals(dec(600))).toBe(true);
      expect((await creditBalance(party.id, "LYD", "RECEIVABLE"))?.equals(dec(400))).toBe(true);

      // The آجل entry links back to the cash row it accompanied.
      const entry = await prisma.creditEntry.findFirstOrThrow({ where: { sourceId: loan.id } });
      const txn = await prisma.accountTransaction.findFirstOrThrow({ where: { sourceId: loan.id } });
      expect(entry.cashTxnId).toBe(txn.id);
      expect(txn.type).toBe("LOAN_OUT");
    });

    it("a pure-credit loan writes no cash row", async () => {
      const party = await makeThirdParty();
      const loan = await createLoan({
        counterpartyId: party.id,
        direction: "PAYABLE",
        currency: "LYD",
        principal: "250",
      });

      expect(await prisma.accountTransaction.count()).toBe(0);
      expect((await creditBalance(party.id, "LYD", "PAYABLE"))?.equals(dec(250))).toBe(true);
      expect(loan.outstanding.equals(dec(250))).toBe(true);
    });

    it("refuses a cash leg whose account currency differs from the loan", async () => {
      const [party, acc] = await Promise.all([
        makeThirdParty(),
        createAccount(account({ currency: "USD", openingBalance: "1000" })),
      ]);

      await expect(
        createLoan({
          counterpartyId: party.id,
          direction: "RECEIVABLE",
          currency: "LYD",
          principal: "100",
          accountId: acc.id,
        }),
      ).rejects.toThrow(BankError);
      expect(await prisma.loan.count()).toBe(0);
    });

    it("repayment shrinks both the loan and the party balance, and settles at zero", async () => {
      const [party, acc] = await Promise.all([makeThirdParty(), createAccount(account({ openingBalance: "1000" }))]);
      const loan = await createLoan({
        counterpartyId: party.id,
        direction: "RECEIVABLE",
        currency: "LYD",
        principal: "300",
        accountId: acc.id,
      });

      await repayLoan(loan.id, { amount: "100", accountId: acc.id });
      let after = await prisma.loan.findUniqueOrThrow({ where: { id: loan.id } });
      expect(after.outstanding.equals(dec(200))).toBe(true);
      expect(after.status).toBe("OPEN");
      expect((await creditBalance(party.id, "LYD", "RECEIVABLE"))?.equals(dec(200))).toBe(true);

      await repayLoan(loan.id, { amount: "200", accountId: acc.id });
      after = await prisma.loan.findUniqueOrThrow({ where: { id: loan.id } });
      expect(after.outstanding.equals(dec(0))).toBe(true);
      expect(after.status).toBe("SETTLED");
      expect((await creditBalance(party.id, "LYD", "RECEIVABLE"))?.equals(dec(0))).toBe(true);

      // Cash came back: 1000 - 300 + 100 + 200
      const cash = await prisma.bankAccount.findUniqueOrThrow({ where: { id: acc.id } });
      expect(cash.balance.equals(dec(1000))).toBe(true);
    });

    it("refuses to repay more than THIS loan's remaining balance", async () => {
      // The per-loan guard: a party with several loans must settle each one
      // independently, so the party-level balance is not the limit.
      const [party, acc] = await Promise.all([makeThirdParty(), createAccount(account({ openingBalance: "5000" }))]);
      const small = await createLoan({
        counterpartyId: party.id,
        direction: "RECEIVABLE",
        currency: "LYD",
        principal: "100",
        accountId: acc.id,
      });
      await createLoan({
        counterpartyId: party.id,
        direction: "RECEIVABLE",
        currency: "LYD",
        principal: "900",
        accountId: acc.id,
      });

      // Party owes 1000 in total, but this loan is only 100.
      expect((await creditBalance(party.id, "LYD", "RECEIVABLE"))?.equals(dec(1000))).toBe(true);
      await expect(repayLoan(small.id, { amount: "150", accountId: acc.id })).rejects.toThrow(BankError);

      expect(
        (await prisma.loan.findUniqueOrThrow({ where: { id: small.id } })).outstanding.equals(dec(100)),
      ).toBe(true);
      expect((await creditBalance(party.id, "LYD", "RECEIVABLE"))?.equals(dec(1000))).toBe(true);
    });

    it("refuses to repay a settled loan", async () => {
      const party = await makeThirdParty();
      const loan = await createLoan({
        counterpartyId: party.id,
        direction: "RECEIVABLE",
        currency: "LYD",
        principal: "50",
      });
      await repayLoan(loan.id, { amount: "50" });

      await expect(repayLoan(loan.id, { amount: "10" })).rejects.toThrow(BankError);
    });

    it("keeps the credit balance equal to the sum of its entries after loan activity", async () => {
      const [party, acc] = await Promise.all([makeThirdParty(), createAccount(account({ openingBalance: "5000" }))]);
      const loan = await createLoan({
        counterpartyId: party.id,
        direction: "RECEIVABLE",
        currency: "LYD",
        principal: "800",
        accountId: acc.id,
      });
      await repayLoan(loan.id, { amount: "300", accountId: acc.id });
      await repayLoan(loan.id, { amount: "200", accountId: acc.id });

      const balance = await creditBalance(party.id, "LYD", "RECEIVABLE");
      expect(balance?.equals(dec(300))).toBe(true);
      expect(balance?.equals(await entrySum(party.id, "LYD", "RECEIVABLE"))).toBe(true);

      // And every entry's balanceAfter must form a consistent running total.
      const entries = await prisma.creditEntry.findMany({
        where: { counterpartyId: party.id, currency: "LYD", direction: "RECEIVABLE" },
        orderBy: { createdAt: "asc" },
      });
      let running = new Prisma.Decimal(0);
      for (const entry of entries) {
        running = running.plus(entry.amountDelta);
        expect(entry.balanceAfter.equals(running)).toBe(true);
      }
    });
  });
});
