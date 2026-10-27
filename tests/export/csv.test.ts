import { describe, expect, it } from "vitest";
import type { Column } from "@/components/data-table/types";
import { CSV_BOM, csvField, formatCsvDate, toCsv } from "@/lib/export/csv";

// ---------------------------------------------------------------------------
// The CSV writer, unit-tested. No database: this is pure string production, and
// the things that break real exports (mojibake in Excel, a name that becomes a
// formula, a quote that eats the rest of the row) are all provable here.
// ---------------------------------------------------------------------------

type Row = { name: string; qty: number; at: Date; flag: boolean };

const columns: Column<Row>[] = [
  {
    id: "name",
    header: { en: "Name", ar: "الاسم" },
    cell: (row) => row.name,
    exportValue: (row) => row.name,
  },
  {
    id: "qty",
    header: { en: "Qty", ar: "الكمية" },
    cell: (row) => row.qty,
    exportValue: (row) => row.qty,
    exportFormat: "number",
  },
  {
    id: "actions",
    header: { en: "Actions", ar: "إجراءات" },
    // No exportValue: a pure-UI column, and it must NOT reach the file.
    cell: () => null,
  },
];

const ctx = { locale: "en" as const, calendar: "gregorian" as const };

const row = (over: Partial<Row> = {}): Row => ({
  name: "Widget",
  qty: 3,
  at: new Date(2026, 6, 25, 14, 30, 5),
  flag: true,
  ...over,
});

describe("csvField", () => {
  it("leaves an ordinary value untouched", () => {
    expect(csvField("Widget")).toBe("Widget");
  });

  it("quotes and doubles embedded quotes", () => {
    expect(csvField('He said "hi"')).toBe('"He said ""hi"""');
  });

  it("quotes a field containing the separator or a newline", () => {
    expect(csvField("Tripoli, Libya")).toBe('"Tripoli, Libya"');
    expect(csvField("line1\nline2")).toBe('"line1\nline2"');
  });

  it("neutralizes a formula so a cell can never execute", () => {
    // The whole point: an exported field is untrusted content.
    expect(csvField("=cmd|'/c calc'!A1")).toBe("'=cmd|'/c calc'!A1");
    expect(csvField("+1234")).toBe("'+1234");
    expect(csvField("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvField("-lookup")).toBe("'-lookup");
  });

  it("does not treat a negative NUMBER as a formula", () => {
    expect(csvField(-5, "number")).toBe("-5");
  });

  it("writes an empty cell for null", () => {
    expect(csvField(null)).toBe("");
  });

  it("keeps Arabic as-is", () => {
    expect(csvField("مفتاح ربط")).toBe("مفتاح ربط");
  });

  it("renders a boolean as a spreadsheet boolean", () => {
    expect(csvField(true, "boolean")).toBe("TRUE");
  });
});

describe("formatCsvDate", () => {
  it("uses local time, not UTC — a 01:00 movement must not slip a day", () => {
    const at = new Date(2026, 0, 3, 1, 0, 0);
    expect(formatCsvDate(at, false)).toBe("2026-01-03");
    expect(formatCsvDate(at, true)).toBe("2026-01-03 01:00:00");
  });
});

describe("toCsv", () => {
  it("starts with a BOM — without it Excel on Windows mangles Arabic", () => {
    const csv = toCsv(columns, [row()], ctx);
    expect(csv.startsWith(CSV_BOM)).toBe(true);
  });

  it("writes the locale's headers and skips columns with no exportValue", () => {
    expect(toCsv(columns, [], ctx)).toBe(`${CSV_BOM}Name,Qty\r\n`);
    expect(toCsv(columns, [], { locale: "ar", calendar: "gregorian" })).toBe(`${CSV_BOM}الاسم,الكمية\r\n`);
  });

  it("writes one CRLF-terminated record per row", () => {
    const csv = toCsv(columns, [row(), row({ name: "Bolt", qty: 12 })], ctx);
    expect(csv).toBe(`${CSV_BOM}Name,Qty\r\nWidget,3\r\nBolt,12\r\n`);
  });

  it("emits numbers bare so a spreadsheet parses them as numbers", () => {
    const csv = toCsv(columns, [row({ qty: 1234.5 })], ctx);
    expect(csv).toContain(",1234.5\r\n");
    expect(csv).not.toContain("1,234.5");
  });
});
