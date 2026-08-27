import "server-only";
import ExcelJS from "exceljs";
import type { Locale } from "@/lib/i18n/config";
import { enforce } from "@/lib/rbac/enforce";
import type { ImportField, ImportResource } from "./fields";

// ---------------------------------------------------------------------------
// The template (spec §8).
//
// The happy path. A shop starting from nothing downloads this, fills it in, and
// screens 2 and 3 of the wizard become "yes, looks right, Continue" — because
// the headers already match and the enum columns physically cannot hold a wrong
// value: Excel's own data validation refuses them before the file is uploaded.
//
// Generated from the SAME registry the matcher and the validator read, so a
// field cannot exist in one and not the others.
// ---------------------------------------------------------------------------

const HEADINGS: Record<Locale, { field: string; needed: string; about: string; values: string; example: string; sheet: string; instructions: string; required: string; optional: string; note: string }> = {
  en: {
    field: "Column",
    needed: "Required?",
    about: "What it is",
    values: "Accepted values",
    example: "Example",
    sheet: "Products",
    instructions: "Instructions",
    required: "Required",
    optional: "Optional",
    note: "Delete this example row before importing.",
  },
  ar: {
    field: "العمود",
    needed: "مطلوب؟",
    about: "الشرح",
    values: "القيم المقبولة",
    example: "مثال",
    sheet: "المنتجات",
    instructions: "التعليمات",
    required: "مطلوب",
    optional: "اختياري",
    note: "احذف صف المثال قبل الاستيراد.",
  },
};

const WIDTHS = { text: 24, number: 14, money: 16, boolean: 12, enum: 18 } as const;

export type TemplateOptions = {
  /** Field keys to leave out — the ones this viewer may not map (D59). */
  exclude?: Set<string>;
};

/**
 * Excel's list validation takes a comma-joined literal, and the whole formula
 * is capped at 255 characters. The box-type column (A…Z) and the country-free
 * enums fit comfortably; anything that would not is left without a dropdown
 * rather than silently truncated to a list that rejects valid values.
 */
function listFormula(field: ImportField, locale: Locale): string | null {
  if (!field.options) return null;
  const values = field.options.map((option) => option.label[locale]);
  if (values.some((value) => value.includes(","))) return null;
  const formula = `"${values.join(",")}"`;
  return formula.length <= 255 ? formula : null;
}

export async function buildTemplate(
  resource: ImportResource,
  locale: Locale,
  options: TemplateOptions = {},
): Promise<Uint8Array> {
  // Guarded here and not only in the route, per §10: the service is the
  // authoritative check, and the route's own pair is what turns a denial into
  // a 403 rather than an exception.
  await enforce("data:import");
  await enforce(resource.permission);

  const text = HEADINGS[locale];
  const rtl = locale === "ar";
  const fields = resource.fields.filter((field) => !options.exclude?.has(field.key));

  const workbook = new ExcelJS.Workbook();

  // --- sheet 1: the one they fill in ---------------------------------------

  const data = workbook.addWorksheet((resource.title[locale] || text.sheet).slice(0, 31), {
    views: [{ state: "frozen", ySplit: 1, rightToLeft: rtl }],
  });

  data.columns = fields.map((field) => ({
    key: field.key,
    width: WIDTHS[field.format],
    style: { alignment: { horizontal: rtl ? "right" : "left", vertical: "middle" } },
  }));

  const header = data.addRow(fields.map((field) => field.header[locale]));
  header.font = { bold: true };
  header.commit();

  // One example row, styled so it reads as an example rather than as data. It
  // is also a REAL row: the test imports it, because an example nobody can
  // import is a trap rather than a help.
  const example = data.addRow(fields.map((field) => field.example ?? ""));
  example.font = { italic: true, color: { argb: "FF888888" } };
  example.commit();

  data.getCell(1, 1).note = text.note;

  // Dropdowns (D55), applied down the sheet rather than to one cell so they
  // are there however many rows the user pastes in.
  fields.forEach((field, index) => {
    const formula = listFormula(field, locale);
    if (!formula) return;
    const column = index + 1;
    for (let row = 2; row <= 1000; row++) {
      data.getCell(row, column).dataValidation = {
        type: "list",
        allowBlank: true,
        formulae: [formula],
      };
    }
  });

  // --- sheet 2: what every column means ------------------------------------

  const help = workbook.addWorksheet(text.instructions.slice(0, 31), {
    views: [{ rightToLeft: rtl }],
  });
  help.columns = [
    { width: 26 },
    { width: 12 },
    { width: 70 },
    { width: 40 },
    { width: 16 },
  ];

  const helpHeader = help.addRow([
    text.field,
    text.needed,
    text.about,
    text.values,
    text.example,
  ]);
  helpHeader.font = { bold: true };
  helpHeader.commit();

  for (const field of fields) {
    const row = help.addRow([
      field.header[locale],
      field.required ? text.required : text.optional,
      field.help[locale],
      field.options?.map((option) => option.label[locale]).join(" · ") ?? "",
      field.example ?? "",
    ]);
    row.alignment = { wrapText: true, vertical: "top" };
    if (field.required) row.getCell(2).font = { bold: true };
    row.commit();
  }

  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
