import { notFound } from "next/navigation";
import { guardPage } from "@/lib/rbac/guard";
import { getPrintableInvoice } from "@/modules/invoices/queries";
import { InvoiceDocument } from "@/modules/invoices/components/invoice-document";
import { PrintRoute } from "@/components/print/print-route";
import { invoiceColumns } from "@/modules/invoices/components/print-columns";

type Query = Record<string, string | string[] | undefined>;

// Printable customer invoice. The vendor-bill page renders the same document
// with the same component; only the direction guard and back-link differ.
export default async function InvoicePrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Query>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const data = await getPrintableInvoice(id);
  if (!data || data.invoice.direction !== "SALE") notFound();
  const { invoice } = data;
  const number = invoice.number ?? invoice.ref;

  return (
    <PrintRoute
      type="invoice"
      searchParams={await searchParams}
      backHref={`/invoices/${id}`}
      heading={(dict) =>
        `${invoice.type === "CREDIT_NOTE" ? dict.invoices.creditNote.title : dict.invoices.print.titleSale} ${number}`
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
