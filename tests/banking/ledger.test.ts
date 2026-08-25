import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import {
  BankError,
  createAccount,
  createTransfer,
  postTransaction,
} from "@/modules/banking/service";
import { withRunningBalance } from "@/modules/banking/running-balance";
import { ForbiddenError } from "@/lib/rbac/enforce";

// ---------------------------------------------------------------------------
// The cash ledger invariants (architecture §13). `postTransaction` is the only
// place a cash balance moves; the account row holds a denormalized balance that
// must always equal the sum of its immutable transactions.
// ---------------------------------------------------------------------------

const account = (over: Partial<Parameters<typeof createAccount>[0]> = {}) => ({
  name: "حساب",
  type: "CASH" as const,
  currency: "LYD" as const,
  isDefault: false,
  ...over,
});

async function balanceOf(id: string) {
  const row = await prisma.bankAccount.findUniqueOrThrow({
    where: { id },
    select: { balance: true },
  });
  return row.balance;
}

/** Sum of the immutable ledger — what the denormalized balance must equal. */
async function ledgerSum(accountId: string) {
  const rows = await prisma.accountTransaction.findMany({
    where: { accountId },
    select: { amountDelta: true },
  });
  return rows.reduce((total, row) => total.plus(row.amountDelta), new Prisma.Decimal(0));
}

