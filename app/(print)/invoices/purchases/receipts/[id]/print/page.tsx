import { notFound } from "next/navigation";
import { guardPage } from "@/lib/rbac/guard";
import { getLocale } from "@/lib/i18n/locale";
import { documentCalendar } from "@/lib/preferences";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getPrintableReceipt } from "@/modules/invoices/queries";
import { StockDocument } from "@/modules/invoices/components/stock-document";
import { DocumentToolbar } from "@/components/document/document-toolbar";

// The goods receipt note — the inbound mirror of the delivery note, rendered by
// the same component.
export default async function ReceiptPrintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const data = await getPrintableReceipt(id);
  if (!data) notFound();

  const locale = await getLocale();

  const calendar = await documentCalendar();
  const dict = await getDictionary(locale);

  return (
    <>
      <DocumentToolbar
        backHref={`/invoices/purchases/receipts/${id}`}
        labels={{ back: dict.invoices.print.back, print: dict.invoices.print.print }}
      />
      <StockDocument doc={data.doc} org={data.org} locale={locale} calendar={calendar} dict={dict} />
    </>
  );
}
