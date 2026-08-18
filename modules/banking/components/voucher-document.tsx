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
        taxIdLabel={dict.invoices.print.taxId}
        locale={locale}
      />

      <section className="flex justify-between gap-6 py-4">
        <div>
          <p className="mb-1 text-[8pt] font-semibold uppercase tracking-wider text-neutral-500">
            {isIn ? t.receivedFrom : t.paidTo}
          </p>
          {/* A voucher with no counterparty is normal — a bank fee, a manual
              correction. It prints the dash rather than collapsing the block,
              so the reader can see the field was empty and not missing. */}
          <p className="text-[11pt] font-semibold">{voucher.counterparty?.name ?? "—"}</p>
          {voucher.counterparty && (
            <p className="font-mono text-[9pt] text-neutral-600">{voucher.counterparty.code}</p>
          )}
        </div>

        <table className="h-fit shrink-0 text-[9pt]">
          <tbody>
            <Meta label={t.date} value={date(voucher.valueDate)} />
            <Meta label={t.account} value={voucher.account.name} />
            <Meta label={t.method} value={dict.banking.txnType[voucher.type]} />
          </tbody>
        </table>
      </section>

      {/* ── The figure ─────────────────────────────────────────────── */}
      <section className="flex items-baseline justify-between border-y-2 border-black py-3">
        <span className="text-[9pt] font-semibold uppercase tracking-wider text-neutral-600">
          {t.amount}
        </span>
        <span className="text-[16pt] font-bold tabular-nums">{money(voucher.amount)}</span>
      </section>

      {voucher.base && (
        <p className="pt-1 text-end text-[8pt] text-neutral-600">
          {t.baseEquivalent
            .replace("{amount}", money(voucher.base.amount, voucher.base.currency))
            .replace("{rate}", voucher.base.rate)}
        </p>
      )}

      {voucher.description && (
        <section className="pt-4">
          <p className="text-[8pt] font-semibold uppercase tracking-wider text-neutral-500">
            {t.forWhat}
          </p>
          <p className="whitespace-pre-wrap text-[9.5pt]">{voucher.description}</p>
        </section>
      )}

      {/* ── What the cash settled ──────────────────────────────────── */}
      {voucher.settles.length > 0 && (
        <section className="pt-4">
          <p className="mb-1 text-[8pt] font-semibold uppercase tracking-wider text-neutral-500">
            {t.settles}
          </p>
          <table className="doc-table w-full border-collapse text-[9pt]">
            <tbody>
              {voucher.settles.map((row) => (
                <tr key={row.id} className="border-b border-neutral-300">
                  <td className="w-[22mm] py-1 text-neutral-600">{t.kind[row.kind]}</td>
                  <td className="py-1 pe-2 font-mono text-[8.5pt]">{row.ref}</td>
                  <td className="py-1 text-end tabular-nums">{money(row.amount)}</td>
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
