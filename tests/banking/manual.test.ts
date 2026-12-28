import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { asUser } from "../helpers/auth";
import {
  BankError,
  createAccount,
  getCashFlowThisMonth,
  listTransactions,
  postCreditEntry,
  postTransaction,
} from "@/modules/banking/service";
import { manualTxnInputSchema } from "@/modules/banking/schema";
import {
  getSettleableAmount,
  postManualTransaction,
  postPartyAdjustment,
  postPartyOpeningBalance,
} from "@/modules/banking/manual";
import { getPartyStatement } from "@/modules/third-parties/statement";

const account = (over: Partial<Parameters<typeof createAccount>[0]> = {}) => ({
  name: "حساب",
  type: "CASH" as const,
  currency: "LYD" as const,
  isDefault: false,
  ...over,
});

// ---------------------------------------------------------------------------
// Manual ledger entries (spec §4). Every row here is one a human typed, so the
// invariants under test are about what the system REFUSES to let them assert.
// ---------------------------------------------------------------------------

describe("manual transactions", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  describe("invoice-backed debt guard", () => {
    it("treats debt with no open invoice behind it as fully settleable", async () => {
      const party = await makeThirdParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(5000),
        },
      });

      const result = await getSettleableAmount({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
      });

      expect(result.outstanding.equals(dec(5000))).toBe(true);
      expect(result.invoiceBacked.equals(dec(0))).toBe(true);
      expect(result.settleable.equals(dec(5000))).toBe(true);
      expect(result.invoices).toEqual([]);
    });

    it("subtracts the unpaid remainder of open invoices and names them", async () => {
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
          ref: "SI0001",
          number: "INV-2026-0001",
          direction: "SALE",
          type: "INVOICE",
          status: "PARTIALLY_PAID",
          customerId: party.id,
          currency: "LYD",
          total: dec(3000),
          paidAmount: dec(800),
        },
      });

      const result = await getSettleableAmount({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
      });

      expect(result.invoiceBacked.equals(dec(2200))).toBe(true);
      expect(result.settleable.equals(dec(2800))).toBe(true);
      expect(result.invoices).toHaveLength(1);
      expect(result.invoices[0].label).toBe("INV-2026-0001");
      expect(result.invoices[0].remaining.equals(dec(2200))).toBe(true);
    });

    it("ignores a PAID invoice and a DRAFT one", async () => {
      const party = await makeThirdParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(1000),
        },
      });
      await prisma.invoice.createMany({
        data: [
          {
            ref: "SI0002",
            direction: "SALE",
            type: "INVOICE",
            status: "PAID",
            customerId: party.id,
            currency: "LYD",
            total: dec(500),
            paidAmount: dec(500),
          },
          {
            ref: "SI0003",
            direction: "SALE",
            type: "INVOICE",
            status: "DRAFT",
            customerId: party.id,
            currency: "LYD",
            total: dec(400),
            paidAmount: dec(0),
          },
        ],
      });

      const result = await getSettleableAmount({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
      });

      expect(result.invoiceBacked.equals(dec(0))).toBe(true);
      expect(result.settleable.equals(dec(1000))).toBe(true);
    });

    it("never reports a negative settleable amount", async () => {
      const party = await makeThirdParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(100),
        },
      });
      await prisma.invoice.create({
        data: {
          ref: "SI0004",
          direction: "SALE",
          type: "INVOICE",
          status: "VALIDATED",
          customerId: party.id,
          currency: "LYD",
          total: dec(900),
          paidAmount: dec(0),
        },
      });

      const result = await getSettleableAmount({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
      });

      expect(result.settleable.equals(dec(0))).toBe(true);
    });

    // A credit note CANCELS part of an invoice. An invoice it has paid off holds
    // no debt hostage, so it must not reduce what can be settled by hand. This
    // was the defect: the three call sites in the invoices module subtracted
    // credit notes and this one did not, so a party whose only real debt was an
    // opening balance was told that debt was "held by open invoices" — naming an
    // invoice that no longer owed anything.
    it("ignores an invoice a credit note has fully cancelled", async () => {
      const party = await makeThirdParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(1000),
        },
      });
      const invoice = await prisma.invoice.create({
        data: {
          ref: "SI0010",
          number: "INV-2026-0010",
          direction: "SALE",
          type: "INVOICE",
          status: "VALIDATED",
          customerId: party.id,
          currency: "LYD",
          total: dec(5000),
          paidAmount: dec(0),
        },
      });
      await prisma.invoice.create({
        data: {
          ref: "SC0010",
          direction: "SALE",
          type: "CREDIT_NOTE",
          status: "VALIDATED",
          customerId: party.id,
          currency: "LYD",
          total: dec(5000),
          creditsInvoiceId: invoice.id,
        },
      });

      const result = await getSettleableAmount({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
      });

      expect(result.invoiceBacked.equals(dec(0))).toBe(true);
      // The 1,000 opening balance is plain debt and stays settleable by hand.
      expect(result.settleable.equals(dec(1000))).toBe(true);
      expect(result.invoices).toEqual([]);
    });

    it("subtracts a partial credit note from what an invoice holds", async () => {
      const party = await makeThirdParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(4000),
        },
      });
      const invoice = await prisma.invoice.create({
        data: {
          ref: "SI0011",
          number: "INV-2026-0011",
          direction: "SALE",
          type: "INVOICE",
          status: "PARTIALLY_PAID",
          customerId: party.id,
          currency: "LYD",
          total: dec(5000),
          paidAmount: dec(1000),
        },
      });
      await prisma.invoice.create({
        data: {
          ref: "SC0011",
          direction: "SALE",
          type: "CREDIT_NOTE",
          status: "VALIDATED",
          customerId: party.id,
          currency: "LYD",
          total: dec(2000),
          creditsInvoiceId: invoice.id,
        },
      });

      const result = await getSettleableAmount({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
      });

      // 5000 total − 1000 paid − 2000 credited = 2000 still held by the invoice.
      expect(result.invoiceBacked.equals(dec(2000))).toBe(true);
      expect(result.settleable.equals(dec(2000))).toBe(true);
      expect(result.invoices).toHaveLength(1);
      expect(result.invoices[0].remaining.equals(dec(2000))).toBe(true);
    });

    // A draft note is an intention. Letting one cancel debt would allow an
    // unapproved document to change what a customer owes.
    it("ignores a DRAFT credit note", async () => {
      const party = await makeThirdParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(5000),
        },
      });
      const invoice = await prisma.invoice.create({
        data: {
          ref: "SI0012",
          direction: "SALE",
          type: "INVOICE",
          status: "VALIDATED",
          customerId: party.id,
          currency: "LYD",
          total: dec(3000),
          paidAmount: dec(0),
        },
      });
      await prisma.invoice.create({
        data: {
          ref: "SC0012",
          direction: "SALE",
          type: "CREDIT_NOTE",
          status: "DRAFT",
          customerId: party.id,
          currency: "LYD",
          total: dec(3000),
          creditsInvoiceId: invoice.id,
        },
      });

      const result = await getSettleableAmount({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
      });

      expect(result.invoiceBacked.equals(dec(3000))).toBe(true);
      expect(result.settleable.equals(dec(2000))).toBe(true);
    });
  });

  describe("postManualTransaction", () => {
    it("posts a starting balance as one OPENING row and nothing else", async () => {
      const acc = await createAccount(account());

      await postManualTransaction({
        kind: "OPENING",
        accountId: acc.id,
        sign: "in",
        amount: "1200",
      });

      const rows = await prisma.accountTransaction.findMany({
        where: { accountId: acc.id },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].type).toBe("OPENING");
      expect(rows[0].sourceType).toBe("MANUAL");
      expect(rows[0].amountDelta.equals(dec(1200))).toBe(true);
      expect(await prisma.creditEntry.count()).toBe(0);
    });

    it("allows a negative starting balance", async () => {
      const acc = await createAccount(account());
      await postManualTransaction({
        kind: "OPENING",
        accountId: acc.id,
        sign: "out",
        amount: "300",
      });
      const row = await prisma.bankAccount.findUniqueOrThrow({ where: { id: acc.id } });
      expect(row.balance.equals(dec(-300))).toBe(true);
    });

    it("rejects a second starting balance on the same account", async () => {
      const acc = await createAccount(account({ openingBalance: "100" }));
      await expect(
        postManualTransaction({
          kind: "OPENING",
          accountId: acc.id,
          sign: "in",
          amount: "50",
        }),
      ).rejects.toThrow(BankError);
    });

    it("rejects a starting balance dated after an existing row", async () => {
      const acc = await createAccount(account());
      await prisma.$transaction((tx) =>
        postTransaction(tx, {
          accountId: acc.id,
          type: "ADJUSTMENT",
          amountDelta: dec(10),
          valueDate: new Date("2026-01-10"),
          allowNegative: true,
        }),
      );
      await expect(
        postManualTransaction({
          kind: "OPENING",
          accountId: acc.id,
          sign: "in",
          amount: "50",
          date: "2026-02-01",
        }),
      ).rejects.toThrow(BankError);
    });

    // A future-dated opening is a contradiction, and it hides: the statement is
    // drawn "as of" today, so it drops out there while still counting toward the
    // balance shown on the details tab. Two screens, two numbers.
    it("rejects any manual entry dated in the future", async () => {
      const acc = await createAccount(account());
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);

      await expect(
        postManualTransaction({
          kind: "OPENING",
          accountId: acc.id,
          sign: "in",
          amount: "100",
          date: tomorrow.toISOString().slice(0, 10),
        }),
      ).rejects.toMatchObject({ code: "FUTURE_DATE" });

      // Today itself is fine.
      await postManualTransaction({
        kind: "OPENING",
        accountId: acc.id,
        sign: "in",
        amount: "100",
        date: new Date().toISOString().slice(0, 10),
      });
      expect(await prisma.accountTransaction.count({ where: { accountId: acc.id } })).toBe(1);
    });

    it("posts a receipt's cash and credit legs atomically and links them", async () => {
      const acc = await createAccount(account());
      const party = await makeThirdParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(2000),
        },
      });

      const txn = await postManualTransaction({
        kind: "RECEIVE",
        accountId: acc.id,
        counterpartyId: party.id,
        amount: "800",
      });

      expect(txn.type).toBe("MANUAL_IN");
      expect(txn.amountDelta.equals(dec(800))).toBe(true);
      const entries = await prisma.creditEntry.findMany({ where: { cashTxnId: txn.id } });
      expect(entries).toHaveLength(1);
      expect(entries[0].type).toBe("SETTLEMENT");
      expect(entries[0].direction).toBe("RECEIVABLE");
      expect(entries[0].amountDelta.equals(dec(-800))).toBe(true);
      const balance = await prisma.creditBalance.findFirstOrThrow({
        where: { counterpartyId: party.id },
      });
      expect(balance.balance.equals(dec(1200))).toBe(true);
    });

    it("rolls both legs back when the credit leg fails", async () => {
      const acc = await createAccount(account());
      const party = await makeThirdParty();
      // No CreditBalance at all: settling 800 would drive the obligation
      // negative, which postCreditEntry refuses.
      await expect(
        postManualTransaction({
          kind: "RECEIVE",
          accountId: acc.id,
          counterpartyId: party.id,
          amount: "800",
        }),
      ).rejects.toThrow(BankError);

      expect(await prisma.accountTransaction.count()).toBe(0);
      expect(await prisma.creditEntry.count()).toBe(0);
      const row = await prisma.bankAccount.findUniqueOrThrow({ where: { id: acc.id } });
      expect(row.balance.equals(dec(0))).toBe(true);
    });

    it("rejects a settlement that exceeds the non-invoice remainder", async () => {
      const acc = await createAccount(account());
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
          ref: "SI0009",
          number: "INV-2026-0009",
          direction: "SALE",
          type: "INVOICE",
          status: "VALIDATED",
          customerId: party.id,
          currency: "LYD",
          total: dec(3000),
          paidAmount: dec(0),
        },
      });
      expect(
        (
          await getSettleableAmount({
            counterpartyId: party.id,
            currency: "LYD",
            direction: "RECEIVABLE",
          })
        ).settleable.equals(dec(2000)),
      ).toBe(true);

      await expect(
        postManualTransaction({
          kind: "RECEIVE",
          accountId: acc.id,
          counterpartyId: party.id,
          amount: "2001",
        }),
      ).rejects.toThrow(BankError);

      // Exactly the remainder is allowed.
      await postManualTransaction({
        kind: "RECEIVE",
        accountId: acc.id,
        counterpartyId: party.id,
        amount: "2000",
      });
      expect(
        await prisma.accountTransaction.count({ where: { accountId: acc.id } }),
      ).toBe(1);
    });

    // The two failures are different facts and must not share a message: a party
    // who owes nothing is not a party whose debt is locked behind invoices, and
    // saying so sends the user hunting for documents that do not exist.
    //
    // Since §6.2 the first case is no longer a refusal at all — a receipt from a
    // party who owes nothing is a deposit, and the excess becomes credit on
    // their account. What it still must NOT say is INVOICE_BACKED.
    it("asks for confirmation, never blaming invoices, when the party owes nothing", async () => {
      const acc = await createAccount(account());
      const party = await makeThirdParty();

      await expect(
        postManualTransaction({
          kind: "RECEIVE",
          accountId: acc.id,
          counterpartyId: party.id,
          amount: "100",
        }),
      ).rejects.toMatchObject({ code: "CONFIRM_CREDIT" });

      // Same for a party that has a balance row sitting at zero.
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(0),
        },
      });
      await expect(
        postManualTransaction({
          kind: "RECEIVE",
          accountId: acc.id,
          counterpartyId: party.id,
          amount: "100",
        }),
      ).rejects.toMatchObject({ code: "CONFIRM_CREDIT" });
    });

    it("says INVOICE_BACKED only when real debt is held by open invoices", async () => {
      const acc = await createAccount(account());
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
          ref: "SI0011",
          number: "INV-2026-0011",
          direction: "SALE",
          type: "INVOICE",
          status: "VALIDATED",
          customerId: party.id,
          currency: "LYD",
          total: dec(3000),
          paidAmount: dec(0),
        },
      });

      // Within the outstanding balance, but all of it is invoice-backed.
      await expect(
        postManualTransaction({
          kind: "RECEIVE",
          accountId: acc.id,
          counterpartyId: party.id,
          amount: "500",
        }),
      ).rejects.toMatchObject({ code: "INVOICE_BACKED" });

      // Beyond the outstanding balance entirely: still INVOICE_BACKED until the
      // credit is acknowledged.
      await expect(
        postManualTransaction({
          kind: "RECEIVE",
          accountId: acc.id,
          counterpartyId: party.id,
          amount: "4000",
        }),
      ).rejects.toMatchObject({ code: "INVOICE_BACKED" });
    });

    // #9: a payment that isn't tied to an invoice is kept as CREDIT on the
    // party's account (client decision, 2026-10-21). It never touches the debt
    // the open invoices hold — they stay open until a payment is recorded
    // against them — so the money lands on the other side, as what we owe them.
    it("keeps a payment as credit when open invoices hold the debt, once acknowledged", async () => {
      const acc = await createAccount(account());
      const party = await makeThirdParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(5000),
        },
      });
      // 3,000 of the 5,000 is an open invoice; the other 2,000 is debt with no
      // invoice behind it (an opening balance), which a manual receipt settles.
      await prisma.invoice.create({
        data: {
          ref: "SI0012",
          number: "INV-2026-0012",
          direction: "SALE",
          type: "INVOICE",
          status: "VALIDATED",
          customerId: party.id,
          currency: "LYD",
          total: dec(3000),
          paidAmount: dec(0),
        },
      });

      const txn = await postManualTransaction({
        kind: "RECEIVE",
        accountId: acc.id,
        counterpartyId: party.id,
        amount: "2500",
        acceptCredit: true,
      });

      const balances = await prisma.creditBalance.findMany({
        where: { counterpartyId: party.id },
        orderBy: { direction: "asc" },
      });
      expect(balances.map((b) => [b.direction, b.balance.toString()])).toEqual([
        ["RECEIVABLE", "3000"],
        ["PAYABLE", "500"],
      ]);
      // Both legs hang off the one receipt.
      const legs = await prisma.creditEntry.findMany({
        where: { cashTxnId: txn.id },
        orderBy: { direction: "asc" },
      });
      expect(legs.map((l) => [l.direction, l.amountDelta.toString()])).toEqual([
        ["RECEIVABLE", "-2000"],
        ["PAYABLE", "500"],
      ]);
      // The invoice is untouched.
      const invoice = await prisma.invoice.findUniqueOrThrow({ where: { ref: "SI0012" } });
      expect(invoice.paidAmount.toString()).toBe("0");
    });

    it("keeps all of it as credit when every bit of the debt is invoice-backed", async () => {
      const acc = await createAccount(account({ openingBalance: "5000" }));
      const party = await makeThirdParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "PAYABLE",
          balance: dec(900),
        },
      });
      await prisma.invoice.create({
        data: {
          ref: "PI0013",
          number: "BILL-0013",
          direction: "PURCHASE",
          type: "INVOICE",
          status: "VALIDATED",
          customerId: party.id,
          currency: "LYD",
          total: dec(900),
          paidAmount: dec(0),
        },
      });

      // An advance paid to a vendor whose bill is still open.
      await postManualTransaction({
        kind: "PAY",
        accountId: acc.id,
        counterpartyId: party.id,
        amount: "400",
        acceptCredit: true,
      });

      const balances = await prisma.creditBalance.findMany({
        where: { counterpartyId: party.id },
        orderBy: { direction: "asc" },
      });
      expect(balances.map((b) => [b.direction, b.balance.toString()])).toEqual([
        ["RECEIVABLE", "400"],
        ["PAYABLE", "900"],
      ]);
    });

    it("posts a payment against a PAYABLE", async () => {
      const acc = await createAccount(account({ openingBalance: "5000" }));
      const party = await makeThirdParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "PAYABLE",
          balance: dec(900),
        },
      });

      const txn = await postManualTransaction({
        kind: "PAY",
        accountId: acc.id,
        counterpartyId: party.id,
        amount: "400",
      });

      expect(txn.type).toBe("MANUAL_OUT");
      expect(txn.amountDelta.equals(dec(-400))).toBe(true);
      const entry = await prisma.creditEntry.findFirstOrThrow({
        where: { cashTxnId: txn.id },
      });
      expect(entry.direction).toBe("PAYABLE");
      expect(entry.amountDelta.equals(dec(-400))).toBe(true);
    });

    it("posts an adjustment with its reason as the description", async () => {
      const acc = await createAccount(account({ openingBalance: "1000" }));

      const txn = await postManualTransaction({
        kind: "ADJUSTMENT",
        accountId: acc.id,
        sign: "out",
        amount: "20",
        reason: "جرد الصندوق ناقص ٢٠",
      });

      expect(txn.type).toBe("ADJUSTMENT");
      expect(txn.sourceType).toBe("MANUAL");
      expect(txn.description).toBe("جرد الصندوق ناقص ٢٠");
      expect(await prisma.creditEntry.count()).toBe(0);
    });

    it("rejects an adjustment with a blank reason", () => {
      const parsed = manualTxnInputSchema.safeParse({
        kind: "ADJUSTMENT",
        accountId: "acc",
        sign: "out",
        amount: "20",
        reason: "   ",
      });
      expect(parsed.success).toBe(false);
      expect(parsed.error!.issues[0].message).toBe("REQUIRED");
    });

    it("keeps adjustments and opening balances out of cash-flow reporting", async () => {
      const acc = await createAccount(account());
      const party = await makeThirdParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(5000),
        },
      });

      await postManualTransaction({
        kind: "OPENING",
        accountId: acc.id,
        sign: "in",
        amount: "1000",
      });
      await postManualTransaction({
        kind: "ADJUSTMENT",
        accountId: acc.id,
        sign: "out",
        amount: "20",
        reason: "جرد",
      });
      // A real receipt, which MUST still be counted.
      await postManualTransaction({
        kind: "RECEIVE",
        accountId: acc.id,
        counterpartyId: party.id,
        amount: "300",
      });

      // `decimalToString` is a plain `.toString()` — it does not pad to 2dp.
      const flow = await getCashFlowThisMonth();
      expect(flow.inflow).toBe("60"); // 300 LYD at 5
      expect(flow.outflow).toBe("0");
    });

    it("enforces banking:manual-entry and banking:adjust independently", async () => {
      const acc = await createAccount(account({ openingBalance: "1000" }));

      await asUser(["banking:read", "banking:manual-entry"]);
      await expect(
        postManualTransaction({
          kind: "ADJUSTMENT",
          accountId: acc.id,
          sign: "in",
          amount: "5",
          reason: "x",
        }),
      ).rejects.toThrow(ForbiddenError);

      await asUser(["banking:read", "banking:adjust"]);
      await expect(
        postManualTransaction({
          kind: "OPENING",
          accountId: acc.id,
          sign: "in",
          amount: "5",
        }),
      ).rejects.toThrow(ForbiddenError);
    });
  });

  describe("party opening balance", () => {
    it("appears as the first statement line with the right running balance", async () => {
      const party = await makeThirdParty({ name: "زبون" });

      await postPartyOpeningBalance({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
        amount: "3000",
        date: "2026-01-01",
      });
      // A later ordinary entry, so the running balance has something to run to.
      await prisma.$transaction((tx) =>
        postCreditEntry(tx, {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          type: "ACCRUED",
          amountDelta: dec(500),
          valueDate: new Date("2026-02-01"),
        }),
      );

      const statement = await getPartyStatement({ layout: "SPLIT", partyId: party.id });
      const block = statement.blocks.find(
        (b) => b.currency === "LYD" && b.direction === "RECEIVABLE",
      )!;

      expect(block.lines[0].type).toBe("OPENING");
      expect(block.lines[0].href).toBeNull();
      expect(block.lines[0].balance.equals(dec(3000))).toBe(true);
      expect(block.lines[1].balance.equals(dec(3500))).toBe(true);
      expect(block.closing.equals(dec(3500))).toBe(true);
    });

    it("rejects a second opening for the same party, currency and direction", async () => {
      const party = await makeThirdParty();
      const input = {
        counterpartyId: party.id,
        currency: "LYD" as const,
        direction: "RECEIVABLE" as const,
        amount: "100",
      };
      await postPartyOpeningBalance(input);
      await expect(postPartyOpeningBalance(input)).rejects.toThrow(BankError);

      // …but the same party's PAYABLE position is a different bucket.
      await postPartyOpeningBalance({ ...input, direction: "PAYABLE" });
      expect(await prisma.creditEntry.count({ where: { type: "OPENING" } })).toBe(2);
    });

    it("rejects an opening dated after an existing entry in that bucket", async () => {
      const party = await makeThirdParty();
      await prisma.$transaction((tx) =>
        postCreditEntry(tx, {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          type: "ACCRUED",
          amountDelta: dec(100),
          valueDate: new Date("2026-01-05"),
        }),
      );
      await expect(
        postPartyOpeningBalance({
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          amount: "50",
          date: "2026-03-01",
        }),
      ).rejects.toThrow(BankError);
    });

    it("rejects a party opening dated in the future, and shows a same-day one", async () => {
      const party = await makeThirdParty();
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);

      await expect(
        postPartyOpeningBalance({
          counterpartyId: party.id,
          currency: "LYD",
          direction: "PAYABLE",
          amount: "3000",
          date: tomorrow.toISOString().slice(0, 10),
        }),
      ).rejects.toMatchObject({ code: "FUTURE_DATE" });

      // Dated today, it lands on the statement — which is the whole point of the
      // guard: the two screens must not disagree.
      await postPartyOpeningBalance({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "PAYABLE",
        amount: "3000",
      });
      const statement = await getPartyStatement({ layout: "SPLIT", partyId: party.id });
      const block = statement.blocks.find(
        (b) => b.currency === "LYD" && b.direction === "PAYABLE",
      )!;
      expect(block.lines).toHaveLength(1);
      expect(block.closing.equals(dec(3000))).toBe(true);
    });

    it("requires banking:manual-entry", async () => {
      const party = await makeThirdParty();
      await asUser(["banking:read"]);
      await expect(
        postPartyOpeningBalance({
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          amount: "100",
        }),
      ).rejects.toThrow(ForbiddenError);
    });
  });

  // -------------------------------------------------------------------------
  // The transcribed reference (externalRef). The other side's number for the
  // same movement — a bank reference, a cheque number. It exists BECAUSE the
  // voucher number may not be typed into: `ref` is sequence-allocated and
  // unique, and a hand-written value there would desync the counter.
  // -------------------------------------------------------------------------
  describe("external reference", () => {
    it("stores the typed reference without touching the voucher number", async () => {
      const acc = await createAccount(account());
      const txn = await postManualTransaction({
        kind: "ADJUSTMENT",
        accountId: acc.id,
        sign: "in",
        amount: "20",
        reason: "جرد الصندوق",
        externalRef: "BNK-88214",
      });

      expect(txn.externalRef).toBe("BNK-88214");
      // The voucher number is still ours, still allocated, still in its series.
      expect(txn.ref).toMatch(/^RV-\d{4}-\d{4}$/);
      expect(txn.ref).not.toBe("BNK-88214");
    });

    it("keeps the voucher series intact across rows that share a reference", async () => {
      const acc = await createAccount(account());
      const first = await postManualTransaction({
        kind: "ADJUSTMENT",
        accountId: acc.id,
        sign: "in",
        amount: "10",
        reason: "أ",
        externalRef: "SAME-REF",
      });
      const second = await postManualTransaction({
        kind: "ADJUSTMENT",
        accountId: acc.id,
        sign: "in",
        amount: "10",
        reason: "ب",
        externalRef: "SAME-REF",
      });

      // Not unique — two banks may issue the same reference, and re-recording
      // one must never be blocked. The vouchers stay distinct regardless.
      expect(first.externalRef).toBe(second.externalRef);
      expect(first.ref).not.toBe(second.ref);
    });

    it("is null when nothing was typed", async () => {
      const acc = await createAccount(account());
      const txn = await postManualTransaction({
        kind: "OPENING",
        accountId: acc.id,
        sign: "in",
        amount: "500",
      });
      expect(txn.externalRef).toBeNull();
    });

    it("records it on the cash leg of a receipt, and not on the credit leg", async () => {
      const party = await makeThirdParty();
      await postCreditEntry(prisma, {
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
        type: "ACCRUED",
        amountDelta: dec(400),
      });
      const acc = await createAccount(account());

      const txn = await postManualTransaction({
        kind: "RECEIVE",
        accountId: acc.id,
        counterpartyId: party.id,
        amount: "400",
        externalRef: "CHQ-7",
      });

      expect(txn.externalRef).toBe("CHQ-7");
      // CreditEntry has no such column; the pair is reachable via cashTxnId.
      const entry = await prisma.creditEntry.findFirstOrThrow({
        where: { cashTxnId: txn.id },
      });
      expect(entry.cashTxnId).toBe(txn.id);
    });

    // The palette links a hit to `/banking/{id}?q={ref}`, which is this
    // function's `q`. Asserting the href alone would prove the link is SHAPED
    // right while the page it opens shows an empty table.
    it("is findable by the ledger search, by either reference", async () => {
      const acc = await createAccount(account());
      const txn = await postManualTransaction({
        kind: "ADJUSTMENT",
        accountId: acc.id,
        sign: "in",
        amount: "20",
        reason: "فرق جرد",
        externalRef: "BNK-88214",
      });

      const params = { page: 1, pageSize: 25, sort: null };
      const byVoucher = await listTransactions({ ...params, q: txn.ref! });
      const byExternal = await listTransactions({ ...params, q: "BNK-88214" });

      expect(byVoucher.rows.map((r) => r.id)).toEqual([txn.id]);
      expect(byExternal.rows.map((r) => r.id)).toEqual([txn.id]);
    });

    it("treats a blank reference as absent rather than as an empty string", () => {
      const parsed = manualTxnInputSchema.parse({
        kind: "ADJUSTMENT",
        accountId: "acc",
        sign: "in",
        amount: "5",
        reason: "ج",
        externalRef: "   ",
      });
      expect(parsed.externalRef).toBeUndefined();
    });
  });
});
