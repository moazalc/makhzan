import { notFound } from "next/navigation";
import { DocumentToolbar } from "@/components/document/document-toolbar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getLocale } from "@/lib/i18n/locale";
import { documentCalendar } from "@/lib/preferences";
import { guardPage } from "@/lib/rbac/guard";
import { PayslipDocument } from "@/modules/banking/components/payslip-document";
import { getPrintablePayslip } from "@/modules/banking/queries";

// The printable payslip. Guarded on `banking:read` like every other payroll
// screen — payroll has no permission of its own, it is part of the money module.
export default async function PayslipPrintPage({ params }: { params: Promise<{ id: string }> }) {
  await guardPage("banking:read");
  const { id } = await params;
  const data = await getPrintablePayslip(id);
  if (!data) notFound();

  const locale = await getLocale();

  const calendar = await documentCalendar();
  const dict = await getDictionary(locale);

  return (
    <>
      <DocumentToolbar
        size="A5"
        backHref={`/banking/payslips/${id}`}
        labels={{ back: dict.banking.voucher.back, print: dict.banking.voucher.print }}
      />
      <PayslipDocument doc={data.doc} org={data.org} locale={locale} calendar={calendar} dict={dict} />
    </>
  );
}
