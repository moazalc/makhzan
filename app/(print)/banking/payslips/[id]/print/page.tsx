import { notFound } from "next/navigation";
import { guardPage } from "@/lib/rbac/guard";
import { PayslipDocument } from "@/modules/banking/components/payslip-document";
import { getPrintablePayslip } from "@/modules/banking/queries";
import { PrintRoute } from "@/components/print/print-route";

type Query = Record<string, string | string[] | undefined>;

// The printable payslip. Guarded on `banking:read` like every other payroll
// screen — payroll has no permission of its own, it is part of the money module.
export default async function PayslipPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Query>;
}) {
  await guardPage("banking:read");
  const { id } = await params;
  const data = await getPrintablePayslip(id);
  if (!data) notFound();

  return (
    <PrintRoute
      type="payslip"
      searchParams={await searchParams}
      backHref={`/banking/payslips/${id}`}
      heading={(dict) => `${dict.banking.payslipDoc.title} ${data.doc.ref}`}
      fileName={data.doc.ref}
      render={({ view, locale, calendar, dict, stamp }) => (
        <PayslipDocument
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
