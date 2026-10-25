import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { BankError, createAccount } from "@/modules/banking/service";
import { postManualTransaction, postPartyAdjustment } from "@/modules/banking/manual";

// ---------------------------------------------------------------------------
// Party adjustments (تسوية) and credit-on-account receipts.
//
// The adjustment is the debt-ledger twin of the cash adjustment: a balance
// asserted with no document and no cash behind it. What is under test is mostly
// what it REFUSES — an unconstrained one would be a way around the invoice
// pipeline, which is the single thing that would let the two ledgers disagree.
// ---------------------------------------------------------------------------

const acct = () =>
  createAccount({ name: "صندوق", type: "CASH" as const, currency: "LYD" as const, isDefault: false });

const balanceOf = (counterpartyId: string) =>
  prisma.creditBalance.findUniqueOrThrow({
    where: {
      counterpartyId_currency_direction: {
        counterpartyId,
        currency: "LYD",
        direction: "RECEIVABLE",
      },
    },
  });

/** What we owe THEM — where an over-receipt lands, rather than as a negative. */
const owedToThem = async (counterpartyId: string) => {
  const row = await prisma.creditBalance.findUnique({
    where: {
      counterpartyId_currency_direction: {
        counterpartyId,
        currency: "LYD",
        direction: "PAYABLE",
      },
    },
  });
  return row?.balance ?? dec(0);
};

describe("party adjustments", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  const adjust = (over: Record<string, unknown>) =>
    postPartyAdjustment({
      currency: "LYD",
      direction: "RECEIVABLE",
      sign: "up",
      amount: "3000",
      reason: "رصيد من دفاتر قديمة",
      ...over,
    } as Parameters<typeof postPartyAdjustment>[0]);

  it("raises an obligation with no invoice and no cash behind it", async () => {
    const party = await makeThirdParty();

    const entry = await adjust({ counterpartyId: party.id });

    expect(entry.type).toBe("ADJUSTMENT");
    expect(entry.amountDelta.equals(dec(3000))).toBe(true);
    // The reason IS the audit value, so it lands in `description` rather than in
    // a note tucked away beside it.
    expect(entry.description).toBe("رصيد من دفاتر قديمة");
    // The whole point of the kind: a balance moved and no money did.
    expect(await prisma.accountTransaction.count()).toBe(0);
    expect((await balanceOf(party.id)).balance.equals(dec(3000))).toBe(true);
  });

  it("lowers an obligation that no invoice is holding", async () => {
    const party = await makeThirdParty();
    await prisma.creditBalance.create({
      data: {
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
        balance: dec(5000),
      },
    });

    const entry = await adjust({ counterpartyId: party.id, sign: "down", amount: "2000" });

    expect(entry.amountDelta.equals(dec(-2000))).toBe(true);
    expect(entry.balanceAfter.equals(dec(3000))).toBe(true);
  });

  // The desync guard. Lowering invoice-backed debt would zero the party's
  // balance while leaving the invoice UNPAID forever.
  it("refuses to lower debt that an open invoice is holding", async () => {
    const party = await makeThirdParty();
    await prisma.creditBalance.create({
      data: {
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
        balance: dec(5000),
      },
    });
    await prisma.invoice.create({
      data: {
        ref: "SI0020",
        number: "INV-2026-0020",
        direction: "SALE",
        type: "INVOICE",
        status: "VALIDATED",
        customerId: party.id,
        currency: "LYD",
        total: dec(4000),
        paidAmount: dec(0),
      },
    });

    // 5,000 owed, 4,000 held by the invoice → only 1,000 may be adjusted away.
    await expect(
      adjust({ counterpartyId: party.id, sign: "down", amount: "1001" }),
    ).rejects.toMatchObject({ code: "INVOICE_BACKED" });

    const entry = await adjust({ counterpartyId: party.id, sign: "down", amount: "1000" });
    expect(entry.balanceAfter.equals(dec(4000))).toBe(true);
  });

  // Raising is uncapped — you can always come to owe more — even with open
  // invoices on the party.
  it("never caps an increase", async () => {
    const party = await makeThirdParty();
    await prisma.invoice.create({
      data: {
        ref: "SI0021",
        direction: "SALE",
        type: "INVOICE",
        status: "VALIDATED",
        customerId: party.id,
        currency: "LYD",
        total: dec(4000),
        paidAmount: dec(0),
      },
    });

    const entry = await adjust({ counterpartyId: party.id, amount: "99999" });
    expect(entry.amountDelta.equals(dec(99999))).toBe(true);
  });

  // An adjustment that would take a party into credit is a receipt with the cash
  // left out. It belongs in the receipt path, where a cash leg justifies it.
  it("refuses to drive a balance negative", async () => {
    const party = await makeThirdParty();

    await expect(
      adjust({ counterpartyId: party.id, sign: "down", amount: "10" }),
    ).rejects.toThrow(BankError);

    expect(await prisma.creditEntry.count()).toBe(0);
  });

  it("rejects a future date", async () => {
    const party = await makeThirdParty();
    const future = new Date();
    future.setDate(future.getDate() + 2);

    await expect(
      adjust({ counterpartyId: party.id, date: future.toISOString() }),
    ).rejects.toMatchObject({ code: "FUTURE_DATE" });
  });

  it("refuses an unknown party", async () => {
    await expect(adjust({ counterpartyId: "nope" })).rejects.toMatchObject({
      code: "PARTY_NOT_FOUND",
    });
  });

  // Derived from the KIND, not the module: an adjustment asserts a number with
  // no document behind it, so it rides `banking:adjust` rather than the everyday
  // manual-entry key.
  it("requires banking:adjust, not banking:manual-entry", async () => {
    const party = await makeThirdParty();

    await asUser(["banking:read", "banking:manual-entry"]);
    await expect(adjust({ counterpartyId: party.id })).rejects.toThrow(ForbiddenError);

    await asUser(["banking:read", "banking:adjust"]);
    expect((await adjust({ counterpartyId: party.id })).type).toBe("ADJUSTMENT");
  });
});

