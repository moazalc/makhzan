import Link from "next/link";
import { ReceiptText } from "lucide-react";
import { SummaryItem } from "@/components/layout/detail";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getLocale } from "@/lib/i18n/locale";
import type { DocumentVoucher } from "../vouchers";

/**
 * The fourth card beside Total / Paid / Remaining: the voucher (سند) for the
 * money that came in or went out, one click away. It is what a customer asks
 * for after paying, and it used to sit two clicks deep in the payments tab.
 *
 * One payment: the card is the link. Several: one chip per voucher.
 */
export async function VoucherSummary({ vouchers }: { vouchers: DocumentVoucher[] }) {
  if (vouchers.length === 0) return null;
  const t = (await getDictionary(await getLocale())).invoices.voucherCard;

  const chip = (v: DocumentVoucher, big?: boolean) => (
    <Link
      key={v.txnId}
      href={v.href}
      target="_blank"
      rel="noreferrer"
      className={
        big
          ? "inline-flex items-center gap-1.5 font-mono text-primary underline-offset-4 hover:underline"
          : "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-xs font-normal text-muted-foreground transition-colors hover:border-ring hover:text-foreground"
      }
    >
      <ReceiptText className={big ? "size-5" : "size-3"} aria-hidden />
      {v.ref ?? "—"}
    </Link>
  );

  if (vouchers.length === 1) {
    return <SummaryItem label={t.one} value={chip(vouchers[0], true)} hint={t.hint} />;
  }
  return (
    <SummaryItem
      label={t.many}
      value={<span className="flex flex-wrap gap-1">{vouchers.map((v) => chip(v))}</span>}
      hint={t.hintMany.replace("{count}", String(vouchers.length))}
    />
  );
}
