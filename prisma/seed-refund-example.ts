import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, Prisma } from "../lib/generated/prisma/client";

// Dev-only walkthrough of the customer-refund flow, end to end and viewable in
// the app:
//
//   1. A 1,000 LYD sales invoice, validated and PAID in full.
//   2. A credit note for 300 (3 of 10 units returned, money-only) — because the
//      invoice was already paid, this leaves the customer 300 IN CREDIT
//      (a negative receivable: we owe them).
//   3. A partial 200 refund — cash handed back — leaving 100 still owed.
//
// Open the credit note afterwards (Invoices → the CN row, or its link on the
// invoice) to see "Refunded 200 / Owed to customer 100" and a Refund button
// offering the last 100.
//
// Idempotent: it wipes its own prior run (matched by the fixed refs below) and
// rebuilds from scratch. Run: npx tsx prisma/seed-refund-example.ts

const ACCOUNT_REF = "A-REFUND-DEMO";
const CUSTOMER_CODE = "T-REFUND-DEMO";
const INVOICE_REF = "SI-REFUND-DEMO";
const CN_REF = "CN-REFUND-DEMO";

const D = (v: number | string) => new Prisma.Decimal(v);
const ZERO = D(0);

async function main() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter });

  await prisma.$transaction(async (tx) => {
    // --- Anchors: a cash drawer and a customer (upserted, stable) ------------
    const account = await tx.bankAccount.upsert({
      where: { ref: ACCOUNT_REF },
      update: {},
      create: {
        ref: ACCOUNT_REF,
        name: "صندوق تجربة الاسترداد",
        nameEn: "Refund Demo Drawer",
        type: "CASH",
        currency: "LYD",
        openingBalance: D(10000),
        balance: D(10000),
      },
    });
    const customer = await tx.thirdParty.upsert({
      where: { code: CUSTOMER_CODE },
      update: {},
      create: {
        code: CUSTOMER_CODE,
        kind: "INDIVIDUAL",
        name: "عميل تجربة الاسترداد",
        firstName: "Refund",
        lastName: "Demo",
        isCustomer: true,
        currency: "LYD",
      },
    });

    // --- Wipe any prior run so the ledger doesn't accumulate duplicates ------
    const priorInvoices = await tx.invoice.findMany({
      where: { ref: { in: [INVOICE_REF, CN_REF] } },
      select: { id: true },
    });
    const priorIds = priorInvoices.map((i) => i.id);
    if (priorIds.length) {
      await tx.paymentAllocation.deleteMany({ where: { invoiceId: { in: priorIds } } });
    }
    // Ledger rows the demo wrote, found by their loose source links.
    await tx.creditEntry.deleteMany({
      where: {
        counterpartyId: customer.id,
        sourceType: { in: ["INVOICE", "CREDIT_NOTE", "CREDIT_NOTE_REFUND"] },
      },
    });
    await tx.accountTransaction.deleteMany({
      where: {
        accountId: account.id,
        sourceType: { in: ["INVOICE", "CREDIT_NOTE_REFUND"] },
      },
    });
    if (priorIds.length) {
      await tx.invoice.deleteMany({ where: { id: { in: priorIds } } }); // lines cascade
    }
    // Reset the derived balances back to their starting points.
    await tx.bankAccount.update({
      where: { id: account.id },
      data: { balance: D(10000) },
    });
    await tx.creditBalance.deleteMany({
      where: { counterpartyId: customer.id, currency: "LYD", direction: "RECEIVABLE" },
    });

    // Running balances we advance by hand (the service's postTransaction /
    // postCreditEntry helpers do this atomically at runtime; a seed writes the
    // same rows directly).
    let cash = D(10000);
    let receivable = ZERO;

    const postCash = (
      type: Prisma.AccountTransactionCreateInput["type"],
      delta: Prisma.Decimal,
      sourceId: string,
      sourceType: string,
      description: string,
    ) => {
      cash = cash.plus(delta);
      return tx.accountTransaction.create({
        data: {
          accountId: account.id,
          type,
          amountDelta: delta,
          balanceAfter: cash,
          counterpartyId: customer.id,
          sourceType,
          sourceId,
          description,
        },
      });
    };
    const postCredit = async (
      type: Prisma.CreditEntryCreateInput["type"],
      delta: Prisma.Decimal,
      sourceId: string,
      sourceType: string,
      description: string,
      cashTxnId?: string,
    ) => {
      receivable = receivable.plus(delta);
      await tx.creditEntry.create({
        data: {
          counterpartyId: customer.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          type,
          amountDelta: delta,
          balanceAfter: receivable,
          cashTxnId: cashTxnId ?? null,
          sourceType,
          sourceId,
          description,
        },
      });
    };

    // --- 1. A validated, PAID sales invoice: 10 units @ 100 = 1,000 ----------
    const invoice = await tx.invoice.create({
      data: {
        ref: INVOICE_REF,
        number: "INV-REFUND-DEMO",
        direction: "SALE",
        type: "INVOICE",
        status: "PAID",
        customerId: customer.id,
        currency: "LYD",
        subtotal: D(1000),
        taxTotal: ZERO,
        total: D(1000),
        paidAmount: D(1000),
        validatedAt: new Date(),
        note: "Refund walkthrough — original sale.",
        lines: {
          create: [
            {
              description: "Brake pads (demo)",
              quantity: D(10),
              unitPrice: D(100),
              discountPct: ZERO,
              taxRate: ZERO,
              lineSubtotal: D(1000),
              lineTax: ZERO,
              lineTotal: D(1000),
            },
          ],
        },
      },
      include: { lines: true },
    });
    // Receivable accrues on validation, then a cash-in settles it to zero.
    await postCredit("ACCRUED", D(1000), invoice.id, "INVOICE", "Invoice INV-REFUND-DEMO");
    const payTxn = await postCash(
      "INVOICE_PAYMENT_IN",
      D(1000),
      invoice.id,
      "INVOICE",
      "Payment for INV-REFUND-DEMO",
    );
    await tx.paymentAllocation.create({
      data: { invoiceId: invoice.id, cashTxnId: payTxn.id, amount: D(1000) },
    });
    await postCredit(
      "SETTLEMENT",
      D(-1000),
      invoice.id,
      "INVOICE",
      "Payment for INV-REFUND-DEMO",
      payTxn.id,
    );

    // --- 2. A credit note for 3 units (300), money-only, validated -----------
    const srcLine = invoice.lines[0];
    const creditNote = await tx.invoice.create({
      data: {
        ref: CN_REF,
        number: "CN-REFUND-DEMO",
        direction: "SALE",
        type: "CREDIT_NOTE",
        status: "VALIDATED",
        creditsInvoiceId: invoice.id,
        returnToStock: false,
        customerId: customer.id,
        currency: "LYD",
        subtotal: D(300),
        taxTotal: ZERO,
        total: D(300),
        refundedAmount: D(200), // set to match the partial refund posted below
        validatedAt: new Date(),
        note: "Refund walkthrough — 3 units credited after full payment.",
        lines: {
          create: [
            {
              creditsLineId: srcLine.id,
              description: "Brake pads (demo)",
              quantity: D(3),
              unitPrice: D(100),
              discountPct: ZERO,
              taxRate: ZERO,
              lineSubtotal: D(300),
              lineTax: ZERO,
              lineTotal: D(300),
            },
          ],
        },
      },
    });
    // Invoice was already paid, so this drives the receivable NEGATIVE: the
    // customer is now 300 in credit (we owe them).
    await postCredit(
      "ADJUSTMENT",
      D(-300),
      creditNote.id,
      "CREDIT_NOTE",
      "Credit note CN-REFUND-DEMO",
    );

    // --- 3. A partial 200 refund: cash out, credit settled up toward zero ----
    const refundTxn = await postCash(
      "REFUND_OUT",
      D(-200),
      creditNote.id,
      "CREDIT_NOTE_REFUND",
      "Refund CN-REFUND-DEMO",
    );
    await postCredit(
      "SETTLEMENT",
      D(200),
      creditNote.id,
      "CREDIT_NOTE_REFUND",
      "Refund CN-REFUND-DEMO",
      refundTxn.id,
    );

    // Persist the final derived balances (what the helpers keep in step live).
    await tx.bankAccount.update({ where: { id: account.id }, data: { balance: cash } });
    await tx.creditBalance.create({
      data: {
        counterpartyId: customer.id,
        currency: "LYD",
        direction: "RECEIVABLE",
        balance: receivable, // -100 → 100 still owed to the customer
      },
    });

    console.log("Seeded refund walkthrough:");
    console.log(`  Customer:     ${customer.name} (${customer.code})`);
    console.log(`  Invoice:      INV-REFUND-DEMO — 1,000 LYD, PAID`);
    console.log(`  Credit note:  CN-REFUND-DEMO — 300 LYD (open ${creditNote.id})`);
    console.log(`  Refunded:     200 LYD   Owed to customer: ${receivable.negated()} LYD`);
    console.log(`  Cash drawer:  ${cash} LYD`);
    console.log(`\n  View it at:  /invoices/${creditNote.id}`);
  });

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
