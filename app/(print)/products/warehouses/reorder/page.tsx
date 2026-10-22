import { guardPage } from "@/lib/rbac/guard";
import { ReorderReportDocument } from "@/modules/warehouses/components/stock-report-document";
import { getPrintableReorderReport } from "@/modules/warehouses/queries";
import { PrintRoute } from "@/components/print/print-route";

type Query = Record<string, string | string[] | undefined>;

// The low-stock / reorder report — the dashboard widget, complete and on paper.
export default async function ReorderReportPrintPage({
  searchParams,
}: {
  searchParams: Promise<Query>;
}) {
  await guardPage("stock:read");
  const data = await getPrintableReorderReport();

  return (
    <PrintRoute
      type="reorder"
      searchParams={await searchParams}
      backHref="/products/warehouses"
      heading={(dict) => dict.warehouses.reorderReport.title}
      fileName="reorder"
      render={({ view, locale, calendar, dict, stamp }) => (
        <ReorderReportDocument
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
