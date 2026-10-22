import { notFound } from "next/navigation";
import { guardPage } from "@/lib/rbac/guard";
import { VoucherDocument } from "@/modules/banking/components/voucher-document";
import { getPrintableVoucher } from "@/modules/banking/queries";
import { PrintRoute } from "@/components/print/print-route";

type Query = Record<string, string | string[] | undefined>;

/**
 * The printable cash voucher, keyed on the LEDGER ROW rather than on any one
 * module's idea of a payment — so the same route prints an invoice payment, an
 * expense, a salary and a manual adjustment.
 *
 * `backHref` goes to the account the money moved on, which is the screen the
 * transaction is actually reachable from; a transaction has no page of its own.
 */
export default async function VoucherPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Query>;
}) {
  await guardPage("banking:read");
  const { id } = await params;
  const data = await getPrintableVoucher(id);
  if (!data) notFound();
  const query = await searchParams;
  // The account id rides in on the query string when the link was clicked from
  // an account's ledger, so Back returns to that tab rather than the index.
  const from = query.from;
  const backHref = typeof from === "string" ? `/banking/${from}` : "/banking";
  const isIn = data.voucher.direction === "IN";

  return (
    <PrintRoute
      type="voucher"
      searchParams={query}
      backHref={backHref}
      heading={(dict) =>
        `${isIn ? dict.banking.voucher.titleIn : dict.banking.voucher.titleOut} ${data.voucher.ref ?? ""}`.trim()
      }
      fileName={data.voucher.ref ?? "voucher"}
      render={({ view, locale, calendar, dict, stamp }) => (
        <VoucherDocument
          voucher={data.voucher}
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
