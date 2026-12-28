import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { setJournalMode } from "../helpers/ledger";
import { createAccount, BankError } from "@/modules/banking/service";
import { postManualTransaction, reverseManualTransaction } from "@/modules/banking/manual";
import { replayJournal } from "@/lib/ledger/replay";
import { JOURNAL_CHECKS } from "@/lib/reconcile/journal";
import { runChecks } from "@/lib/reconcile/run";

let accountId: string;

beforeEach(async () => {
  await resetDb();
  await asSuperAdmin();
  await setJournalMode("SHADOW");
  const a = await createAccount({ name: "الصندوق", type: "CASH", currency: "LYD", isDefault: false });
  accountId = a.id;
  await asUser(["banking:read", "banking:manual-entry"]);
});

/** Debit minus credit USD on one system account, across the whole journal. */
async function net(systemKey: string): Promise<string> {
  const lines = await prisma.journalLine.findMany({ where: { account: { systemKey } } });
  return lines
    .reduce((sum, l) => sum.plus(l.debitMain).minus(l.creditMain), new Prisma.Decimal(0))
    .toFixed(2);
}

const balance = async () => (await prisma.bankAccount.findUniqueOrThrow({ where: { id: accountId } })).balance.toFixed(2);

describe("owner money", () => {
  it("records an owner deposit and posts it", async () => {
    await postManualTransaction({ kind: "OWNER_IN", accountId, amount: "650" });
    expect(await balance()).toBe("650.00");
    const row = await prisma.accountTransaction.findFirstOrThrow({ where: { accountId } });
    expect([row.type, row.sourceType, row.counterpartyId]).toEqual(["OWNER_IN", "MANUAL", null]);
    const entries = await prisma.journalEntry.findMany({ where: { sourceType: "MANUAL_CASH", sourceId: row.id } });
    expect(entries).toHaveLength(1);
    const credit = await prisma.journalLine.findFirstOrThrow({
      where: { entryId: entries[0].id, account: { systemKey: "ownerCapital" } },
    });
    expect(credit.creditMain.gt(0)).toBe(true);
    expect(credit.debitMain.toFixed(2)).toBe("0.00");
  });

  it("a withdrawal above the balance is refused", async () => {
    await postManualTransaction({ kind: "OWNER_IN", accountId, amount: "100" });
    await expect(postManualTransaction({ kind: "OWNER_OUT", accountId, amount: "500" })).rejects.toBeInstanceOf(BankError);
    expect(await balance()).toBe("100.00");
    expect(await prisma.accountTransaction.count({ where: { type: "OWNER_OUT" } })).toBe(0);
    expect(await prisma.journalEntry.count()).toBe(1);
  });

  it("a withdrawal debits drawings", async () => {
    await postManualTransaction({ kind: "OWNER_IN", accountId, amount: "650" });
    await postManualTransaction({ kind: "OWNER_OUT", accountId, amount: "200" });
    expect(await balance()).toBe("450.00");
    expect(Number(await net("ownerDrawings"))).toBeGreaterThan(0);
  });

  it("undoing a deposit nets capital to zero", async () => {
    await postManualTransaction({ kind: "OWNER_IN", accountId, amount: "650" });
    const row = await prisma.accountTransaction.findFirstOrThrow({ where: { accountId } });
    await reverseManualTransaction(row.id, { reason: "typo" });
    expect(await balance()).toBe("0.00");
    expect(await net("ownerCapital")).toBe("0.00");
  });

  it("replay posts owner rows and the journal check passes", async () => {
    await setJournalMode("OFF");
    await postManualTransaction({ kind: "OWNER_IN", accountId, amount: "650" });
    await postManualTransaction({ kind: "OWNER_OUT", accountId, amount: "100" });
    expect(await prisma.journalEntry.count()).toBe(0);
    await setJournalMode("SHADOW");

    const report = await replayJournal(prisma, { apply: true, checks: JOURNAL_CHECKS });
    expect(report.failed).toEqual([]);
    expect(report.totals.posted).toBe(2);
    expect(report.applied).toBe(true);
    expect(await prisma.journalEntry.count({ where: { sourceType: "MANUAL_CASH" } })).toBe(2);
    expect((await runChecks(prisma, JOURNAL_CHECKS)).filter((r) => !r.ok)).toEqual([]);
  });
});
