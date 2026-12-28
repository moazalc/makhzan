import type { Column, DateContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { worthAtDocument } from "@/lib/main-money";
import { MoneyPair } from "@/components/ui/money-pair";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { SalaryPaymentRow } from "./service";

const header = (key: keyof typeof en.banking.payslip.payments.columns) => ({
  en: en.banking.payslip.payments.columns[key],
  ar: ar.banking.payslip.payments.columns[key],
});

function dateCell(d: Date, ctx: DateContext) {
  return <DateText value={d} ctx={ctx} />;
}

export const salaryPaymentColumns: Column<SalaryPaymentRow>[] = [
  {
    id: "ref",
    header: header("ref"),
    cell: (row) => <span className="font-mono text-xs">{row.ref}</span>,
  },
  {
    id: "amount",
    header: header("amount"),
    align: "end",
    cell: (row, ctx) => (
      <MoneyPair amount={row.amount} currency={row.currency} main={row.amountMain} ctx={ctx} className="font-medium" />
    ),
  },
  {
    id: "deduction",
    header: header("deduction"),
    align: "end",
    cell: (row, ctx) =>
      row.advanceDeduction.isZero() ? (
        <span className="text-muted-foreground">—</span>
      ) : (
        <MoneyPair
          amount={row.advanceDeduction}
          currency={row.currency}
          main={worthAtDocument(row.advanceDeduction, row)}
          ctx={ctx}
        />
      ),
  },
  {
    id: "account",
    header: header("account"),
    cell: (row) => row.account?.name ?? <span className="text-muted-foreground">—</span>,
  },
  {
    id: "date",
    header: header("date"),
    cell: (row, { locale, calendar }) => (
      <span className="whitespace-nowrap text-muted-foreground">{dateCell(row.date, { locale, calendar })}</span>
    ),
  },
];