// ---------------------------------------------------------------------------
// Taking more than a party owes (spec §6.2).
//
// Allowed, because the party is then IN CREDIT and that is a real position the
// ledger already produces via credit notes — but never silently, and never as a
// route past the invoice guard.
// ---------------------------------------------------------------------------

describe("credit on account", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("refuses an over-payment that was not acknowledged", async () => {
    const acc = await acct();
    const party = await makeThirdParty();

    await expect(
      postManualTransaction({
        kind: "RECEIVE",
        accountId: acc.id,
        counterpartyId: party.id,
        amount: "800",
      }),
    ).rejects.toMatchObject({ code: "CONFIRM_CREDIT" });

    expect(await prisma.accountTransaction.count()).toBe(0);
    expect(await prisma.creditEntry.count()).toBe(0);
  });

  it("takes the money once acknowledged, leaving the party in credit", async () => {
    const acc = await acct();
    const party = await makeThirdParty();

    await postManualTransaction({
      kind: "RECEIVE",
      accountId: acc.id,
      counterpartyId: party.id,
      amount: "800",
      acceptCredit: true,
    });

    // Cash really arrived...
    const row = await prisma.bankAccount.findUniqueOrThrow({ where: { id: acc.id } });
    expect(row.balance.equals(dec(800))).toBe(true);

    // ...and it landed as a PAYABLE: we are holding their money, said on the
    // side that means that, rather than as a negative receivable.
    expect((await owedToThem(party.id)).equals(dec(800))).toBe(true);
  });

  it("settles what is owed and puts only the excess into credit", async () => {
    const acc = await acct();
    const party = await makeThirdParty();
    await prisma.creditBalance.create({
      data: {
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
        balance: dec(500),
      },
    });

    await postManualTransaction({
      kind: "RECEIVE",
      accountId: acc.id,
      counterpartyId: party.id,
      amount: "1200",
      acceptCredit: true,
    });

    // The 500 they owed is cleared, and only the 700 excess crosses over.
    expect((await balanceOf(party.id)).balance.equals(dec(0))).toBe(true);
    expect((await owedToThem(party.id)).equals(dec(700))).toBe(true);
  });

  // Acknowledging credit must NOT become a way past the invoice guard — that is
  // the one case where the two ledgers would silently disagree.
  // Acknowledged, the same receipt is kept as credit (#9) — see manual.test.ts.
  it("still refuses, unacknowledged, when an open invoice is holding the debt", async () => {
    const acc = await acct();
    const party = await makeThirdParty();
    await prisma.creditBalance.create({
      data: {
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
        balance: dec(3000),
      },
    });
    await prisma.invoice.create({
      data: {
        ref: "SI0030",
        number: "INV-2026-0030",
        direction: "SALE",
        type: "INVOICE",
        status: "VALIDATED",
        customerId: party.id,
        currency: "LYD",
        total: dec(3000),
        paidAmount: dec(0),
      },
    });

    await expect(
      postManualTransaction({
        kind: "RECEIVE",
        accountId: acc.id,
        counterpartyId: party.id,
        amount: "3000",
      }),
    ).rejects.toMatchObject({ code: "INVOICE_BACKED" });

    expect(await prisma.accountTransaction.count()).toBe(0);
  });
});
