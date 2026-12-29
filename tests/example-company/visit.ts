import { prisma } from "@/lib/prisma";
import { visitCompany } from "../helpers/every-page";
import type { Company } from "./build";

const idsOf = async (rows: Promise<{ id: string }[]>) => (await rows).map((r) => r.id);

/** Points the page opener at the example company: every row it has, on every page that takes one. */
export async function visitExampleCompany(c: Company) {
  const oldest = { orderBy: { createdAt: "asc" } } as const;
  const ids = {
    "/banking/[id]": await idsOf(prisma.bankAccount.findMany(oldest)),
    "/banking/employees/[id]": [c.khaled.id],
    "/banking/expenses/[id]": [c.rent.id],
    "/banking/loans/[id]": [c.loan.id],
    "/banking/transfers/[id]": await idsOf(prisma.accountTransfer.findMany(oldest)),
    "/banking/payslips/[id]": [c.payslip.id],
    "/banking/settlements/[id]": [c.settlement.id],
    "/banking/transactions/[id]": await idsOf(prisma.accountTransaction.findMany(oldest)),
    "/invoices/[id]": await idsOf(prisma.invoice.findMany({ where: { direction: "SALE" }, ...oldest })),
    "/invoices/orders/[id]": await idsOf(prisma.order.findMany({ where: { direction: "SALE" }, ...oldest })),
    "/invoices/deliveries/[id]": await idsOf(prisma.delivery.findMany(oldest)),
    "/invoices/purchases/[id]": await idsOf(prisma.invoice.findMany({ where: { direction: "PURCHASE" }, ...oldest })),
    "/invoices/purchases/landed-costs/[id]": [c.costs.freight.id, c.costs.customs.id],
    "/invoices/purchases/orders/[id]": [c.buy1.order.id, c.buy2.order.id],
    "/invoices/purchases/receipts/[id]": await idsOf(prisma.receipt.findMany(oldest)),
    "/products/[id]": [c.products.filter.id, c.products.pad.id],
    "/products/warehouses/[id]": [c.warehouses.shelf.id, c.warehouses.shop.id],
    "/products/warehouses/transfers/[id]": [c.stockMove.id],
    "/third-parties/[id]": Object.values(c.parties).map((p) => p.id),
    "/books/accounts/[id]": await idsOf(prisma.ledgerAccount.findMany({ orderBy: { code: "asc" } })),
    "/books/journal/[id]": await idsOf(prisma.journalEntry.findMany({ orderBy: { number: "asc" } })),
  };
  visitCompany({ viewer: c.viewer, ids, costId: c.costs.freight.id, billId: c.buy1.bill.id });
  return ids;
}