describe("cash ledger", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  describe("account creation", () => {
    it("writes exactly one OPENING row for a non-zero opening balance", async () => {
      const created = await createAccount(account({ openingBalance: "500" }));

      const rows = await prisma.accountTransaction.findMany({ where: { accountId: created.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0].type).toBe("OPENING");
      expect(rows[0].balanceAfter.equals(dec(500))).toBe(true);
      expect((await balanceOf(created.id)).equals(dec(500))).toBe(true);
    });

    it("writes no ledger row when the opening balance is zero", async () => {
      const created = await createAccount(account());
      expect(await prisma.accountTransaction.count({ where: { accountId: created.id } })).toBe(0);
      expect((await balanceOf(created.id)).equals(dec(0))).toBe(true);
    });

    it("keeps at most one default account", async () => {
      const first = await createAccount(account({ isDefault: true }));
      const second = await createAccount(account({ isDefault: true }));

      const defaults = await prisma.bankAccount.findMany({ where: { isDefault: true } });
      expect(defaults.map((row) => row.id)).toEqual([second.id]);
      expect((await prisma.bankAccount.findUniqueOrThrow({ where: { id: first.id } })).isDefault).toBe(false);
    });
  });

  describe("postTransaction", () => {
    it("keeps balanceAfter, the account balance and the ledger sum in agreement", async () => {
      const created = await createAccount(account({ openingBalance: "100" }));

      for (const delta of [dec(50), dec("-30.25"), dec("10.25")]) {
        const txn = await prisma.$transaction((tx) =>
          postTransaction(tx, { accountId: created.id, type: "ADJUSTMENT", amountDelta: delta }),
        );
        expect(txn.balanceAfter.equals(await balanceOf(created.id))).toBe(true);
      }

      const balance = await balanceOf(created.id);
      expect(balance.equals(dec(130))).toBe(true);
      expect(balance.equals(await ledgerSum(created.id))).toBe(true);
    });

    it("blocks a withdrawal that would overdraw the account", async () => {
      const created = await createAccount(account({ openingBalance: "100" }));

      await expect(
        prisma.$transaction((tx) =>
          postTransaction(tx, { accountId: created.id, type: "ADJUSTMENT", amountDelta: dec("-100.01") }),
        ),
      ).rejects.toThrow(BankError);

      // Untouched: the guard must not leave a partial write behind.
      expect((await balanceOf(created.id)).equals(dec(100))).toBe(true);
      expect(await prisma.accountTransaction.count({ where: { accountId: created.id } })).toBe(1);
    });

    it("allows spending down to exactly zero", async () => {
      const created = await createAccount(account({ openingBalance: "100" }));
      await prisma.$transaction((tx) =>
        postTransaction(tx, { accountId: created.id, type: "ADJUSTMENT", amountDelta: dec(-100) }),
      );
      expect((await balanceOf(created.id)).equals(dec(0))).toBe(true);
    });

    it("honours minAllowed as the floor instead of zero", async () => {
      // الحد الادنى المسموح: an account may be required to retain a minimum.
      const created = await createAccount(account({ openingBalance: "100", minAllowed: "40" }));

      await expect(
        prisma.$transaction((tx) =>
          postTransaction(tx, { accountId: created.id, type: "ADJUSTMENT", amountDelta: dec(-61) }),
        ),
      ).rejects.toThrow(BankError);

      await prisma.$transaction((tx) =>
        postTransaction(tx, { accountId: created.id, type: "ADJUSTMENT", amountDelta: dec(-60) }),
      );
      expect((await balanceOf(created.id)).equals(dec(40))).toBe(true);
    });

    it("allowNegative bypasses the floor (the OPENING escape hatch)", async () => {
      const created = await createAccount(account());
      await prisma.$transaction((tx) =>
        postTransaction(tx, {
          accountId: created.id,
          type: "OPENING",
          amountDelta: dec(-25),
          allowNegative: true,
        }),
      );
      expect((await balanceOf(created.id)).equals(dec(-25))).toBe(true);
    });

    it("rejects a movement against a non-existent account", async () => {
      await expect(
        prisma.$transaction((tx) =>
          postTransaction(tx, { accountId: "does-not-exist", type: "ADJUSTMENT", amountDelta: dec(1) }),
        ),
      ).rejects.toThrow(BankError);
    });
  });

  describe("createTransfer", () => {
    it("moves cash between same-currency accounts at rate 1", async () => {
      const from = await createAccount(account({ openingBalance: "500" }));
      const to = await createAccount(account());

      const transfer = await createTransfer({
        fromAccountId: from.id,
        toAccountId: to.id,
        fromAmount: "200",
      });

      expect(transfer.rate.equals(dec(1))).toBe(true);
      expect(transfer.toAmount.equals(transfer.fromAmount)).toBe(true);
      expect((await balanceOf(from.id)).equals(dec(300))).toBe(true);
      expect((await balanceOf(to.id)).equals(dec(200))).toBe(true);

      const legs = await prisma.accountTransaction.findMany({ where: { transferId: transfer.id } });
      expect(legs.map((leg) => leg.type).sort()).toEqual(["TRANSFER_IN", "TRANSFER_OUT"]);
    });

    it("applies the manual rate on a cross-currency transfer", async () => {
      const from = await createAccount(account({ currency: "USD", openingBalance: "1000" }));
      const to = await createAccount(account({ currency: "LYD" }));

      const transfer = await createTransfer({
        fromAccountId: from.id,
        toAccountId: to.id,
        fromAmount: "100",
        rate: "4.85",
      });

      expect(transfer.toAmount.equals(dec("485"))).toBe(true);
      expect((await balanceOf(from.id)).equals(dec(900))).toBe(true);
      expect((await balanceOf(to.id)).equals(dec(485))).toBe(true);
    });

    it("requires a rate when the currencies differ", async () => {
      const from = await createAccount(account({ currency: "USD", openingBalance: "1000" }));
      const to = await createAccount(account({ currency: "LYD" }));

      await expect(
        createTransfer({ fromAccountId: from.id, toAccountId: to.id, fromAmount: "100" }),
      ).rejects.toThrow(BankError);
      expect(await prisma.accountTransfer.count()).toBe(0);
    });

    it("is atomic: an unfundable transfer leaves both accounts and the header untouched", async () => {
      const from = await createAccount(account({ openingBalance: "50" }));
      const to = await createAccount(account({ openingBalance: "10" }));

      await expect(
        createTransfer({ fromAccountId: from.id, toAccountId: to.id, fromAmount: "100" }),
      ).rejects.toThrow(BankError);

      expect((await balanceOf(from.id)).equals(dec(50))).toBe(true);
      expect((await balanceOf(to.id)).equals(dec(10))).toBe(true);
      expect(await prisma.accountTransfer.count()).toBe(0);
      // Only the two OPENING rows survive — no orphaned TRANSFER_IN.
      expect(await prisma.accountTransaction.count()).toBe(2);
    });

    it("refuses a transfer to the same account", async () => {
      const acc = await createAccount(account({ openingBalance: "100" }));
      await expect(
        createTransfer({ fromAccountId: acc.id, toAccountId: acc.id, fromAmount: "10" }),
      ).rejects.toThrow(BankError);
    });

    it("requires banking:transfer", async () => {
      const from = await createAccount(account({ openingBalance: "500" }));
      const to = await createAccount(account());

      await asUser(["banking:read", "banking:create"]);
      await expect(
        createTransfer({ fromAccountId: from.id, toAccountId: to.id, fromAmount: "10" }),
      ).rejects.toThrow(ForbiddenError);
    });
  });

  describe("running balance", () => {
    // Spec §3.3: the running balance needs no separate starting offset because
    // the opening balance is itself a ledger row.
    it("sums amountDelta to exactly the denormalized account balance", async () => {
      const created = await createAccount(account({ openingBalance: "1000" }));
      for (const delta of [dec(-500), dec(-300), dec(200)]) {
        await prisma.$transaction((tx) =>
          postTransaction(tx, { accountId: created.id, type: "ADJUSTMENT", amountDelta: delta }),
        );
      }
      expect((await ledgerSum(created.id)).equals(await balanceOf(created.id))).toBe(true);
    });

    it("matches the stored balanceAfter when nothing is backdated", async () => {
      const created = await createAccount(account({ openingBalance: "1000" }));
      for (const delta of [dec(-500), dec(-300), dec(200)]) {
        await prisma.$transaction((tx) =>
          postTransaction(tx, { accountId: created.id, type: "ADJUSTMENT", amountDelta: delta }),
        );
      }
      const rows = await prisma.accountTransaction.findMany({
        where: { accountId: created.id },
        orderBy: [{ valueDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        select: { id: true, accountId: true, balanceAfter: true },
      });
      const withBalance = await withRunningBalance(rows);
      for (const row of withBalance) {
        expect(row.runningBalance.equals(row.balanceAfter)).toBe(true);
      }
    });
  });
});
