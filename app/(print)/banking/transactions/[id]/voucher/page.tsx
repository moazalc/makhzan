import { notFound } from "next/navigation";
import { DocumentToolbar } from "@/components/document/document-toolbar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getLocale } from "@/lib/i18n/locale";
import { documentCalendar } from "@/lib/preferences";
import { guardPage } from "@/lib/rbac/guard";
import { VoucherDocument } from "@/modules/banking/components/voucher-document";
import { getPrintableVoucher } from "@/modules/banking/queries";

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
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("banking:read");
  const { id } = await params;
  const data = await getPrintableVoucher(id);
  if (!data) notFound();

  const locale = await getLocale();

  const calendar = await documentCalendar();
  const dict = await getDictionary(locale);
  // The account id rides in on the query string when the link was clicked from
  // an account's ledger, so Back returns to that tab rather than the index.
  const from = (await searchParams).from;
  const backHref = typeof from === "string" ? `/banking/${from}` : "/banking";

  return (
    <>
      <DocumentToolbar
        size="A5"
        backHref={backHref}
        labels={{ back: dict.banking.voucher.back, print: dict.banking.voucher.print }}
      />
      <VoucherDocument voucher={data.voucher} org={data.org} locale={locale} calendar={calendar} dict={dict} />
    </>
  );
}
