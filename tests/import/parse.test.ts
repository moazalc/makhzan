import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { decodeText, detectDelimiter, parseCsv, readWorkbook } from "@/lib/import/parse";

// ---------------------------------------------------------------------------
// Reading the file (spec §4).
//
// The encoding tests are the ones that matter most. Getting the encoding wrong
// does not raise an error — it writes three hundred products whose names are
// mojibake, and the user finds out one product at a time, weeks later. It is
// Shopify's single largest import support burden and it is avoidable.
// ---------------------------------------------------------------------------

const utf8 = (text: string) => new TextEncoder().encode(text);

/**
 * Encode to Windows-1256 by inverting Node's own decoder, rather than pasting a
 * 256-entry table into a test. If the runtime can decode it, this can encode it.
 */
function windows1256(text: string): Uint8Array {
  const decoder = new TextDecoder("windows-1256");
  const map = new Map<string, number>();
  for (let byte = 0; byte < 256; byte++) {
    map.set(decoder.decode(new Uint8Array([byte])), byte);
  }
  return new Uint8Array(
    [...text].map((char) => {
      const byte = map.get(char);
      if (byte === undefined) throw new Error(`no windows-1256 byte for "${char}"`);
      return byte;
    }),
  );
}

function withBom(bytes: Uint8Array): Uint8Array {
  return new Uint8Array([0xef, 0xbb, 0xbf, ...bytes]);
}

describe("decodeText", () => {
  it("reads plain UTF-8", () => {
    expect(decodeText(utf8("مكابح أمامية"))).toBe("مكابح أمامية");
  });

  it("reads UTF-8 with a BOM, and strips the BOM", () => {
    // Excel's "CSV UTF-8" export writes this. A surviving BOM becomes part of
    // the first header, which then matches nothing.
    expect(decodeText(withBom(utf8("ref,label")))).toBe("ref,label");
  });

  it("reads UTF-16LE with a BOM", () => {
    const text = "ref,label";
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes[0] = 0xff;
    bytes[1] = 0xfe;
    for (let i = 0; i < text.length; i++) bytes[2 + i * 2] = text.charCodeAt(i);
    expect(decodeText(bytes)).toBe(text);
  });

  it("reads Windows-1256 Arabic, which has no BOM to announce it", () => {
    // The regression that matters. Excel on an Arabic Windows install writes
    // this as often as it writes UTF-8, and nothing in the file says so.
    const arabic = "قطعة غيار";
    expect(decodeText(windows1256(arabic))).toBe(arabic);
  });

  it("does not mistake Windows-1256 Arabic for UTF-8", () => {
    const decoded = decodeText(windows1256("مكابح"));
    expect(decoded).not.toContain("�");
    expect(decoded).toBe("مكابح");
  });

  it("reads pure ASCII the same either way", () => {
    expect(decodeText(windows1256("ref,label,price"))).toBe("ref,label,price");
  });
});

describe("detectDelimiter", () => {
  it("finds a comma", () => {
    expect(detectDelimiter("ref,label,price\nP1,Pad,10")).toBe(",");
  });

  it("finds a semicolon, which Excel writes in comma-decimal locales", () => {
    // Without this the whole file is one column and every row fails.
    expect(detectDelimiter("ref;label;price\nP1;Pad;1,50")).toBe(";");
  });

  it("finds a tab", () => {
    expect(detectDelimiter("ref\tlabel\tprice\nP1\tPad\t10")).toBe("\t");
  });

  it("ignores separators inside quotes", () => {
    // Three real semicolons against four commas that are all inside one field.
    expect(detectDelimiter('a;b;c;d\n"1,2,3,4";x;y;z')).toBe(";");
  });
});

