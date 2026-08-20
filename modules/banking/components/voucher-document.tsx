import {
  DocumentMeta as Meta,
  DocumentMetaTable,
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
import type { PrintableVoucher } from "../service";

/**
 * The cash voucher — سند قبض when money arrived, سند صرف when it went out.
 *
 * A5, and that is the point of the document rather than a detail: a voucher is
 * a half-sheet somebody signs at a counter and staples to a file. Printing it
 * on A4 is what people work around by photocopying two per page.
 *
 * The amount is stated twice, as figures and (in the base currency line) as a
 * frozen equivalent. What it is NOT stated as is words — an amount in words is
 * the one thing a hand-written Libyan voucher always carries, and generating
 * correct Arabic number-to-words is a real piece of work that would be wrong in
 * ways nobody would notice until a dispute. Deliberately omitted; see
 * docs/gaps.md.
 */
export function VoucherDocument({
  voucher,
  org,
  locale,
  dict,
}: {
  voucher: PrintableVoucher;
  org: DocumentOrg | null;
  locale: Locale;
  dict: Dictionary;
}) {
  const t = dict.banking.voucher;
  const isIn = voucher.direction === "IN";
  const money = (value: string, currency = voucher.currency) =>
    formatMoney(Number(value), currency, locale);
  const date = (d: Date) =>
    new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { dateStyle: "medium" }).format(d);

  return (
    <DocumentSheet size="A5">
      <DocumentHeader
        org={org}
        title={isIn ? t.titleIn : t.titleOut}
        // The number sits under the title rather than in the meta table: it is
        // how this sheet is referred to afterwards, and somebody holding a
        // stack of them reads it before anything except which kind it is.
        reference={voucher.ref}
        taxIdLabel={dict.invoices.print.taxId}
        locale={locale}
      />

      <section className="flex justify-between gap-6 py-4">
        <div className="min-w-0">
          <p className="doc-label mb-1">{isIn ? t.receivedFrom : t.paidTo}</p>
          {/* A voucher with no counterparty is normal — a bank fee, a manual
              correction. It prints the dash rather than collapsing the block,
              so the reader can see the field was empty and not missing. */}
          <p className="doc-lead">
            <bdi>{voucher.counterparty?.name ?? "—"}</bdi>
          </p>
          {voucher.counterparty && (
            <p className="doc-code text-neutral-600">{voucher.counterparty.code}</p>
          )}
        </div>

        <DocumentMetaTable>
          <Meta label={t.date} value={date(voucher.valueDate)} />
          <Meta label={t.account} value={voucher.account.name} />
          <Meta label={t.method} value={dict.banking.txnType[voucher.type]} />
        </DocumentMetaTable>
      </section>

      {/* ── The figure ─────────────────────────────────────────────── */}
      {/* The figure is the document. Everything else on a voucher is context
          for it, so it gets the heaviest rules on the sheet and the largest
          type — a cashier reading a stack of these should never have to hunt. */}
      <section className="flex items-baseline justify-between border-y-2 border-black py-2.5">
        <span className="doc-label">{t.amount}</span>
        <span className="doc-num text-[17pt] font-bold">{money(voucher.amount)}</span>
      </section>

      {voucher.base && (
        <p className="pt-1 text-end text-[8pt] text-neutral-600">
          {t.baseEquivalent
            .replace("{amount}", money(voucher.base.amount, voucher.base.currency))
            .replace("{rate}", voucher.base.rate)}
        </p>
      )}

      {voucher.description && (
        <section className="pt-3.5">
          <p className="doc-label mb-0.5">{t.forWhat}</p>
          <p className="whitespace-pre-wrap text-[9.5pt]">
            <bdi>{voucher.description}</bdi>
          </p>
        </section>
      )}

      {/* ── What the cash settled ──────────────────────────────────── */}
      {voucher.settles.length > 0 && (
        <section className="pt-3.5">
          <p className="doc-label mb-1">{t.settles}</p>
          <table className="doc-table text-[9pt]">
            <tbody>
              {voucher.settles.map((row) => (
                <tr key={row.id}>
                  <td className="w-[22mm] text-neutral-600">{t.kind[row.kind]}</td>
                  <td className="doc-code">{row.ref}</td>
                  <td className="num">{money(row.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* Allocations can sum to LESS than the cash (an overpayment left on
              account), so the total is printed rather than assumed equal. */}
          <TotalsBlock
            width="55mm"
            rows={[
              {
                label: t.allocated,
                value: money(
                  voucher.settles.reduce((sum, row) => sum + Number(row.amount), 0).toFixed(2),
                ),
              },
            ]}
          />
        </section>
      )}

      <SignatureBlock
        org={org}
        compact
        labels={[isIn ? t.paidBy : t.receivedBy, t.cashier]}
        stampLabel={t.stamp}
      />

      <DocumentFooter org={org} />
    </DocumentSheet>
  );
}
