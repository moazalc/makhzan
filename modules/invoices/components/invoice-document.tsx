import {
  DocumentMeta as Meta,
  DocumentMetaTable,
  DocumentNote,
  DocumentSheet,
  DocumentTerms,
  PartyBlock,
  type DocumentOrg,
} from "@/components/document/document-sheet";
import { SignatureBlock } from "@/components/document/signature-block";
import { defaultPrint, type DocumentPrint } from "@/lib/print/config";
import { brandOf, type LineMarkings } from "./print-columns";
import { TotalsBlock } from "@/components/document/totals-block";
import { DocumentFooter } from "@/components/document/document-footer";
import { DocumentHeader } from "@/components/document/document-header";
import { formatDate, formatMoney } from "@/lib/format";
import { rateLabel } from "@/modules/money/rate-label";
import type { DinarPayment } from "../service/invoice-reads";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";

// The printable document, shared by customer invoices and vendor bills. A plain
// server component: no interactivity, no Decimal ever crosses to the client, and
// the whole thing is styled for paper first (the screen preview is the same
// markup on a shadowed A4 sheet). Colours are kept to greys + one rule line so a
// mono office laser prints it faithfully.
//
// SALE  → "Invoice", numbered by us, addressed TO the customer.
// PURCHASE → "Vendor bill", carrying the vendor's OWN reference (we record it,
//            we don't issue it), addressed FROM the vendor.

type Party = {
  code: string;
  name: string;
  email: string | null;
  phone: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
};

type Line = LineMarkings & {
  id: string;
  /** Resolved by the print read; absent on a free-text line. */
  productRef?: string | null;
  description: string;
  quantity: unknown;
  unitPrice: unknown;
  discountPct: unknown;
  taxRate: unknown;
  lineSubtotal: unknown;
  lineTotal: unknown;
};

type Invoice = {
  ref: string;
  number: string | null;
  vendorRef: string | null;
  direction: "SALE" | "PURCHASE";
  type: "INVOICE" | "CREDIT_NOTE";
  status: string;
  currency: string;
  date: Date;
  dueDate: Date | null;
  discountPct: unknown;
  subtotal: unknown;
  taxTotal: unknown;
  total: unknown;
  paidAmount: unknown;
  /** Late discounts (#21): given on an invoice, or a return's share of them. */
  lateDiscount?: unknown;
  /** The part of it that is the counter rounding its cash: + off, − on. */
  rounding?: unknown;
  /** Goods returned on this invoice, and the cash handed back for them. */
  returned?: unknown;
  refundedBack?: unknown;
  note: string | null;
  // Present on a counter sale: who the shop wrote down, when the party on the
  // document is the shared "cash customer".
  walkInName?: string | null;
  walkInPhone?: string | null;
  lines: Line[];
  delivery: { ref: string; deliveredAt: Date | null } | null;
  /** Counter sales: the rate the parts were priced at (Decision 11). */
  priceRateType?: "CASH" | "BANK" | null;
  priceRate?: unknown;
  /** Payments whose cash moved in another currency, with the rate each used. */
  dinarPayments?: DinarPayment[];
};

const n = (d: unknown) => Number(String(d));

