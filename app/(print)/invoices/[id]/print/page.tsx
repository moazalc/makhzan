import { notFound } from "next/navigation";
import { guardPage } from "@/lib/rbac/guard";
import { getLocale } from "@/lib/i18n/locale";
import { documentCalendar } from "@/lib/preferences";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getPrintableInvoice } from "@/modules/invoices/queries";
import { InvoiceDocument } from "@/modules/invoices/components/invoice-document";
import { DocumentToolbar } from "@/components/document/document-toolbar";

// Printable customer invoice. The vendor-bill page renders the same document
// with the same component; only the direction guard and back-link differ.
export default async function InvoicePrintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const data = await getPrintableInvoice(id);
  if (!data || data.invoice.direction !== "SALE") notFound();

  const locale = await getLocale();

  const calendar = await documentCalendar();
  const dict = await getDictionary(locale);

  return (
    <>
      <DocumentToolbar
        backHref={`/invoices/${id}`}
        labels={{ back: dict.invoices.print.back, print: dict.invoices.print.print }}
      />
      <InvoiceDocument
        invoice={data.invoice}
        org={data.org}
        customer={data.invoice.customer}
        locale={locale}
        calendar={calendar}
        dict={dict}
      />
    </>
  );
}
