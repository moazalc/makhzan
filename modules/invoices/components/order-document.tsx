import {
  DocumentMeta as Meta,
  DocumentSheet,
  PartyBlock,
  type DocumentOrg,
} from "@/components/document/document-sheet";
import { DocumentFooter } from "@/components/document/document-footer";
import { DocumentHeader } from "@/components/document/document-header";
import { SignatureBlock } from "@/components/document/signature-block";
import { TotalsBlock } from "@/components/document/totals-block";
import { formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { PrintableOrder } from "../service";

/**
 * The order, on paper — a purchase order sent TO a vendor, or a sales order
 * (quotation/proforma) sent to a customer.
 *
 * Unlike the invoice this document is an INSTRUCTION, not a demand for money,
 * which is why it carries a signature block and no payment lines: what the
 * recipient does with it is supply the goods, and what we need back is somebody
 * having authorised it. A PO nobody signed is the classic "who ordered this?"
 * argument three weeks later.
 *
 * Every total arrives pre-computed from `getOrderForPrint` — an Order stores no
 * totals at all, and re-deriving them here would be a second implementation of
 * `lineAmounts` free to drift from the one that costs the goods.
 */
export function OrderDocument({
  doc,
  org,
  isPurchase,
  locale,
  dict,
}: {
  doc: PrintableOrder;
  org: DocumentOrg | null;
  isPurchase: boolean;
  locale: Locale;
  dict: Dictionary;
}) {
  const t = dict.invoices.orderDoc;
  const ti = dict.invoices.print;
  const n = (v: string) => Number(v);
  const money = (v: string) => formatMoney(n(v), doc.currency, locale);
  const date = (d: Date) =>
    new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { dateStyle: "medium" }).format(d);

  const anyTax = doc.lines.some((l) => n(l.taxRate) > 0);
  const anyDiscount = doc.lines.some((l) => n(l.discountPct) > 0);
  const docDiscountPct = n(doc.discountPct);

  return (
    <DocumentSheet flow>
      <DocumentHeader
        org={org}
        title={isPurchase ? t.titlePurchase : t.titleSale}
        reference={doc.ref}
        badge={
          // The same guard the invoice makes: a draft must never be mistaken
          // for a commitment somebody can ship against.
          doc.status === "DRAFT" ? (
            <p className="mt-1 inline-block border border-black px-2 py-0.5 text-[9pt] font-semibold uppercase">
              {ti.draft}
            </p>
          ) : undefined
        }
        taxIdLabel={ti.taxId}
        locale={locale}
      />

      <section className="flex justify-between gap-8 py-5">
        <PartyBlock
          label={isPurchase ? t.supplier : t.customer}
          name={doc.party.name}
          code={doc.party.code}
          party={doc.party}
          locale={locale}
        />
        <table className="h-fit shrink-0 text-[9pt]">
          <tbody>
            <Meta label={ti.date} value={date(doc.date)} />
            <Meta label={ti.currency} value={doc.currency} />
          </tbody>
        </table>
      </section>

      <table className="doc-table w-full border-collapse text-[9.5pt]">
        <thead>
          <tr className="border-y border-black text-[8pt] uppercase tracking-wider">
            <th className="w-[24mm] py-1.5 text-start font-semibold">{t.cols.code}</th>
            <th className="py-1.5 text-start font-semibold">{ti.cols.description}</th>
            <th className="w-[14mm] py-1.5 text-end font-semibold">{ti.cols.qty}</th>
            <th className="w-[24mm] py-1.5 text-end font-semibold">{ti.cols.unitPrice}</th>
            {anyDiscount && (
              <th className="w-[14mm] py-1.5 text-end font-semibold">{ti.cols.discount}</th>
            )}
            {anyTax && <th className="w-[14mm] py-1.5 text-end font-semibold">{ti.cols.tax}</th>}
            <th className="w-[26mm] py-1.5 text-end font-semibold">{ti.cols.amount}</th>
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((l) => (
            <tr key={l.id} className="border-b border-neutral-300">
              <td className="py-1.5 pe-2 align-top font-mono text-[8.5pt]">{l.productRef ?? "—"}</td>
              <td className="py-1.5 pe-2 align-top">{l.description}</td>
              <td className="py-1.5 text-end align-top tabular-nums">{n(l.quantity)}</td>
              <td className="py-1.5 text-end align-top tabular-nums">{money(l.unitPrice)}</td>
              {anyDiscount && (
                <td className="py-1.5 text-end align-top tabular-nums">
                  {n(l.discountPct) ? `${n(l.discountPct)}%` : "—"}
                </td>
              )}
              {anyTax && (
                <td className="py-1.5 text-end align-top tabular-nums">
                  {n(l.taxRate) ? `${n(l.taxRate)}%` : "—"}
                </td>
              )}
              <td className="py-1.5 text-end align-top tabular-nums">{money(l.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <TotalsBlock
        rows={[
          docDiscountPct > 0 && { label: ti.linesTotal, value: money(doc.grossBeforeDiscount) },
          docDiscountPct > 0 && {
            label: `${ti.discount} (${docDiscountPct}%)`,
            value: `−${money(String(n(doc.grossBeforeDiscount) - n(doc.subtotal)))}`,
          },
          { label: ti.subtotal, value: money(doc.subtotal) },
          n(doc.taxTotal) > 0 && { label: ti.tax, value: money(doc.taxTotal) },
          { label: ti.total, value: money(doc.total), strong: true },
        ]}
      />

      {doc.note && (
        <section className="mt-6 break-inside-avoid">
          <p className="text-[8pt] font-semibold uppercase tracking-wider text-neutral-500">
            {ti.notes}
          </p>
          <p className="whitespace-pre-wrap text-[9pt]">{doc.note}</p>
        </section>
      )}

      <SignatureBlock org={org} labels={[t.preparedBy, t.approvedBy]} stampLabel={t.stamp} />
      <DocumentFooter org={org} />
    </DocumentSheet>
  );
}
