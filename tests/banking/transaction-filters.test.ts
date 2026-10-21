import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import {
  createAccount,
  listAccountCounterparties,
  listTransactions,
  postTransaction,
} from "@/modules/banking/service";
import type { AccountTxnType } from "@/lib/generated/prisma/client";

// The bank account page's movement list: date, type and third-party filters,
// and money in / money out totals over the WHOLE filtered list (not one page).

async function post(
  accountId: string,
  type: AccountTxnType,
  amount: number,
  day: string,
  counterpartyId?: string,
) {
  await prisma.$transaction((tx) =>
    postTransaction(tx, {
      accountId,
      type,
      amountDelta: dec(amount),
      valueDate: new Date(`${day}T10:00:00.000Z`),
      counterpartyId,
      allowNegative: true,
    }),
  );
}

const base = { page: 1, pageSize: 2, q: "", sort: null };

describe("account transactions — filters and totals", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  async function seed() {
    const account = await createAccount({ name: "Bank", type: "CURRENT", currency: "LYD", isDefault: false });
    const ali = await makeThirdParty({ name: "Ali" });
    const omar = await makeThirdParty({ name: "Omar" });
    await post(account.id, "INVOICE_PAYMENT_IN", 500, "2026-05-02", ali.id);
    await post(account.id, "INVOICE_PAYMENT_IN", 300, "2026-05-10", omar.id);
    await post(account.id, "EXPENSE", -120, "2026-05-15");
    await post(account.id, "INVOICE_PAYMENT_OUT", -200, "2026-06-01", omar.id);
    return { account, ali, omar };
  }

  it("filters by type", async () => {
    const { account } = await seed();
    const { total } = await listTransactions({ ...base, accountId: account.id, types: ["EXPENSE"] });
    expect(total).toBe(1);
  });

  it("filters by third party", async () => {
    const { account, omar } = await seed();
    const { total } = await listTransactions({ ...base, accountId: account.id, counterpartyIds: [omar.id] });
    expect(total).toBe(2);
  });

  it("filters by date, inclusive of the whole last day", async () => {
    const { account } = await seed();
    const { total } = await listTransactions({
      ...base,
      accountId: account.id,
      dateFrom: new Date("2026-05-01T00:00:00.000Z"),
      dateTo: new Date("2026-05-31T23:59:59.999Z"),
    });
    expect(total).toBe(3);
  });

  it("totals money in and out over every filtered row, not just the page", async () => {
    const { account } = await seed();
    const { rows, totals } = await listTransactions({ ...base, accountId: account.id });
    expect(rows).toHaveLength(2); // one page
    expect(totals.in.toString()).toBe("800");
    expect(totals.out.toString()).toBe("320");
  });

  it("lists only the third parties that appear on this account", async () => {
    const { account, ali, omar } = await seed();
    await makeThirdParty({ name: "Nobody" });
    const parties = await listAccountCounterparties(account.id);
    expect(parties.map((p) => p.id).sort()).toEqual([ali.id, omar.id].sort());
  });
});