describe("parseCsv", () => {
  it("splits rows and fields", () => {
    const sheet = parseCsv(utf8("ref,label\nP1,Brake pad"));
    expect(sheet.rows).toEqual([
      ["ref", "label"],
      ["P1", "Brake pad"],
    ]);
  });

  it("keeps a comma that sits inside quotes", () => {
    const sheet = parseCsv(utf8('ref,label\nP1,"Pad, front"'));
    expect(sheet.rows[1]).toEqual(["P1", "Pad, front"]);
  });

  it("keeps a newline that sits inside quotes", () => {
    const sheet = parseCsv(utf8('ref,note\nP1,"line one\nline two"'));
    expect(sheet.rows).toHaveLength(2);
    expect(sheet.rows[1][1]).toBe("line one\nline two");
  });

  it("reads a doubled quote as one literal quote", () => {
    const sheet = parseCsv(utf8('ref,label\nP1,"12"" pipe"'));
    expect(sheet.rows[1][1]).toBe('12" pipe');
  });

  it("handles CRLF line endings", () => {
    const sheet = parseCsv(utf8("ref,label\r\nP1,Pad\r\n"));
    expect(sheet.rows).toEqual([
      ["ref", "label"],
      ["P1", "Pad"],
    ]);
  });

  it("does not emit a trailing empty row for a trailing newline", () => {
    expect(parseCsv(utf8("ref,label\nP1,Pad\n")).rows).toHaveLength(2);
  });

  it("keeps a genuinely blank row in the middle, since row numbers must line up", () => {
    // The user is told "row 47 has a problem" and opens row 47 in Excel. If the
    // reader silently drops blanks, every number after the first gap is a lie.
    const sheet = parseCsv(utf8("ref,label\n\nP1,Pad"));
    expect(sheet.rows).toHaveLength(3);
    expect(sheet.rows[1]).toEqual([""]);
  });

  it("pads short rows so every row has the header's width", () => {
    const sheet = parseCsv(utf8("ref,label,price\nP1,Pad"));
    expect(sheet.rows[1]).toEqual(["P1", "Pad", ""]);
  });

  it("reads a semicolon-delimited file", () => {
    const sheet = parseCsv(utf8("ref;label\nP1;Pad"));
    expect(sheet.rows[1]).toEqual(["P1", "Pad"]);
  });
});

describe("readWorkbook", () => {
  async function xlsx(build: (wb: ExcelJS.Workbook) => void): Promise<Uint8Array> {
    const wb = new ExcelJS.Workbook();
    build(wb);
    return new Uint8Array(await wb.xlsx.writeBuffer());
  }

  it("reads every sheet, in order, with its name", async () => {
    const bytes = await xlsx((wb) => {
      wb.addWorksheet("Products").addRow(["ref", "label"]);
      wb.addWorksheet("أسعار قديمة").addRow(["old"]);
    });
    const sheets = await readWorkbook(bytes, "catalogue.xlsx");
    expect(sheets.map((s) => s.name)).toEqual(["Products", "أسعار قديمة"]);
  });

  it("reads a formula cell by its cached result, not its formula", async () => {
    const bytes = await xlsx((wb) => {
      const ws = wb.addWorksheet("S");
      ws.addRow(["price"]);
      ws.getCell("A2").value = { formula: "1+1", result: 250 };
    });
    const [sheet] = await readWorkbook(bytes, "f.xlsx");
    expect(sheet.rows[1][0]).toBe(250);
  });

  it("repeats a merged cell's value across the merge, as a reader sees it", async () => {
    const bytes = await xlsx((wb) => {
      const ws = wb.addWorksheet("S");
      ws.getCell("A1").value = "Bosch";
      ws.mergeCells("A1:B1");
      ws.getCell("A2").value = "P1";
    });
    const [sheet] = await readWorkbook(bytes, "m.xlsx");
    expect(sheet.rows[0][0]).toBe("Bosch");
    expect(sheet.rows[0][1]).toBe("Bosch");
  });

  it("keeps a number as a number", async () => {
    const bytes = await xlsx((wb) => {
      wb.addWorksheet("S").addRow([4711130266]);
    });
    const [sheet] = await readWorkbook(bytes, "n.xlsx");
    expect(sheet.rows[0][0]).toBe(4711130266);
  });

  it("preserves blank leading rows, so header detection can see them", async () => {
    const bytes = await xlsx((wb) => {
      const ws = wb.addWorksheet("S");
      ws.getCell("A1").value = "قائمة الأصناف";
      ws.getCell("A4").value = "ref";
      ws.getCell("B4").value = "label";
    });
    const [sheet] = await readWorkbook(bytes, "j.xlsx");
    expect(sheet.rows).toHaveLength(4);
    expect(sheet.rows[3]).toEqual(["ref", "label"]);
  });

  it("routes a .csv file to the CSV reader", async () => {
    const sheets = await readWorkbook(utf8("ref,label\nP1,Pad"), "products.csv");
    expect(sheets).toHaveLength(1);
    expect(sheets[0].rows[1]).toEqual(["P1", "Pad"]);
  });
});
