import { notFound } from "next/navigation";
import { guardPage } from "@/lib/rbac/guard";
import { OrderDocument } from "@/modules/invoices/components/order-document";
import { getPrintableOrder } from "@/modules/invoices/queries";
import { PrintRoute } from "@/components/print/print-route";
import { invoiceColumns } from "@/modules/invoices/components/print-columns";

type Query = Record<string, string | string[] | undefined>;

/**
 * The printable order — one route for both directions, because the paper is the
 * same document with the parties swapped. The back-link is not: a purchase
 * order and a sales order live under different sections of the app.
 *
 * So a PURCHASE order prints from `/invoices/orders/<id>/print`, even though it
 * is reached from `/invoices/purchases/orders/<id>`. That mismatch is
 * deliberate, not a stale link: direction is a property of the row, and the
 * route reads it from there. Mirroring the app's URL tree here would mean two
 * routes rendering the same component and a second place to forget.
 */
export default async function OrderPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Query>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const data = await getPrintableOrder(id);
  if (!data) notFound();
  const isPurchase = data.direction === "PURCHASE";

  return (
    <PrintRoute
      type="order"
      searchParams={await searchParams}
      backHref={isPurchase ? `/invoices/purchases/orders/${id}` : `/invoices/orders/${id}`}
      heading={(dict) =>
        `${isPurchase ? dict.invoices.orderDoc.titlePurchase : dict.invoices.orderDoc.titleSale} ${data.doc.ref}`
      }
      fileName={data.doc.ref}
      available={invoiceColumns(data.doc.lines)}
      render={({ view, locale, calendar, dict, terms, stamp }) => (
        <OrderDocument
          doc={data.doc}
          org={data.org}
          isPurchase={isPurchase}
          locale={locale}
          calendar={calendar}
          dict={dict}
          print={{ view, terms, stamp }}
        />
      )}
    />
  );
}
