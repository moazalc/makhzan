import { notFound } from "next/navigation";
import { guardPage } from "@/lib/rbac/guard";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getPrintableDelivery } from "@/modules/invoices/queries";
import { StockDocument } from "@/modules/invoices/components/stock-document";
import { PrintToolbar } from "@/modules/invoices/components/print-toolbar";

// The إذن تسليم. Back-links to the invoice, since a delivery has no screen of
// its own — it's reached through the invoice it fulfils.
export default async function DeliveryPrintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const data = await getPrintableDelivery(id);
  if (!data) notFound();

  const locale = await getLocale();
  const dict = await getDictionary(locale);

  return (
    <>
      <PrintToolbar backHref={`/invoices/${data.invoiceId}`} />
      <StockDocument doc={data.doc} org={data.org} locale={locale} dict={dict} />
    </>
  );
}
