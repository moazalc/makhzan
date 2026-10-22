import { notFound } from "next/navigation";
import { guardPage } from "@/lib/rbac/guard";
import { getPrintableTransfer } from "@/modules/warehouses/queries";
import { TransferDocument } from "@/modules/warehouses/components/transfer-document";
import { PrintRoute } from "@/components/print/print-route";
import { stockColumns } from "@/modules/invoices/components/print-columns";

type Query = Record<string, string | string[] | undefined>;

// The إذن تحويل مخزني. A transfer has no screen of its own, so this is where its
// ref links to; Back goes to the receiving warehouse's movements, where the
// transfer builder lands.
export default async function TransferPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Query>;
}) {
  await guardPage("stock:read");
  const { id } = await params;
  const data = await getPrintableTransfer(id);
  if (!data) notFound();

  return (
    <PrintRoute
      type="transfer"
      searchParams={await searchParams}
      backHref={`/products/warehouses/${data.doc.to.id}?tab=movements`}
      heading={(dict) => `${dict.warehouses.transferDoc.title} ${data.doc.ref}`}
      fileName={data.doc.ref}
      available={stockColumns(data.doc.lines)}
      render={({ view, locale, calendar, dict, stamp }) => (
        <TransferDocument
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
