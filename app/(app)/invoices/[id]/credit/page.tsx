import { perMainOf } from "@/modules/invoices/money-view";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getInvoiceById,
  getCreditables,
  getPaymentAccounts,
  getReturnContextFor,
  getWarehouseStockForProducts,
} from "@/modules/invoices/queries";
import { ReturnBuilder } from "@/modules/invoices/components/return-builder";
import { Page } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

// Raise a credit note against a customer invoice.
export default async function CreditCustomerInvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  // It posts on confirm, so it takes both rights — see createReturn.
  await guardPage("invoices:read", "invoices:create", "invoices:validate");
  const { id } = await params;
  const invoice = await getInvoiceById(id);
  if (!invoice || invoice.direction !== "SALE") notFound();
  // Only a posted, non-void ordinary invoice has anything to reverse.
  if (invoice.type !== "INVOICE" || invoice.status === "DRAFT" || invoice.status === "CANCELLED") {
    redirect(`/invoices/${id}`);
  }

  const lines = await getCreditables(id);
  if (lines.every((l) => Number(l.remaining) <= 0)) redirect(`/invoices/${id}`);

  const { warehouses } = await getWarehouseStockForProducts(
    lines.map((l) => l.productId).filter((p): p is string => !!p),
  );

  const [context, accounts] = await Promise.all([
    getReturnContextFor(id),
    getPaymentAccounts(invoice.currency),
  ]);

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.invoices.creditNote;

  return (
    <Page width="full">

      <ReturnBuilder
        heading={{
          title: t.title,
          // The phrase runs INTO the reference ("Credit part or all of
          // INV-2026-0003"), so only the party name is separated off — both
          // dictionaries write this subtitle as a sentence expecting the
          // document to follow it.
          subtitle: `${t.subtitle} ${invoice.number ?? invoice.ref} · ${invoice.customer.name}`,
        }}
        invoiceId={invoice.id}
        invoiceDate={invoice.date.toISOString().slice(0, 10)}
        direction="SALE"
        currency={invoice.currency}
        perMain={Number(perMainOf(invoice)) || null}
        docDiscountPct={invoice.discountPct.toString()}
        lines={lines}
        warehouses={warehouses}
        accounts={accounts}
        context={context}
      />
    </Page>
  );
}
