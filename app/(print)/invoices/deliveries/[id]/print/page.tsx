import { notFound } from "next/navigation";
import { guardPage } from "@/lib/rbac/guard";
import { getPrintableDelivery } from "@/modules/invoices/queries";
import { StockDocument } from "@/modules/invoices/components/stock-document";
import { PrintRoute } from "@/components/print/print-route";
import { stockColumns } from "@/modules/invoices/components/print-columns";

type Query = Record<string, string | string[] | undefined>;

// The إذن تسليم. Back-links to the invoice, since a delivery has no screen of
// its own — it's reached through the invoice it fulfils.
export default async function DeliveryPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Query>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const data = await getPrintableDelivery(id);
  if (!data) notFound();

  return (
    <PrintRoute
      type="delivery"
      searchParams={await searchParams}
      backHref={`/invoices/${data.invoiceId}`}
      heading={(dict) => `${dict.invoices.stockDoc.titleDelivery} ${data.doc.ref}`}
      fileName={data.doc.ref}
      available={stockColumns(data.doc.lines)}
      render={({ view, locale, calendar, dict, terms, stamp }) => (
        <StockDocument
          doc={data.doc}
          org={data.org}
          locale={locale}
          calendar={calendar}
          dict={dict}
          print={{ view, terms, stamp }}
        />
      )}
    />
  );
}
