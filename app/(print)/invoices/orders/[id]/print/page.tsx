import { notFound } from "next/navigation";
import { DocumentToolbar } from "@/components/document/document-toolbar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getLocale } from "@/lib/i18n/locale";
import { documentCalendar } from "@/lib/preferences";
import { guardPage } from "@/lib/rbac/guard";
import { OrderDocument } from "@/modules/invoices/components/order-document";
import { getPrintableOrder } from "@/modules/invoices/queries";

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
export default async function OrderPrintPage({ params }: { params: Promise<{ id: string }> }) {
  await guardPage("invoices:read");
  const { id } = await params;
  const data = await getPrintableOrder(id);
  if (!data) notFound();

  const locale = await getLocale();

  const calendar = await documentCalendar();
  const dict = await getDictionary(locale);
  const isPurchase = data.direction === "PURCHASE";

  return (
    <>
      <DocumentToolbar
        backHref={isPurchase ? `/invoices/purchases/orders/${id}` : `/invoices/orders/${id}`}
        labels={{ back: dict.invoices.print.back, print: dict.invoices.print.print }}
      />
      <OrderDocument
        doc={data.doc}
        org={data.org}
        isPurchase={isPurchase}
        locale={locale}
        calendar={calendar}
        dict={dict}
      />
    </>
  );
}
