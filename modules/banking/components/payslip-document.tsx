import {
  DocumentMeta as Meta,
  DocumentSheet,
  type DocumentOrg,
} from "@/components/document/document-sheet";
import { DocumentFooter } from "@/components/document/document-footer";
import { DocumentHeader } from "@/components/document/document-header";
import { SignatureBlock } from "@/components/document/signature-block";
import { TotalsBlock } from "@/components/document/totals-block";
import { formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { PrintablePayslip } from "../service";

/**
 * The payslip (قسيمة راتب). A5 — it is a half-sheet handed over with the cash.
 *
 * The deduction is the reason this document exists on paper. Gross less
 * advances recovered is what the employee is handed, and the balance still owed
 * on earlier advances is printed underneath: without it, "why is my salary
 * short" has no answer on the page and becomes a conversation.
 *
 * The employee signs. That signature is the receipt for cash that left the
 * drawer, which is why the block is here and not optional.
 */
export function PayslipDocument({
  doc,
  org,
  locale,
  dict,
}: {
  doc: PrintablePayslip;
  org: DocumentOrg | null;
  locale: Locale;
  dict: Dictionary;
}) {
  const t = dict.banking.payslipDoc;
  const money = (v: string) => formatMoney(Number(v), doc.currency, locale);
  const date = (d: Date) =>
    new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { dateStyle: "medium" }).format(d);

  return (
    <DocumentSheet size="A5">
      <DocumentHeader
        org={org}
        title={t.title}
        reference={doc.ref}
        subtitle={doc.period}
        taxIdLabel={dict.invoices.print.taxId}
        locale={locale}
      />

      <section className="flex justify-between gap-6 py-4">
        <div>
          <p className="mb-1 text-[8pt] font-semibold uppercase tracking-wider text-neutral-500">
            {t.employee}
          </p>
          <p className="text-[11pt] font-semibold">{doc.employee.name}</p>
          {doc.employee.nameEn && <p className="text-[9pt]">{doc.employee.nameEn}</p>}
          <p className="font-mono text-[9pt] text-neutral-600">{doc.employee.ref}</p>
        </div>
        <table className="h-fit shrink-0 text-[9pt]">
          <tbody>
            <Meta label={t.period} value={doc.period} />
            <Meta label={t.status} value={dict.banking.payslip.status[doc.status]} />
          </tbody>
        </table>
      </section>

      <TotalsBlock
        width="100%"
        rows={[
          { label: t.gross, value: money(doc.grossSalary) },
          Number(doc.advanceDeducted) > 0 && {
            label: t.advanceDeducted,
            value: `−${money(doc.advanceDeducted)}`,
          },
          { label: t.netPayable, value: money(doc.netPayable), strong: true },
          { label: t.paid, value: money(doc.paidAmount) },
        ]}
      />

      {/* Only worth printing when there is a balance — a zero line invites the
          reader to wonder what it means. */}
      {Number(doc.advanceOutstanding) > 0 && (
        <p className="pt-2 text-[8.5pt] text-neutral-700">
          {t.advanceOutstanding}: <span className="tabular-nums">{money(doc.advanceOutstanding)}</span>
        </p>
      )}

      {doc.payments.length > 0 && (
        <section className="pt-4">
          <p className="mb-1 text-[8pt] font-semibold uppercase tracking-wider text-neutral-500">
            {t.payments}
          </p>
          <table className="doc-table w-full border-collapse text-[9pt]">
            <tbody>
              {doc.payments.map((p) => (
                <tr key={p.id} className="border-b border-neutral-300">
                  <td className="w-[26mm] py-1 whitespace-nowrap">{date(p.date)}</td>
                  <td className="py-1 pe-2 text-neutral-600">{p.account}</td>
                  <td className="py-1 text-end tabular-nums">{money(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {doc.note && (
        <section className="pt-4">
          <p className="text-[8pt] font-semibold uppercase tracking-wider text-neutral-500">
            {t.notes}
          </p>
          <p className="whitespace-pre-wrap text-[9pt]">{doc.note}</p>
        </section>
      )}

      <SignatureBlock
        org={org}
        compact
        labels={[t.employeeSignature, t.paidBy]}
        stampLabel={t.stamp}
      />
      <DocumentFooter org={org} />
    </DocumentSheet>
  );
}
