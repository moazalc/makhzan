import { guardPage } from "@/lib/rbac/guard";
import { CountSheetDocument } from "@/modules/warehouses/components/stock-report-document";
import { getPrintableCountSheet } from "@/modules/warehouses/queries";
import { PrintRoute } from "@/components/print/print-route";

type Query = Record<string, string | string[] | undefined>;

/**
 * The physical count sheet. Not `[id]`-shaped, because the report is legitimate
 * for one warehouse OR for all of them, and a route that demanded an id would
 * have to invent a sentinel for "everywhere".
 *
 * The system quantity is a print-screen column that starts unticked, for the
 * reason in the document itself: the number anchors the counter.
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
  searchParams: Promise<Query>;
}) {
  await guardPage("stock:read");
  const query = await searchParams;
  const warehouseId = typeof query.warehouse === "string" ? query.warehouse : undefined;
  const data = await getPrintableCountSheet(warehouseId);

  return (
    <PrintRoute
      type="countSheet"
      searchParams={query}
      backHref={warehouseId ? `/products/warehouses/${warehouseId}` : "/products/warehouses"}
      heading={(dict) =>
        `${dict.warehouses.countSheet.title} · ${data.doc.warehouse?.name ?? dict.warehouses.countSheet.allWarehouses}`
      }
      fileName={`count-sheet${data.doc.warehouse?.ref ? `-${data.doc.warehouse.ref}` : ""}`}
      render={({ view, locale, calendar, dict, stamp }) => (
        <CountSheetDocument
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
