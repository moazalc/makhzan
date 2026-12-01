import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import type { ResolvedPeriod } from "@/lib/reports/period";

// ---------------------------------------------------------------------------
// The bank rate difference, shown beside sales and margin.
//
// A sale paid by transfer at the bank rate brings in more dinars than its cash
// price. Sales and margin count the cash-price dollars only; the extra dollars
// Phase 1c stored on `Invoice.bankRateDiffUsd` (counter sales, and the credit
// notes that undo them) and `PaymentAllocation.bankRateDiffUsd` (transfer
// payments) are summed here. It is not part of margin.
//
// A credit note stores the difference of its own lines as a positive number, so
// it subtracts here. A row without one counts as 0 — this card only adds.
// ---------------------------------------------------------------------------

export type BankRateDifference = { totalUsd: string; counterUsd: string; paymentsUsd: string };

const ZERO = new Prisma.Decimal(0);
const str = (value: Prisma.Decimal | null) => (value ?? ZERO).toDecimalPlaces(2).toString();

export async function runBankRateDifference(period: ResolvedPeriod): Promise<BankRateDifference> {
  await enforce("reports:sales");

  const [counter] = await prisma.$queryRaw<{ total: Prisma.Decimal | null }[]>`
    SELECT SUM(
      CASE WHEN i."type" = 'CREDIT_NOTE' THEN -1 ELSE 1 END * COALESCE(i."bankRateDiffUsd", 0)
    ) AS total
    FROM "Invoice" i
    WHERE i."direction" = 'SALE'
      AND i."status" IN ('VALIDATED', 'PARTIALLY_PAID', 'PAID')
      AND i."date" >= ${period.from}
      AND i."date" <  ${period.to}
  `;

  const [payments] = await prisma.$queryRaw<{ total: Prisma.Decimal | null }[]>`
    SELECT SUM(COALESCE(a."bankRateDiffUsd", 0)) AS total
    FROM "PaymentAllocation" a
    JOIN "Invoice" i ON i."id" = a."invoiceId"
    JOIN "AccountTransaction" t ON t."id" = a."cashTxnId"
    WHERE i."direction" = 'SALE'
      AND i."status" IN ('VALIDATED', 'PARTIALLY_PAID', 'PAID')
      AND t."valueDate" >= ${period.from}
      AND t."valueDate" <  ${period.to}
  `;

  const counterUsd = counter?.total ?? ZERO;
  const paymentsUsd = payments?.total ?? ZERO;
  return {
    counterUsd: str(counterUsd),
    paymentsUsd: str(paymentsUsd),
    totalUsd: str(counterUsd.plus(paymentsUsd)),
  };
}
