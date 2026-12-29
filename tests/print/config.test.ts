import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  defaultOptions,
  docTypeForPath,
  isPrintParam,
  optionsFromQuery,
  optionsToQuery,
  printView,
  sanitizeOptions,
} from "@/lib/print/config";

describe("print options", () => {
  it("starts with every column on, except the ones off by design", () => {
    expect(defaultOptions("invoice", { lang: "ar" }).hidden).toEqual([]);
    expect(defaultOptions("countSheet", { lang: "en" }).hidden).toEqual(["system"]);
  });

  it("takes the company paper only when the document offers it", () => {
    expect(defaultOptions("invoice", { lang: "ar", paper: "A5" }).paper).toBe("A5");
    expect(defaultOptions("countSheet", { lang: "ar", paper: "A5" }).paper).toBe("A4L");
  });

  it("round-trips through the URL", () => {
    const base = defaultOptions("invoice", { lang: "ar" });
    const opts = { ...base, paper: "A5" as const, lang: "en" as const, hidden: ["code", "tax"], prices: false, copy: true };
    const query = Object.fromEntries(optionsToQuery(opts));
    expect(optionsFromQuery("invoice", query, base)).toEqual(opts);
  });

  it("drops stale or foreign choices instead of failing", () => {
    const base = defaultOptions("invoice", { lang: "ar" });
    const out = sanitizeOptions("invoice", { paper: "A4L", hidden: ["gone", "description", "qty"], lang: "fr" }, base);
    expect(out.paper).toBe("A4");
    expect(out.lang).toBe("ar");
    // The locked column can never be hidden.
    expect(out.hidden).toEqual(["qty"]);
  });

  it("hides money columns when prices are off, and keeps the locked column", () => {
    const base = defaultOptions("invoice", { lang: "ar" });
    const view = printView("invoice", { ...base, prices: false, hidden: ["qty"] });
    expect(view.col("amount")).toBe(false);
    expect(view.col("unitPrice")).toBe(false);
    expect(view.col("qty")).toBe(false);
    expect(view.col("description")).toBe(true);
    expect(view.col("code")).toBe(true);
  });

  it("reads switches a document does not offer as on", () => {
    const base = defaultOptions("voucher", { lang: "ar" });
    const view = printView("voucher", { ...base, signature: false, prices: false });
    expect(view.signature).toBe(true);
    expect(view.prices).toBe(true);
  });

  it("allows only the print routes", () => {
    expect(docTypeForPath("/invoices/abc/print")).toBe("invoice");
    expect(docTypeForPath("/invoices/purchases/abc/print")).toBe("invoice");
    expect(docTypeForPath("/invoices/purchases/receipts/abc/print")).toBe("receipt");
    expect(docTypeForPath("/products/warehouses/count-sheet")).toBe("countSheet");
    expect(docTypeForPath("/products/warehouses/transfers/abc/print")).toBe("transfer");
    expect(docTypeForPath("/products/warehouses/transfers/new")).toBeNull();
    // Every print page there is, so a new one can't be left off the list.
    const pages = readdirSync("app/(print)", { recursive: true, encoding: "utf8" }).filter((p) => p.endsWith("page.tsx")).map(
      (p) => "/" + p.replaceAll("\\", "/").replace("/page.tsx", "").replaceAll(/\[\w+\]/g, "abc"),
    );
    expect(pages.length).toBeGreaterThan(8);
    expect(pages.filter((p) => !docTypeForPath(p))).toEqual([]);
    expect(docTypeForPath("/settings")).toBeNull();
    expect(docTypeForPath("/invoices/abc/print/../../settings")).toBeNull();
  });

  it("knows its own query keys", () => {
    expect(isPrintParam("p_hide")).toBe(true);
    expect(isPrintParam("p_render")).toBe(true);
    expect(isPrintParam("from")).toBe(false);
  });
});

describe("columns offered per document", () => {
  it("offers a marking column only when a line has it", async () => {
    const { invoiceColumns, stockColumns } = await import("@/modules/invoices/components/print-columns");
    const bare = { productRef: "P1", discountPct: "0", taxRate: "0" };
    expect(invoiceColumns([bare])).not.toContain("oemNumber");
    expect(invoiceColumns([bare, { ...bare, oemNumber: "68533273AB" }])).toContain("oemNumber");
    expect(stockColumns([{ alternativeNumber: "7BRO-1" }])).toEqual([
      "idx",
      "code",
      "description",
      "alternativeNumber",
      "warehouse",
      "qty",
    ]);
  });
});
