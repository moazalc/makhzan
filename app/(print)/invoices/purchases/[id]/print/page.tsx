import { notFound } from "next/navigation";
import { guardPage } from "@/lib/rbac/guard";
import { getPrintableInvoice } from "@/modules/invoices/queries";
import { InvoiceDocument } from "@/modules/invoices/components/invoice-document";
import { PrintRoute } from "@/components/print/print-route";
import { invoiceColumns } from "@/modules/invoices/components/print-columns";

type Query = Record<string, string | string[] | undefined>;

// Printable vendor bill. Useful as a file copy of a bill we recorded (the
// vendor's own paperwork is the original — hence the vendor reference, not a
// number of ours, in the headline).
export default async function VendorInvoicePrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Query>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const data = await getPrintableInvoice(id);
  if (!data || data.invoice.direction !== "PURCHASE") notFound();
  const { invoice } = data;
  const number = invoice.vendorRef ?? invoice.ref;

  return (
    <PrintRoute
      type="invoice"
      searchParams={await searchParams}
      backHref={`/invoices/purchases/${id}`}
      heading={(dict) =>
        `${invoice.type === "CREDIT_NOTE" ? dict.invoices.creditNote.titlePurchase : dict.invoices.print.titleVendor} ${number}`
      }
      fileName={number}
      available={invoiceColumns(invoice.lines)}
      render={({ view, locale, calendar, dict, terms, stamp }) => (
        <InvoiceDocument
          invoice={invoice}
          org={data.org}
          customer={invoice.customer}
          locale={locale}
          calendar={calendar}
          dict={dict}
          print={{ view, terms, stamp }}
        />
      )}
    />
  );
}
