import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { defaultOptions, printView, type PrintOptions } from "@/lib/print/config";
import { InvoiceDocument } from "@/modules/invoices/components/invoice-document";
import { StockDocument } from "@/modules/invoices/components/stock-document";
import { TransferDocument } from "@/modules/warehouses/components/transfer-document";

// ---------------------------------------------------------------------------
// The print screen's choices, as they land on paper. Pure markup: the
// documents are functions of their props, so no database and no Chromium.
// ---------------------------------------------------------------------------

const PARTY = {
  code: "C0001",
  name: "مؤسسة النور",
  email: null,
  phone: null,
  addressLine1: null,
  addressLine2: null,
  city: null,
  state: null,
  postalCode: null,
  country: null,
};

const INVOICE = {
  ref: "INV-1",
  number: "INV-0001",
  vendorRef: null,
  direction: "SALE" as const,
  type: "INVOICE" as const,
  status: "VALIDATED",
  currency: "LYD",
  date: new Date("2026-10-22T00:00:00Z"),
  dueDate: null,
  discountPct: "0",
  subtotal: "260",
  taxTotal: "0",
  total: "260",
  paidAmount: "0",
  note: "Check the goods on delivery",
  delivery: null,
  lines: [
    {
      id: "l1",
      productRef: "P-1042",
      alternativeNumber: "7BRO-022-CHR-LH",
      oemNumber: "68533273AB",
      manufacturer: "سبعة برو",
      manufacturerEn: "7BRO",
      description: "Portland cement 50 kg",
      quantity: "40",
      unitPrice: "6.5",
      discountPct: "0",
      taxRate: "0",
      lineSubtotal: "260",
      lineTotal: "260",
    },
  ],
};

async function invoice(over: Partial<PrintOptions> = {}, extra: { terms?: string; stamp?: string } = {}) {
  const dict = await getDictionary("en");
  const opts = { ...defaultOptions("invoice", { lang: "en" }), ...over };
  return renderToStaticMarkup(
    <InvoiceDocument
      invoice={INVOICE}
      org={null}
      customer={PARTY}
      locale="en"
      calendar="gregorian"
      dict={dict}
      print={{ view: printView("invoice", opts), ...extra }}
    />,
  );
}

describe("printing an invoice with options", () => {
  it("prints every column by default, including the code", async () => {
    const html = await invoice();
    expect(html).toContain("P-1042");
    expect(html).toContain("Unit price");
    expect(html).toContain("Amount");
  });

  it("prints the part's own markings beside our code, the brand in the document's language", async () => {
    const html = await invoice();
    expect(html).toContain("7BRO-022-CHR-LH");
    expect(html).toContain("68533273AB");
    expect(html).toContain("<bdi>7BRO</bdi>");
    expect(html).toContain(`class="doc-table doc-table-dense"`);

    const narrow = await invoice({ hidden: ["alternativeNumber", "oemNumber", "manufacturer"] });
    expect(narrow).not.toContain("68533273AB");
    expect(narrow).toContain(`class="doc-table"`);
  });

  it("drops an unticked column from header and rows", async () => {
    const html = await invoice({ hidden: ["code"] });
    expect(html).not.toContain("P-1042");
    expect(html).not.toContain(">Code<");
  });

  it("hides money columns and the totals when prices are off", async () => {
    const html = await invoice({ prices: false });
    expect(html).not.toContain("Unit price");
    expect(html).not.toContain("Subtotal");
    expect(html).not.toContain("260");
    expect(html).toContain("Portland cement 50 kg");
  });

  it("honours notes, signature and terms switches", async () => {
    const on = await invoice({}, { terms: "Goods sold are not returnable after 7 days." });
    expect(on).toContain("Check the goods on delivery");
    expect(on).toContain("Goods sold are not returnable after 7 days.");
    expect(on).toContain("Received by");

    const off = await invoice(
      { notes: false, signature: false, terms: false },
      { terms: "Goods sold are not returnable after 7 days." },
    );
    expect(off).not.toContain("Check the goods on delivery");
    expect(off).not.toContain("not returnable");
    expect(off).not.toContain("Received by");
  });

  it("prints the copy stamp and the chosen paper", async () => {
    const html = await invoice({ paper: "A5" }, { stamp: "COPY" });
    expect(html).toContain(`class="doc-copy-stamp"`);
    expect(html).toContain("COPY");
    expect(html).toContain(" doc-a5 ");
    expect(html).toContain("size: A5");
  });
});

