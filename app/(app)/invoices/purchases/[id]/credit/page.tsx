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

// Record a credit note the VENDOR issued us — goods sent back, or an overcharge
// they've agreed to knock off. Same builder, mirrored direction.
export default async function CreditVendorInvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read", "invoices:create");
  const { id } = await params;
  const invoice = await getInvoiceById(id);
  if (!invoice || invoice.direction !== "PURCHASE") notFound();
  if (invoice.type !== "INVOICE" || invoice.status === "DRAFT" || invoice.status === "CANCELLED") {
    redirect(`/invoices/purchases/${id}`);
  }

  const lines = await getCreditables(id);
  if (lines.every((l) => Number(l.remaining) <= 0)) redirect(`/invoices/purchases/${id}`);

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
          title: t.titlePurchase,
          // Same shape as the sale side: the phrase leads into the vendor's
          // own reference, then the vendor is named after a separator.
          subtitle: `${t.subtitlePurchase} ${invoice.vendorRef ?? invoice.ref} · ${invoice.customer.name}`,
        }}
        invoiceId={invoice.id}
        direction="PURCHASE"
        currency={invoice.currency}
        lines={lines}
        warehouses={warehouses}
      />
    </Page>
  );
}
