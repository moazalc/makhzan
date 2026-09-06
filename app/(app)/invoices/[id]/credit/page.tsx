import { notFound, redirect } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getInvoiceById,
  getCreditables,
  getWarehouseStockForProducts,
} from "@/modules/invoices/queries";
import { CreditNoteBuilder } from "@/modules/invoices/components/credit-note-builder";
import { Page } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

// Raise a credit note against a customer invoice.
export default async function CreditCustomerInvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read", "invoices:create");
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

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.invoices.creditNote;

  return (
    <Page width="full">

      <CreditNoteBuilder
        heading={{
          title: t.title,
          // The phrase runs INTO the reference ("Credit part or all of
          // INV-2026-0003"), so only the party name is separated off — both
          // dictionaries write this subtitle as a sentence expecting the
          // document to follow it.
          subtitle: `${t.subtitle} ${invoice.number ?? invoice.ref} · ${invoice.customer.name}`,
        }}
        invoiceId={invoice.id}
        direction="SALE"
        currency={invoice.currency}
        lines={lines}
        warehouses={warehouses}
      />
    </Page>
  );
}
