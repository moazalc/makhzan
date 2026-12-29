"use client";

import Link from "next/link";
import { useI18n } from "@/components/providers/i18n-provider";
import { fill } from "@/components/dashboard/format";
import { moneyWithMain } from "@/lib/main-money-text";
import { StatusBadge } from "@/components/ui/status-badge";
import type { MoneyAccount as RefundAccount } from "@/modules/banking/components/money-dialog";
import { RefundCreditNoteDialog } from "./refund-credit-note-dialog";
import { returnTone } from "../status-tone";
import type { ReturnStatus } from "../credit-note-status";

export type ReturnCardRow = {
  id: string;
  label: string;
  href: string;
  /** Already formatted in the reader's calendar. */
  date: string;
  /** "Battery ×1, Oil filter ×2". */
  items: string;
  returnToStock: boolean;
  total: string;
  status: ReturnStatus;
  /** What can still go back in cash now; "0" hides the button. */
  refundable: string;
  minDate: string | null;
};

// Every return raised against this invoice, on the invoice itself. Before,
// a return's money lived only on the return's own page, so "did they get their
// money back?" meant opening each one. Refunding what is still owed back
// happens from here too.
export function ReturnsCard({
  rows,
  currency,
  mainCurrency,
  perMain,
  accounts,
  canRefund,
  isPurchase,
}: {
  rows: ReturnCardRow[];
  currency: string;
  mainCurrency: string;
  /** The invoice's frozen rate, "1 main = N of its currency"; null when unknown. */
  perMain: number | null;
  accounts: RefundAccount[];
  canRefund: boolean;
  isPurchase: boolean;
}) {
  const { dict, locale } = useI18n();
  const t = dict.invoices.creditNote;
  const money = (v: string | number) => moneyWithMain(v, currency, mainCurrency, perMain, locale);
  const sum = rows.reduce((s, r) => s + Number(r.total), 0);

  return (
    <section className="space-y-1 rounded-lg border px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-medium">
          {t.cardTitle} ({rows.length})
        </h2>
        <span className="text-sm tabular-nums text-muted-foreground">
          {fill(t.cardTotal, { amount: money(sum) })}
        </span>
      </div>
      <ul className="divide-y">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2 text-sm">
            <Link href={r.href} className="font-mono text-xs hover:underline">
              {r.label}
            </Link>
            <span className="min-w-0 flex-1 text-muted-foreground">
              <bdi>{r.date}</bdi> · <bdi>{r.items}</bdi>
              {!r.returnToStock && <> · {t.cardNoStock}</>}
            </span>
            <span className="tabular-nums">{money(r.total)}</span>
            <StatusBadge {...returnTone(r.status)} label={t.status[r.status]} />
            {canRefund && Number(r.refundable) > 0 && accounts.length > 0 && (
              <RefundCreditNoteDialog
                creditNoteId={r.id}
                currency={currency}
                refundable={r.refundable}
                minDate={r.minDate}
                accounts={accounts}
                isPurchase={isPurchase}
              />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