describe("printing a delivery note with options", () => {
  it("keeps the total quantity aligned when columns are hidden", async () => {
    const dict = await getDictionary("en");
    const opts = { ...defaultOptions("delivery", { lang: "en" }), hidden: ["idx", "warehouse"] };
    const html = renderToStaticMarkup(
      <StockDocument
        doc={{
          kind: "DELIVERY",
          ref: "DN0001",
          date: new Date("2026-10-22T00:00:00Z"),
          note: null,
          sourceRef: "INV-0001",
          party: PARTY,
          lines: [
            {
              id: "l1",
              productId: "p1",
              productRef: "P0015",
              description: "Brake pad set",
              warehouseId: "w1",
              warehouse: "Main",
              quantity: "3",
              alternativeNumber: null,
              oemNumber: null,
              manufacturer: null,
              manufacturerEn: null,
            },
          ],
        }}
        org={null}
        locale="en"
        calendar="gregorian"
        dict={dict}
        print={{ view: printView("delivery", opts) }}
      />,
    );
    expect(html).not.toContain(">Main<");
    // code + description lead the quantity once # and warehouse are gone.
    expect(html).toContain('colSpan="2"');
  });
});

describe("printing a stock transfer", () => {
  const warehouse = (id: string, name: string, nameEn: string) => ({
    id,
    ref: id.toUpperCase(),
    name,
    nameEn,
    addressLine1: null,
    addressLine2: null,
    city: "طرابلس",
    state: null,
    country: null,
  });
  const DOC = {
    ref: "T0007",
    date: new Date("2026-10-22T00:00:00Z"),
    note: "Fragile",
    from: warehouse("w1", "المخزن الرئيسي", "Main store"),
    to: warehouse("w2", "فرع السوق", "Market branch"),
    by: "Ali",
    lines: [
      {
        id: "l1",
        ref: "P0015",
        label: "Brake pad set",
        quantity: "3",
        alternativeNumber: null,
        oemNumber: "04465-02220",
        manufacturer: "تويوتا",
        manufacturerEn: "Toyota",
      },
      {
        id: "l2",
        ref: "P0016",
        label: "Oil filter",
        quantity: "5",
        alternativeNumber: null,
        oemNumber: null,
        manufacturer: null,
        manufacturerEn: null,
      },
    ],
  };

  async function transfer(over: Partial<PrintOptions> = {}) {
    const dict = await getDictionary("en");
    const opts = { ...defaultOptions("transfer", { lang: "en" }), ...over };
    return renderToStaticMarkup(
      <TransferDocument
        doc={DOC}
        org={null}
        locale="en"
        calendar="gregorian"
        dict={dict}
        print={{ view: printView("transfer", opts) }}
      />,
    );
  }

  it("names both warehouses in the document's language, with the lines and their total", async () => {
    const html = await transfer();
    expect(html).toContain("Stock transfer");
    expect(html).toContain("<bdi>Main store</bdi>");
    expect(html).toContain("<bdi>Market branch</bdi>");
    // Kept left-to-right, so an Arabic page never reorders its dashed parts.
    expect(html).toContain(`<bdi dir="ltr">04465-02220</bdi>`);
    expect(html).toContain("<bdi>Toyota</bdi>");
    expect(html).toContain("Total quantity");
    expect(html).toContain(">8<");
    expect(html).toContain("Handed over by");
    expect(html).toContain("Fragile");
    // No line has an alternative number, so the column never prints.
    expect(html).not.toContain("Alternative no.");
  });

  it("honours the column, notes and signature switches", async () => {
    const html = await transfer({ hidden: ["idx", "code"], notes: false, signature: false });
    expect(html).not.toContain("P0015");
    expect(html).not.toContain("Fragile");
    expect(html).not.toContain("Handed over by");
    // description + OEM + brand lead the quantity.
    expect(html).toContain('colSpan="3"');
  });
});
