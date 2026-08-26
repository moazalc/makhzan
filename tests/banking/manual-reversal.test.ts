import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import { ForbiddenError } from "@/lib/rbac/enforce";
import {
  BankError,
  createAccount,
  getCashFlowThisMonth,
  postTransaction,
} from "@/modules/banking/service";
import {
  postManualTransaction,
  postPartyOpeningBalance,
  reverseCreditEntry,
  reverseManualTransaction,
} from "@/modules/banking/manual";

// ---------------------------------------------------------------------------
// Reversal (spec §4.9). Append-only means a mistyped amount is undone by a NEW
// row that offsets it — never by an edit and never by a delete. The original
// stays visible; the pointer lives on the reversal.
// ---------------------------------------------------------------------------

const account = (over: Partial<Parameters<typeof createAccount>[0]> = {}) => ({
  name: "حساب",
  type: "CASH" as const,
  currency: "LYD" as const,
  isDefault: false,
  ...over,
});

async function partyWithReceivable(amount: string) {
  const party = await makeThirdParty();
  await prisma.creditBalance.create({
    data: {
      counterpartyId: party.id,
      currency: "LYD",
      direction: "RECEIVABLE",
      balance: dec(amount),
    },
  });
  return party;
}

describe("manual reversal", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("undoes both legs of a receipt and repoints cashTxnId at the new cash row", async () => {
    const acc = await createAccount(account());
    const party = await partyWithReceivable("2000");
    const original = await postManualTransaction({
      kind: "RECEIVE",
      accountId: acc.id,
      counterpartyId: party.id,
      amount: "800",
    });

    const reversal = await reverseManualTransaction(original.id, { reason: "مبلغ خاطئ" });

    expect(reversal.reversalOfId).toBe(original.id);
    expect(reversal.type).toBe(original.type); // §4.9.7 — same type, so reports net
    expect(reversal.amountDelta.equals(dec(-800))).toBe(true);
    expect(reversal.sourceType).toBe("MANUAL");

    const entries = await prisma.creditEntry.findMany({ orderBy: { createdAt: "asc" } });
    expect(entries).toHaveLength(2);
    expect(entries[1].reversalOfId).toBe(entries[0].id);
    expect(entries[1].type).toBe(entries[0].type);
    expect(entries[1].amountDelta.equals(dec(800))).toBe(true);
    expect(entries[1].cashTxnId).toBe(reversal.id);

    // Both ledgers are back where they started, with four rows to show for it.
    const acct = await prisma.bankAccount.findUniqueOrThrow({ where: { id: acc.id } });
    expect(acct.balance.equals(dec(0))).toBe(true);
    const balance = await prisma.creditBalance.findFirstOrThrow({
      where: { counterpartyId: party.id },
    });
    expect(balance.balance.equals(dec(2000))).toBe(true);
  });

  it("rejects reversing the same row twice, and reversing a reversal", async () => {
    const acc = await createAccount(account());
    const original = await postManualTransaction({
      kind: "OPENING",
      accountId: acc.id,
      sign: "in",
      amount: "500",
    });
    const reversal = await reverseManualTransaction(original.id, { reason: "خطأ" });

    await expect(
      reverseManualTransaction(original.id, { reason: "مرة أخرى" }),
    ).rejects.toThrow(BankError);
    await expect(
      reverseManualTransaction(reversal.id, { reason: "لا" }),
    ).rejects.toThrow(BankError);
  });

  it("rejects reversing a non-manual row", async () => {
    const acc = await createAccount(account({ openingBalance: "1000" }));
    const documentBacked = await prisma.$transaction((tx) =>
      postTransaction(tx, {
        accountId: acc.id,
        type: "INVOICE_PAYMENT_IN",
        amountDelta: dec(100),
        sourceType: "INVOICE",
        sourceId: "whatever",
      }),
    );
    await expect(
      reverseManualTransaction(documentBacked.id, { reason: "x" }),
    ).rejects.toThrow(BankError);
  });

  it("refuses to reverse a credit entry that carries a cashTxnId", async () => {
    const acc = await createAccount(account());
    const party = await partyWithReceivable("2000");
    await postManualTransaction({
      kind: "RECEIVE",
      accountId: acc.id,
      counterpartyId: party.id,
      amount: "800",
    });
    const entry = await prisma.creditEntry.findFirstOrThrow();

    await expect(reverseCreditEntry(entry.id, { reason: "x" })).rejects.toThrow(BankError);
  });

  it("reverses a standalone party OPENING entry directly", async () => {
    const party = await makeThirdParty();
    const opening = await postPartyOpeningBalance({
      counterpartyId: party.id,
      currency: "LYD",
      direction: "RECEIVABLE",
      amount: "3000",
    });

    const reversal = await reverseCreditEntry(opening.id, { reason: "رقم خاطئ" });

    expect(reversal.reversalOfId).toBe(opening.id);
    expect(reversal.type).toBe("OPENING");
    expect(reversal.amountDelta.equals(dec(-3000))).toBe(true);
    const balance = await prisma.creditBalance.findFirstOrThrow({
      where: { counterpartyId: party.id },
    });
    expect(balance.balance.equals(dec(0))).toBe(true);
  });

  it("blocks reversing a receipt whose cash is gone, but not a starting balance", async () => {
    const acc = await createAccount(account());
    const party = await partyWithReceivable("2000");
    const receipt = await postManualTransaction({
      kind: "RECEIVE",
      accountId: acc.id,
      counterpartyId: party.id,
      amount: "800",
    });
    // Spend it.
    await prisma.$transaction((tx) =>
      postTransaction(tx, { accountId: acc.id, type: "EXPENSE", amountDelta: dec(-800) }),
    );
    await expect(
      reverseManualTransaction(receipt.id, { reason: "خطأ" }),
    ).rejects.toThrow(BankError);

    // A starting balance was posted with allowNegative, and so is its reversal —
    // otherwise the most likely thing to need undoing would be un-undoable.
    const other = await createAccount(account());
    const opening = await postManualTransaction({
      kind: "OPENING",
      accountId: other.id,
      sign: "in",
      amount: "100",
    });
    await prisma.$transaction((tx) =>
      postTransaction(tx, { accountId: other.id, type: "EXPENSE", amountDelta: dec(-100) }),
    );
    await reverseManualTransaction(opening.id, { reason: "رقم خاطئ" });
    const row = await prisma.bankAccount.findUniqueOrThrow({ where: { id: other.id } });
    expect(row.balance.equals(dec(-100))).toBe(true);
  });

  it("rejects a reversal dated before the original", async () => {
    const acc = await createAccount(account());
    const original = await postManualTransaction({
      kind: "OPENING",
      accountId: acc.id,
      sign: "in",
      amount: "500",
      date: "2026-03-01",
    });
    await expect(
      reverseManualTransaction(original.id, { reason: "خطأ", date: "2026-02-01" }),
    ).rejects.toThrow(BankError);

    // The original's OWN date is allowed: a typo noticed minutes later nets to
    // zero on every statement while leaving both rows visible.
    await reverseManualTransaction(original.id, { reason: "خطأ", date: "2026-03-01" });
  });

  it("lets a corrected starting balance be posted after reversing a wrong one", async () => {
    const acc = await createAccount(account());
    const wrong = await postManualTransaction({
      kind: "OPENING",
      accountId: acc.id,
      sign: "in",
      amount: "5000",
    });
    await reverseManualTransaction(wrong.id, { reason: "صفر زائد" });

    await postManualTransaction({
      kind: "OPENING",
      accountId: acc.id,
      sign: "in",
      amount: "500",
    });

    const row = await prisma.bankAccount.findUniqueOrThrow({ where: { id: acc.id } });
    expect(row.balance.equals(dec(500))).toBe(true);
    expect(await prisma.accountTransaction.count({ where: { type: "OPENING" } })).toBe(3);
  });

  it("lets a corrected party opening balance be posted after reversing a wrong one", async () => {
    const party = await makeThirdParty();
    const wrong = await postPartyOpeningBalance({
      counterpartyId: party.id,
      currency: "LYD",
      direction: "RECEIVABLE",
      amount: "9000",
    });
    await reverseCreditEntry(wrong.id, { reason: "صفر زائد" });

    await postPartyOpeningBalance({
      counterpartyId: party.id,
      currency: "LYD",
      direction: "RECEIVABLE",
      amount: "900",
    });

    const balance = await prisma.creditBalance.findFirstOrThrow({
      where: { counterpartyId: party.id },
    });
    expect(balance.balance.equals(dec(900))).toBe(true);
    expect(await prisma.creditEntry.count({ where: { type: "OPENING" } })).toBe(3);
  });

  it("nets an original and its reversal to zero in cash-flow reporting", async () => {
    const acc = await createAccount(account());
    const party = await partyWithReceivable("2000");
    const receipt = await postManualTransaction({
      kind: "RECEIVE",
      accountId: acc.id,
      counterpartyId: party.id,
      amount: "800",
    });
    const before = await getCashFlowThisMonth();
    expect(before.inflow).toBe("800");

    await reverseManualTransaction(receipt.id, { reason: "خطأ" });

    // §4.9.7: the reversal keeps the original's type, so the pair nets without
    // getCashFlowThisMonth knowing reversals exist.
    //
    // It nets INSIDE the group, not across the two sides: that function groups
    // by type and classifies the aggregate's sign, so MANUAL_IN sums to zero and
    // lands on neither side. The gross figures therefore collapse to 0 rather
    // than reading 800 in and 800 out — which is the correct outcome for a month
    // in which nothing ultimately happened.
    const after = await getCashFlowThisMonth();
    expect(after.net).toBe("0");
    expect(after.inflow).toBe("0");
    expect(after.outflow).toBe("0");
  });

  it("derives the permission from the row being reversed", async () => {
    const acc = await createAccount(account({ openingBalance: "1000" }));
    const adjustment = await postManualTransaction({
      kind: "ADJUSTMENT",
      accountId: acc.id,
      sign: "out",
      amount: "20",
      reason: "جرد",
    });

    await asUser(["banking:read", "banking:manual-entry"]);
    await expect(
      reverseManualTransaction(adjustment.id, { reason: "خطأ" }),
    ).rejects.toThrow(ForbiddenError);

    await asUser(["banking:read", "banking:adjust"]);
    await reverseManualTransaction(adjustment.id, { reason: "خطأ" });
    expect(await prisma.accountTransaction.count({ where: { type: "ADJUSTMENT" } })).toBe(2);
  });

  // The transcribed reference is NOT inherited by a reversal. The original
  // copied a number off a real document; the reversal is our own correction and
  // no bank ever issued it that number. Copying it would make a search for the
  // reference return two rows with nothing to say which one is live.
  it("does not copy the transcribed reference onto the reversal", async () => {
    const acc = await createAccount(account());
    const original = await postManualTransaction({
      kind: "ADJUSTMENT",
      accountId: acc.id,
      sign: "in",
      amount: "60",
      reason: "فرق جرد",
      externalRef: "BNK-4471",
    });

    const reversal = await reverseManualTransaction(original.id, {
      reason: "مبلغ خاطئ",
    });

    expect(original.externalRef).toBe("BNK-4471");
    expect(reversal.externalRef).toBeNull();
    // The pair is still linked — by the pointer that exists for the purpose.
    expect(reversal.reversalOfId).toBe(original.id);
  });
});
