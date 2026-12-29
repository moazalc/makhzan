import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";

type Locked = "Invoice" | "Order" | "Expense" | "Payslip" | "Employee" | "Loan" | "Product" | "ThirdParty";

/**
 * Holds rows until the transaction ends. Call it BEFORE reading what is left on
 * them: otherwise two clicks at once both read the same figure and both use it.
 * Always in id order, so two callers never wait on each other. Rows that merely
 * point at these (a new movement of a product) are not held up.
 */
export async function lockRows(tx: Prisma.TransactionClient, table: Locked, ids: string | string[]) {
  await tx.$queryRaw`
    SELECT "id" FROM ${Prisma.raw(`"${table}"`)}
    WHERE "id" = ANY(${[ids].flat()}) ORDER BY "id" FOR NO KEY UPDATE`;
}
