import {
  DocumentMeta as Meta,
  DocumentMetaTable,
  DocumentNote,
  DocumentSheet,
  DocumentTerms,
  PartyBlock,
  type DocumentOrg,
} from "@/components/document/document-sheet";
import { defaultPrint, type DocumentPrint } from "@/lib/print/config";
import { brandOf } from "./print-columns";
import { DocumentFooter } from "@/components/document/document-footer";
import { DocumentHeader } from "@/components/document/document-header";
import { SignatureBlock } from "@/components/document/signature-block";
import { TotalsBlock } from "@/components/document/totals-block";
import { formatDate, formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";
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
  calendar,
  dict,
  print = defaultPrint("order"),
}: {
  doc: PrintableOrder;
  org: DocumentOrg | null;
  isPurchase: boolean;
  locale: Locale;
  calendar: Calendar;
  dict: Dictionary;
  print?: DocumentPrint;
}) {
  const { view } = print;
  const t = dict.invoices.orderDoc;
  const ti = dict.invoices.print;
  const n = (v: string) => Number(v);
  const money = (v: string) => formatMoney(n(v), doc.currency, locale);
  const date = (d: Date) =>
    formatDate(d, { locale, calendar });

  const anyTax = doc.lines.some((l) => n(l.taxRate) > 0) && view.col("tax");
  const anyDiscount = doc.lines.some((l) => n(l.discountPct) > 0) && view.col("discount");
  const showIdx = view.col("idx");
  const showCode = view.col("code");
  const showAlt = view.col("alternativeNumber") && doc.lines.some((l) => l.alternativeNumber);
  const showOem = view.col("oemNumber") && doc.lines.some((l) => l.oemNumber);
  const showBrand = view.col("manufacturer") && doc.lines.some((l) => l.manufacturer);
  const showQty = view.col("qty");
  const showPrice = view.col("unitPrice");
  const showAmount = view.col("amount");
  const columnCount = [showIdx, showCode, true, showAlt, showOem, showBrand, showQty, showPrice, anyDiscount, anyTax, showAmount].filter(Boolean).length;
  const docDiscountPct = n(doc.discountPct);

  return (
    <DocumentSheet flow size={view.paper} stamp={print.stamp}>
      <DocumentHeader
        org={org}
        title={isPurchase ? t.titlePurchase : t.titleSale}
        reference={doc.ref}
        badge={
          // The same guard the invoice makes: a draft must never be mistaken
          // for a commitment somebody can ship against.
          doc.status === "DRAFT" ? <p className="doc-stamp mt-1.5">{ti.draft}</p> : undefined
        }
        taxIdLabel={ti.taxId}
        locale={locale}
      />

      <section className="flex justify-between gap-8 py-4">
        <PartyBlock
          label={isPurchase ? t.supplier : t.customer}
          name={doc.party.name}
          code={doc.party.code}
          party={doc.party}
          locale={locale}
        />
        <DocumentMetaTable>
          <Meta label={ti.date} value={date(doc.date)} />
          <Meta label={ti.currency} value={doc.currency} />
        </DocumentMetaTable>
      </section>

      <table className={`doc-table${columnCount > 7 ? " doc-table-dense" : ""}`}>
        <thead>
          <tr>
            {showIdx && <th className="num w-[8mm]">{dict.printing.cols.idx}</th>}
            {showCode && <th>{t.cols.code}</th>}
            <th className="doc-desc">{ti.cols.description}</th>
            {showAlt && <th>{dict.printing.cols.alternativeNumber}</th>}
            {showOem && <th>{dict.printing.cols.oemNumber}</th>}
            {showBrand && <th>{dict.printing.cols.manufacturer}</th>}
            {showQty && <th className="num w-[16mm]">{ti.cols.qty}</th>}
            {showPrice && <th className="num w-[26mm]">{ti.cols.unitPrice}</th>}
            {anyDiscount && <th className="num w-[15mm]">{ti.cols.discount}</th>}
            {anyTax && <th className="num w-[15mm]">{ti.cols.tax}</th>}
            {showAmount && <th className="num w-[28mm]">{ti.cols.amount}</th>}
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((l, index) => (
            <tr key={l.id}>
              {showIdx && <td className="num text-neutral-500">{index + 1}</td>}
              {showCode && <td className="doc-code">{l.productRef ?? "—"}</td>}
              <td className="doc-desc">
                <bdi>{l.description}</bdi>
              </td>
              {showAlt && <td className="doc-code whitespace-nowrap"><bdi dir="ltr">{l.alternativeNumber ?? "—"}</bdi></td>}
              {showOem && <td className="doc-code whitespace-nowrap"><bdi dir="ltr">{l.oemNumber ?? "—"}</bdi></td>}
              {showBrand && (
                <td className="text-neutral-600">
                  <bdi>{brandOf(l, locale) ?? "—"}</bdi>
                </td>
              )}
              {showQty && <td className="num">{n(l.quantity)}</td>}
              {showPrice && <td className="num">{money(l.unitPrice)}</td>}
              {anyDiscount && (
                <td className="num">{n(l.discountPct) ? `${n(l.discountPct)}%` : "—"}</td>
              )}
              {anyTax && <td className="num">{n(l.taxRate) ? `${n(l.taxRate)}%` : "—"}</td>}
              {showAmount && <td className="num">{money(l.lineTotal)}</td>}
            </tr>
          ))}
        </tbody>
      </table>

      {view.prices && (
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
      )}

      {view.notes && doc.note && <DocumentNote label={ti.notes}>{doc.note}</DocumentNote>}
      {view.terms && <DocumentTerms label={dict.printing.terms} text={print.terms} />}

      {view.signature && (
        <SignatureBlock
          org={org}
          compact={view.paper === "A5"}
          labels={[t.preparedBy, t.approvedBy]}
          stampLabel={t.stamp}
        />
      )}
      <DocumentFooter org={org} />
    </DocumentSheet>
  );
}
