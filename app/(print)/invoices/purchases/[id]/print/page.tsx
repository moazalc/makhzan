import { notFound } from "next/navigation";
import { guardPage } from "@/lib/rbac/guard";
import { getLocale } from "@/lib/i18n/locale";
import { documentCalendar } from "@/lib/preferences";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getPrintableInvoice } from "@/modules/invoices/queries";
import { InvoiceDocument } from "@/modules/invoices/components/invoice-document";
import { DocumentToolbar } from "@/components/document/document-toolbar";

// Printable vendor bill. Useful as a file copy of a bill we recorded (the
// vendor's own paperwork is the original — hence the vendor reference, not a
// number of ours, in the headline).
export default async function VendorInvoicePrintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const data = await getPrintableInvoice(id);
  if (!data || data.invoice.direction !== "PURCHASE") notFound();

  const locale = await getLocale();

  const calendar = await documentCalendar();
  const dict = await getDictionary(locale);

  return (
    <>
      <DocumentToolbar
        backHref={`/invoices/purchases/${id}`}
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
