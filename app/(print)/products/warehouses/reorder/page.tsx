import { DocumentToolbar } from "@/components/document/document-toolbar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getLocale } from "@/lib/i18n/locale";
import { documentCalendar } from "@/lib/preferences";
import { guardPage } from "@/lib/rbac/guard";
import { ReorderReportDocument } from "@/modules/warehouses/components/stock-report-document";
import { getPrintableReorderReport } from "@/modules/warehouses/queries";

// The low-stock / reorder report — the dashboard widget, complete and on paper.
export default async function ReorderReportPrintPage() {
  await guardPage("stock:read");
  const data = await getPrintableReorderReport();

  const locale = await getLocale();

  const calendar = await documentCalendar();
  const dict = await getDictionary(locale);

  return (
    <>
      <DocumentToolbar
        backHref="/products/warehouses"
        labels={{ back: dict.invoices.print.back, print: dict.invoices.print.print }}
      />
      <ReorderReportDocument doc={data.doc} org={data.org} locale={locale} calendar={calendar} dict={dict} />
    </>
  );
}
