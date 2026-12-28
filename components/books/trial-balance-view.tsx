import Link from "next/link";
import { Prisma, type LedgerAccountType } from "@/lib/generated/prisma/client";
import type { Locale } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/dictionaries/en";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { usd } from "@/modules/books/format";
import type { TbRow, TrialBalance } from "@/modules/books/trial-balance";

// The trial balance table, shared by the screen and the print sheet (books 3a,
// plan Decisions 11 to 13). Synchronous and given its strings, like
// BeforeAfterView: the print route renders it in the document's language.

const TYPES: LedgerAccountType[] = ["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"];

export function TrialBalanceView({ tb, locale, dict, print = false }: { tb: TrialBalance; locale: Locale; dict: Dictionary; print?: boolean }) {
  const t = dict.books.trialBalance;
  const table = print ? "doc-table mt-4" : "w-full text-sm tabular-nums";
  const cell = print ? "" : "border-b px-3 py-2";
  const num = print ? "num" : "border-b px-3 py-2 text-end whitespace-nowrap";
  const head = print ? "" : "border-b px-3 py-2 text-start font-medium text-muted-foreground";
  const headNum = print ? "num" : "border-b px-3 py-2 text-end font-medium text-muted-foreground";
  const group = print ? "font-semibold" : "bg-muted/50 px-3 py-2 font-semibold";
  const side = (d: Prisma.Decimal, which: "DR" | "CR") => (which === "DR" ? (d.gt(0) ? usd(d, locale) : "") : d.lt(0) ? usd(d.abs(), locale) : "");
  const gross = (d: Prisma.Decimal) => (d.gt(0) ? usd(d, locale) : "");
  const query = `from=${tb.range.from}&to=${tb.range.to}`;

  const accountRow = (r: TbRow) => {
    const name = r.accountId === null ? t.priorYears : locale === "ar" ? r.name : (r.nameEn ?? r.name);
    return (
      <tr key={r.accountId ?? "prior"}>
        <td className={cn(cell, "font-mono text-xs")}>{r.code}</td>
        <td className={cell}>
          {r.accountId && !print ? (
            <Link href={`/books/accounts/${r.accountId}?${query}`} className="text-primary hover:underline">
              {name}
            </Link>
          ) : (
            <span className={r.accountId === null ? "italic" : undefined}>{name}</span>
          )}
        </td>
        <td className={num}>{side(r.openingMain, "DR")}</td>
        <td className={num}>{side(r.openingMain, "CR")}</td>
        <td className={num}>{gross(r.debitMain)}</td>
        <td className={num}>{gross(r.creditMain)}</td>
        <td className={num}>{side(r.closingMain, "DR")}</td>
        <td className={num}>{side(r.closingMain, "CR")}</td>
        <td className={num}>{r.closingHeld && r.currency ? formatMoney(r.closingHeld, r.currency, locale) : ""}</td>
      </tr>
    );
  };

  const unbalanced = (["opening", "movement", "closing"] as const).filter((k) => !tb.balanced[k]);

  return (
    <div className={cn("space-y-4", print && "mt-3")}>
      {unbalanced.map((k) => (
        <p key={k} className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {t.unbalanced.replace("{what}", t[k])}
        </p>
      ))}
      {tb.rows.length === 0 ? (
        <p className="py-10 text-center text-muted-foreground">{dict.books.accounts.empty}</p>
      ) : (
        <div className={print ? undefined : "overflow-x-auto rounded-lg border"}>
          <table className={table}>
            <thead>
              <tr>
                <th className={head} colSpan={2} />
                <th className={headNum} colSpan={2}>{t.opening}</th>
                <th className={headNum} colSpan={2}>{t.movement}</th>
                <th className={headNum} colSpan={2}>{t.closing}</th>
                <th className={headNum} />
              </tr>
              <tr>
                <th className={head}>{dict.books.accounts.code}</th>
                <th className={head}>{dict.books.accounts.name}</th>
                <th className={headNum}>{t.debit}</th>
                <th className={headNum}>{t.credit}</th>
                <th className={headNum}>{t.debit}</th>
                <th className={headNum}>{t.credit}</th>
                <th className={headNum}>{t.debit}</th>
                <th className={headNum}>{t.credit}</th>
                <th className={headNum}>{t.heldClosing}</th>
              </tr>
            </thead>
            <tbody>
              {TYPES.flatMap((type) => {
                const rows = tb.rows.filter((r) => r.type === type);
                if (rows.length === 0) return [];
                return [
                  <tr key={`h-${type}`}>
                    <td className={group} colSpan={9}>
                      {dict.books.accountType[type]}
                    </td>
                  </tr>,
                  ...rows.map(accountRow),
                ];
              })}
              {/* In the body, not a <tfoot>: on paper a tfoot repeats on every page. */}
              <tr className={print ? "doc-total-row" : "font-semibold"}>
                <td className={cell} colSpan={2}>
                  {t.totals}
                </td>
                <td className={num}>{usd(tb.totals.openingDr, locale)}</td>
                <td className={num}>{usd(tb.totals.openingCr, locale)}</td>
                <td className={num}>{usd(tb.totals.debit, locale)}</td>
                <td className={num}>{usd(tb.totals.credit, locale)}</td>
                <td className={num}>{usd(tb.totals.closingDr, locale)}</td>
                <td className={num}>{usd(tb.totals.closingCr, locale)}</td>
                <td className={num} />
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
