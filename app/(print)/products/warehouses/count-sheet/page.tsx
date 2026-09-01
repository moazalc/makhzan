import { DocumentToolbar } from "@/components/document/document-toolbar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getLocale } from "@/lib/i18n/locale";
import { documentCalendar } from "@/lib/preferences";
import { guardPage } from "@/lib/rbac/guard";
import { CountSheetDocument } from "@/modules/warehouses/components/stock-report-document";
import { getPrintableCountSheet } from "@/modules/warehouses/queries";

/**
 * The physical count sheet. Not `[id]`-shaped, because the report is legitimate
 * for one warehouse OR for all of them, and a route that demanded an id would
 * have to invent a sentinel for "everywhere".
 *
 * `?system=1` prints the on-hand column. It is a query flag rather than the
 * default for the reason in the document itself: the number anchors the counter.
 *
 * NOTE the sibling `app/(app)/products/warehouses/[id]`: a static segment beats
 * a dynamic one in the App Router, so `count-sheet` and `reorder` resolve here
 * and not as warehouse ids. That is correct today and stays correct as long as
 * no warehouse is ever given one of those two literal ids — warehouse ids are
 * cuids, so this is safe, but the coupling is silent and worth knowing about.
 */
export default async function CountSheetPrintPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("stock:read");
  const query = await searchParams;
  const warehouseId = typeof query.warehouse === "string" ? query.warehouse : undefined;
  const data = await getPrintableCountSheet(warehouseId);

  const locale = await getLocale();

  const calendar = await documentCalendar();
  const dict = await getDictionary(locale);

  return (
    <>
      <DocumentToolbar
        backHref={warehouseId ? `/products/warehouses/${warehouseId}` : "/products/warehouses"}
        labels={{ back: dict.invoices.print.back, print: dict.invoices.print.print }}
      />
      <CountSheetDocument
        doc={data.doc}
        org={data.org}
        showOnHand={query.system === "1"}
        locale={locale}
        calendar={calendar}
        dict={dict}
      />
    </>
  );
}