export function InvoiceDocument({
  invoice,
  org,
  customer,
  locale,
  calendar,
  dict,
  print = defaultPrint("invoice"),
}: {
  invoice: Invoice;
  org: DocumentOrg | null;
  customer: Party;
  locale: Locale;
  calendar: Calendar;
  dict: Dictionary;
  print?: DocumentPrint;
}) {
  const t = dict.invoices.print;
  const { view } = print;
  const cols = dict.printing.cols;
  const money = (v: unknown) => formatMoney(n(v), invoice.currency, locale);
  const date = (d: Date | null) =>
    d ? formatDate(d, { locale, calendar }) : "—";

  const isPurchase = invoice.direction === "PURCHASE";
  // A credit note prints as itself, not as the invoice it reverses — the heading
  // is the one thing a reader uses to tell a charge from a refund.
  const isCreditNote = invoice.type === "CREDIT_NOTE";
  // The headline reference: our own number on a sale, the vendor's on a purchase.
  // Falls back to the internal ref while a document is still a draft.
  const docNumber = isPurchase ? invoice.vendorRef ?? invoice.ref : invoice.number ?? invoice.ref;
  // On an invoice, discounts given after it was issued come off what is due;
  // on a return, its share of them already came out of its subtotal.
  const rounding = n(invoice.rounding ?? 0);
  const lateDiscount = n(invoice.lateDiscount ?? 0) - rounding;
  const isReturn = invoice.type === "CREDIT_NOTE";
  const laterOff = !isReturn && lateDiscount > 0;
  const returned = n(invoice.returned ?? 0);
  const refundedBack = n(invoice.refundedBack ?? 0);
  // Never below zero: a customer in credit has nothing due on this paper.
  const balance = Math.max(
    0,
    Math.round(
      (n(invoice.total) - n(invoice.paidAmount) - (laterOff ? lateDiscount : 0) - rounding - returned + refundedBack) * 100,
    ) / 100,
  );
  // A tax column is noise on the many invoices that carry no tax at all.
  const anyTax = invoice.lines.some((l) => n(l.taxRate) > 0) && view.col("tax");
  const anyDiscount = invoice.lines.some((l) => n(l.discountPct) > 0) && view.col("discount");
  const showIdx = view.col("idx");
  const showCode = view.col("code") && invoice.lines.some((l) => l.productRef);
  const showAlt = view.col("alternativeNumber") && invoice.lines.some((l) => l.alternativeNumber);
  const showOem = view.col("oemNumber") && invoice.lines.some((l) => l.oemNumber);
  const showBrand = view.col("manufacturer") && invoice.lines.some((l) => l.manufacturer);
  const showQty = view.col("qty");
  const showPrice = view.col("unitPrice");
  const showAmount = view.col("amount");
  const columnCount = [showIdx, showCode, true, showAlt, showOem, showBrand, showQty, showPrice, anyDiscount, anyTax, showAmount].filter(Boolean).length;
  // The whole-document discount, and what the lines summed to before it. Mirrors
  // `grossBeforeDocDiscount` in the service (rounding each line the same way).
  const docDiscountPct = n(invoice.discountPct);
  const grossBeforeDiscount = invoice.lines.reduce(
    (s, l) =>
      s + Math.round(n(l.quantity) * n(l.unitPrice) * (1 - n(l.discountPct) / 100) * 100) / 100,
    0,
  );

  const counterRate =
    invoice.priceRateType && invoice.priceRate != null
      ? t.pricedAt.replace("{rate}", rateLabel(invoice.priceRateType, String(invoice.priceRate), dict))
      : null;
  const rateLines = counterRate
    ? [counterRate]
    : isPurchase
      ? []
      : (invoice.dinarPayments ?? []).map((p) =>
          t.paidIn
            .replace("{amount}", formatMoney(n(p.amount), p.currency, locale))
            .replace("{rate}", rateLabel(p.rateType, p.rate, dict)),
        );

  return (
    <DocumentSheet size={view.paper} flow stamp={print.stamp}>
      <DocumentHeader
        org={org}
        title={
          isCreditNote
            ? isPurchase
              ? dict.invoices.creditNote.titlePurchase
              : dict.invoices.creditNote.title
            : isPurchase
              ? t.titleVendor
              : t.titleSale
        }
        reference={docNumber}
        // An unvalidated document must never read as a real one.
        badge={
          invoice.status === "DRAFT" ? (
            <p className="doc-stamp mt-1.5">{t.draft}</p>
          ) : undefined
        }
        taxIdLabel={t.taxId}
        locale={locale}
      />

      {/* ── Parties + meta ─────────────────────────────────────────── */}
      <section className="flex justify-between gap-8 py-4">
        {/* On a counter sale the party is the shop's own "cash customer", which
            tells the holder of the receipt nothing. Whatever the counter took
            down goes underneath it — that, not the party code, is how he
            recognises his own receipt six months later. */}
        <PartyBlock
          label={isPurchase ? t.from : t.billTo}
          name={invoice.walkInName?.trim() || customer.name}
          code={customer.code}
          party={customer}
          locale={locale}
          extra={
            invoice.walkInName?.trim() || invoice.walkInPhone?.trim() ? (
              <>
                {invoice.walkInName?.trim() && <span>{customer.name}</span>}
                {invoice.walkInPhone?.trim() && <span>{invoice.walkInPhone}</span>}
              </>
            ) : undefined
          }
        />

        <DocumentMetaTable>
            <Meta label={t.date} value={date(invoice.date)} />
            {invoice.dueDate && <Meta label={t.dueDate} value={date(invoice.dueDate)} />}
            {/* Our internal handle stays visible on a purchase, where the headline
                number belongs to the vendor and won't match anything in Makhzan. */}
            {isPurchase && <Meta label={t.ourRef} value={invoice.ref} mono />}
            {invoice.delivery && <Meta label={t.deliveryNote} value={invoice.delivery.ref} mono />}
            <Meta label={t.currency} value={invoice.currency} />
        </DocumentMetaTable>
      </section>

      {/* ── Lines ──────────────────────────────────────────────────── */}
      <table className={`doc-table${columnCount > 7 ? " doc-table-dense" : ""}`}>
        <thead>
          <tr>
            {showIdx && <th className="num w-[8mm]">{cols.idx}</th>}
            {showCode && <th>{cols.code}</th>}
            <th className="doc-desc">{t.cols.description}</th>
            {showAlt && <th>{cols.alternativeNumber}</th>}
            {showOem && <th>{cols.oemNumber}</th>}
            {showBrand && <th>{cols.manufacturer}</th>}
            {showQty && <th className="num w-[16mm]">{t.cols.qty}</th>}
            {showPrice && <th className="num w-[26mm]">{t.cols.unitPrice}</th>}
            {anyDiscount && <th className="num w-[15mm]">{t.cols.discount}</th>}
            {anyTax && <th className="num w-[15mm]">{t.cols.tax}</th>}
            {showAmount && <th className="num w-[28mm]">{t.cols.amount}</th>}
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((l, index) => (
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

      {/* ── Totals ─────────────────────────────────────────────────── */}
      {/* A whole-document discount is folded into every line net, so the line
          amounts printed above are already discounted. The customer still needs
          to SEE the concession, so the pre-discount gross and the money taken
          off are derived here from the same lines rather than stored — the
          footer can't drift from the subtotal. */}
      {view.prices && (
      <TotalsBlock
        rows={[
          docDiscountPct > 0 && { label: t.linesTotal, value: money(grossBeforeDiscount) },
          docDiscountPct > 0 && {
            label: `${t.discount} (${docDiscountPct}%)`,
            value: `−${money(grossBeforeDiscount - n(invoice.subtotal) - (isReturn ? lateDiscount : 0))}`,
          },
          isReturn && lateDiscount > 0 && {
            label: t.lessLateDiscount,
            value: `−${money(lateDiscount)}`,
          },
          { label: t.subtotal, value: money(invoice.subtotal) },
          n(invoice.taxTotal) > 0 && { label: t.tax, value: money(invoice.taxTotal) },
          { label: t.total, value: money(invoice.total), strong: true },
          rounding !== 0 && { label: t.rounding, value: money(-rounding) },
          n(invoice.paidAmount) > 0 && { label: t.paid, value: money(invoice.paidAmount) },
          laterOff && { label: t.lateDiscount, value: `−${money(lateDiscount)}` },
          returned > 0 && { label: t.returned, value: `−${money(returned)}` },
          refundedBack > 0 && { label: t.refundedBack, value: money(refundedBack) },
          (n(invoice.paidAmount) > 0 || laterOff || returned > 0) && {
            label: t.balanceDue,
            value: money(balance),
            strong: true,
          },
        ]}
      />
      )}

      {/* Decision 11: one rate, once. A counter receipt states the rate it was
          priced at; an invoice states the rate of each payment in dinars. An
          unpaid dollar invoice has neither, and prints dollars only. */}
      {view.prices && rateLines.length > 0 && (
        <div className="pt-2 text-end text-[9pt] text-neutral-600">
          {/* By position: two equal instalments print the same line twice. */}
          {rateLines.map((line, i) => (
            <p key={i}>
              <bdi>{line}</bdi>
            </p>
          ))}
        </div>
      )}

      {view.notes && invoice.note && <DocumentNote label={t.notes}>{invoice.note}</DocumentNote>}
      {view.terms && <DocumentTerms label={dict.printing.terms} text={print.terms} />}

      {view.signature && (
        <SignatureBlock
          org={org}
          compact={view.paper === "A5"}
          labels={[dict.invoices.stockDoc.receivedBy, dict.invoices.orderDoc.preparedBy]}
          stampLabel={dict.invoices.orderDoc.stamp}
        />
      )}
      <DocumentFooter org={org} />
    </DocumentSheet>
  );
}
