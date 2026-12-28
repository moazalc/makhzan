import type { Column } from "@/components/data-table/types";
import { exportOnlyColumn } from "@/lib/export/types";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { TbRow } from "./trial-balance";

// The trial balance's spreadsheet columns. The screen and the print sheet use
// TrialBalanceView; these exist for the export only. Balances are signed
// numbers (debit +, credit −) so a spreadsheet can add them up.

const num = (d: { toFixed(n: number): string }) => Number(d.toFixed(2));
const name = (r: TbRow, locale: "en" | "ar") =>
  r.accountId === null ? (locale === "ar" ? ar : en).books.trialBalance.priorYears : locale === "ar" ? r.name : (r.nameEn ?? r.name);

export const trialBalanceExportColumns = (main: string): Column<TbRow>[] => [
  exportOnlyColumn<TbRow>({ id: "code", header: { en: "Code", ar: "الرمز" }, exportValue: (r) => r.code }),
  exportOnlyColumn<TbRow>({ id: "account", header: { en: "Account", ar: "الحساب" }, exportValue: (r, { locale }) => name(r, locale) }),
  exportOnlyColumn<TbRow>({
    id: "type",
    header: { en: "Type", ar: "النوع" },
    exportValue: (r, { locale }) => (locale === "ar" ? ar : en).books.accountType[r.type],
  }),
  exportOnlyColumn<TbRow>({ id: "opening", header: { en: `Opening (${main}, Dr +)`, ar: `افتتاحي (${main}، المدين +)` }, exportValue: (r) => num(r.openingMain), exportFormat: "money" }),
  exportOnlyColumn<TbRow>({ id: "debit", header: { en: `Debits (${main})`, ar: `مدين (${main})` }, exportValue: (r) => num(r.debitMain), exportFormat: "money" }),
  exportOnlyColumn<TbRow>({ id: "credit", header: { en: `Credits (${main})`, ar: `دائن (${main})` }, exportValue: (r) => num(r.creditMain), exportFormat: "money" }),
  exportOnlyColumn<TbRow>({ id: "closing", header: { en: `Closing (${main}, Dr +)`, ar: `ختامي (${main}، المدين +)` }, exportValue: (r) => num(r.closingMain), exportFormat: "money" }),
  exportOnlyColumn<TbRow>({
    id: "closingHeld",
    header: { en: "Closing in currency (Dr +)", ar: "الختامي بالعملة (المدين +)" },
    exportValue: (r) => (r.closingHeld ? num(r.closingHeld) : null),
    exportFormat: "money",
  }),
  exportOnlyColumn<TbRow>({ id: "currency", header: { en: "Currency", ar: "العملة" }, exportValue: (r) => r.currency }),
];
