import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import {
  archiveAccount,
  createAccount,
  createTransfer,
  getCashFlowThisMonth,
  postTransaction,
  restoreAccount,
  reverseTransfer,
  sumCashByCurrency,
  updateAccount,
} from "@/modules/banking/service";

// ---------------------------------------------------------------------------
// Money must not change size or drop out of a total because somebody edited the
// account it sits in. Both were possible until the 2026-12-29 audit: 350 LYD
// became $350, and archiving a full account took its cash off the dashboard.
// ---------------------------------------------------------------------------

const account = (over: Partial<Parameters<typeof createAccount>[0]> = {}) => ({
  name: "حساب",
  type: "CASH" as const,
  currency: "LYD" as const,
  isDefault: false,
  ...over,
});

const post = (accountId: string, amountDelta: string) =>
  prisma.$transaction(async (tx) => {
    const { Prisma } = await import("@/lib/generated/prisma/client");
    return postTransaction(tx, {
      accountId,
      type: Number(amountDelta) > 0 ? "MANUAL_IN" : "MANUAL_OUT",
      amountDelta: new Prisma.Decimal(amountDelta),
      sourceType: "MANUAL",
      userId: null,
    });
  });

const row = (id: string) => prisma.bankAccount.findUniqueOrThrow({ where: { id } });

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
});

describe("an account's currency", () => {
  it("cannot change while the account holds money", async () => {
    const a = await createAccount(account({ openingBalance: "350" }));
    await expect(updateAccount(a.id, account({ currency: "USD" }))).rejects.toMatchObject({ code: "CURRENCY_LOCKED" });
    expect((await row(a.id)).currency).toBe("LYD");
  });

  it("cannot change once anything has moved, even at a zero balance", async () => {
    const a = await createAccount(account({ openingBalance: "350" }));
    await post(a.id, "-350");
    await expect(updateAccount(a.id, account({ currency: "USD" }))).rejects.toMatchObject({ code: "CURRENCY_LOCKED" });
  });

  it("a refused change saves nothing else, the default flag included", async () => {
    const first = await createAccount(account({ isDefault: true }));
    const a = await createAccount(account({ openingBalance: "350" }));
    await expect(updateAccount(a.id, account({ name: "آخر", currency: "USD", isDefault: true }))).rejects.toMatchObject({
      code: "CURRENCY_LOCKED",
    });
    expect((await row(first.id)).isDefault).toBe(true);
    expect((await row(a.id)).name).toBe("حساب");
  });

  it("can still change on an account nothing has moved in", async () => {
    const a = await createAccount(account());
    expect((await updateAccount(a.id, account({ currency: "USD" }))).currency).toBe("USD");
  });

  it("does not stand in the way of other edits", async () => {
    const a = await createAccount(account({ openingBalance: "350" }));
    expect((await updateAccount(a.id, account({ name: "جديد" }))).name).toBe("جديد");
  });
});

describe("archiving an account", () => {
  it("is refused while it holds money, and the cash total keeps it", async () => {
    const a = await createAccount(account({ openingBalance: "350" }));
    await expect(archiveAccount(a.id)).rejects.toMatchObject({ code: "ACCOUNT_HAS_MONEY" });
    expect((await row(a.id)).status).toBe("ACTIVE");
    expect((await sumCashByCurrency()).map((c) => c.total.toString())).toEqual(["350"]);
  });

  it("works once the account is empty", async () => {
    const a = await createAccount(account({ openingBalance: "350" }));
    await post(a.id, "-350");
    expect((await archiveAccount(a.id)).status).toBe("ARCHIVED");
  });

  it("keeps what moved this month in the month's cash in and out", async () => {
    const a = await createAccount(account());
    await post(a.id, "350");
    await post(a.id, "-350");
    const before = await getCashFlowThisMonth();
    expect(before).toMatchObject({ inflow: "70", outflow: "70" }); // 350 × 0.2
    await archiveAccount(a.id);
    expect(await getCashFlowThisMonth()).toMatchObject({ inflow: before.inflow, outflow: before.outflow });
  });

  it("no money can enter it afterwards, until it is restored", async () => {
    const a = await createAccount(account());
    await archiveAccount(a.id);
    await expect(post(a.id, "350")).rejects.toMatchObject({ code: "ACCOUNT_ARCHIVED" });
    await restoreAccount(a.id);
    await post(a.id, "350");
    expect((await row(a.id)).balance.toString()).toBe("350");
  });

  it("undoing a transfer cannot put money back into it", async () => {
    const from = await createAccount(account({ openingBalance: "350" }));
    const to = await createAccount(account());
    const transfer = await createTransfer({ fromAccountId: from.id, toAccountId: to.id, fromAmount: "350" });
    await archiveAccount(from.id);
    await expect(reverseTransfer(transfer.id)).rejects.toMatchObject({ code: "ACCOUNT_ARCHIVED" });
    expect((await row(to.id)).balance.toString()).toBe("350");
  });
});
