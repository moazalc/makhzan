import {
  DocumentMeta as Meta,
  DocumentMetaTable,
  DocumentNote,
  DocumentSheet,
  type DocumentOrg,
} from "@/components/document/document-sheet";
import { DocumentFooter } from "@/components/document/document-footer";
import { DocumentHeader } from "@/components/document/document-header";
import { SignatureBlock } from "@/components/document/signature-block";
import { TotalsBlock } from "@/components/document/totals-block";
import { formatDate, formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { PrintablePayslip } from "../service";
import { defaultPrint, type DocumentPrint } from "@/lib/print/config";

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
  calendar,
  dict,
  print = defaultPrint("payslip"),
}: {
  doc: PrintablePayslip;
  org: DocumentOrg | null;
  locale: Locale;
  calendar: Calendar;
  dict: Dictionary;
  print?: DocumentPrint;
}) {
  const t = dict.banking.payslipDoc;
  const money = (v: string) => formatMoney(Number(v), doc.currency, locale);
  const date = (d: Date) =>
    formatDate(d, { locale, calendar });

  return (
    <DocumentSheet size={print.view.paper} stamp={print.stamp}>
      <DocumentHeader
        org={org}
        title={t.title}
        reference={doc.ref}
        subtitle={doc.period}
        taxIdLabel={dict.invoices.print.taxId}
        locale={locale}
      />

      <section className="flex justify-between gap-6 py-4">
        <div className="min-w-0">
          <p className="doc-label mb-1">{t.employee}</p>
          <p className="doc-lead">
            <bdi>{doc.employee.name}</bdi>
          </p>
          {doc.employee.nameEn && (
            <p className="text-[9pt]">
              <bdi>{doc.employee.nameEn}</bdi>
            </p>
          )}
          <p className="doc-code text-neutral-600">{doc.employee.ref}</p>
        </div>
        <DocumentMetaTable>
          <Meta label={t.period} value={doc.period} />
          <Meta label={t.status} value={dict.banking.payslip.status[doc.status]} />
        </DocumentMetaTable>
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
        <p className="doc-muted pt-2">
          {t.advanceOutstanding}:{" "}
          <span className="tabular-nums">{money(doc.advanceOutstanding)}</span>
        </p>
      )}

      {doc.payments.length > 0 && (
        <section className="pt-3.5">
          <p className="doc-label mb-1">{t.payments}</p>
          <table className="doc-table text-[9pt]">
            <tbody>
              {doc.payments.map((p) => (
                <tr key={p.id}>
                  <td className="w-[26mm] whitespace-nowrap">{date(p.date)}</td>
                  <td className="text-neutral-600">
                    <bdi>{p.account}</bdi>
                  </td>
                  <td className="num">{money(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {print.view.notes && doc.note && <DocumentNote label={t.notes}>{doc.note}</DocumentNote>}

      <SignatureBlock
        org={org}
        compact={print.view.paper === "A5"}
        labels={[t.employeeSignature, t.paidBy]}
        stampLabel={t.stamp}
      />
      <DocumentFooter org={org} />
    </DocumentSheet>
  );
}
