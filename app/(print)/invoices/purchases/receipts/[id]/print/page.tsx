import { notFound } from "next/navigation";
import { guardPage } from "@/lib/rbac/guard";
import { getPrintableReceipt } from "@/modules/invoices/queries";
import { StockDocument } from "@/modules/invoices/components/stock-document";
import { PrintRoute } from "@/components/print/print-route";
import { stockColumns } from "@/modules/invoices/components/print-columns";

type Query = Record<string, string | string[] | undefined>;

// The goods receipt note — the inbound mirror of the delivery note, rendered by
// the same component.
export default async function ReceiptPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Query>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const data = await getPrintableReceipt(id);
  if (!data) notFound();

  return (
    <PrintRoute
      type="receipt"
      searchParams={await searchParams}
      backHref={`/invoices/purchases/receipts/${id}`}
      heading={(dict) => `${dict.invoices.stockDoc.titleReceipt} ${data.doc.ref}`}
      fileName={data.doc.ref}
      available={stockColumns(data.doc.lines)}
      render={({ view, locale, calendar, dict, stamp }) => (
        <StockDocument
          doc={data.doc}
          org={data.org}
          locale={locale}
          calendar={calendar}
          dict={dict}
          print={{ view, stamp }}
        />
      )}
    />
  );
}
