import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { Badge } from "@/components/ui/badge";
import { worthAtDocument } from "@/lib/main-money";
import { MoneyPair } from "@/components/ui/money-pair";
import { decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { PayslipRow } from "./service";

const header = (key: keyof typeof en.banking.payslip.columns) => ({
  en: en.banking.payslip.columns[key],
  ar: ar.banking.payslip.columns[key],
});

const statusVariant: Record<PayslipRow["status"], "destructive" | "outline" | "secondary"> = {
  UNPAID: "destructive",
  PARTIAL: "outline",
  PAID: "secondary",
};

export function payslipColumns({ showEmployee = true }: { showEmployee?: boolean } = {}): Column<PayslipRow>[] {
  const cols: Column<PayslipRow>[] = [
    {
      id: "ref",
      header: header("ref"),
      sortable: true,
      cell: (row) => (
        <Link
          href={`/banking/payslips/${row.id}`}
          className="font-mono text-xs text-primary hover:underline"
        >
          {row.ref}
        </Link>
      ),
      exportValue: (row) => row.ref,
    },
  ];
  if (showEmployee) {
    cols.push({
      id: "employee",
      header: header("employee"),
      cell: (row) => row.employee.name,
      exportValue: (row) => row.employee.name,
    });
  }
  cols.push(
    {
      id: "period",
      header: header("period"),
      sortable: true,
      cell: (row) => <span className="font-mono text-xs">{row.period}</span>,
      exportValue: (row) => row.period,
    },
    {
      id: "gross",
      header: header("gross"),
      align: "end",
      cell: (row, ctx) => (
        <MoneyPair amount={row.grossSalary} currency={row.currency} main={row.grossSalaryMain} ctx={ctx} />
      ),
      exportValue: (row) => decimalToNumber(row.grossSalary),
      exportFormat: "money",
    },
    {
      id: "remaining",
      header: header("remaining"),
      align: "end",
      cell: (row, ctx) => {
        const remaining = row.grossSalary.minus(row.paidAmount).minus(row.advanceDeducted);
        return (
          <MoneyPair
            amount={remaining}
            currency={row.currency}
            main={worthAtDocument(remaining, row)}
            ctx={ctx}
            className="font-medium"
          />
        );
      },
      exportValue: (row) =>
        decimalToNumber(
          row.grossSalary.minus(row.paidAmount).minus(row.advanceDeducted),
        ),
      exportFormat: "money",
    },
    {
      id: "status",
      header: header("status"),
      cell: (row, { locale }) => (
        <Badge variant={statusVariant[row.status]} className="text-[10px]">
          {(locale === "ar" ? ar : en).banking.payslip.status[row.status]}
        </Badge>
      ),
      exportValue: (row, { locale }) =>
        (locale === "ar" ? ar : en).banking.payslip.status[row.status],
    },
  );
  return cols;
}
