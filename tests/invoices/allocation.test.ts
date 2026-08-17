import { describe, expect, it } from "vitest";
import {
  addRemainderRow,
  allocatedFor,
  canSubmit,
  fillFromWarehouse,
  initialRows,
  productStatus,
  remainderFor,
  stockAt,
  toPayloadLines,
  type AllocProduct,
  type StockMap,
} from "@/modules/invoices/allocation";

// ---------------------------------------------------------------------------
// The allocation math behind both warehouse pickers — the delivery form
// (mode "out") and the goods-receipt form (mode "in"). It lives apart from the
// component because it is the only part with rules worth proving: the JSX
// around it renders whatever this returns.
//
// The asymmetry between the two modes is the whole point of the module. Goods
// coming IN are unconstrained — a warehouse can always accept more — so "put it
// all in one place" is always satisfiable. Goods going OUT are capped by what is
// actually on the shelf, and `deliverInvoice` further demands the picks sum to
// the invoiced quantity EXACTLY. So the same button has to mean two different
// things, and the "out" case has to be able to come up short.
// ---------------------------------------------------------------------------

const products: AllocProduct[] = [
  { productId: "cable", label: "Cable X", target: "12" },
  { productId: "router", label: "Router Y", target: "4" },
  { productId: "switch", label: "Switch Z", target: "10" },
];

// main holds enough for cable and router, but only 6 of the 10 switches.
const stock: StockMap = {
  cable: { main: "50", annex: "3" },
  router: { main: "9", annex: "0" },
  switch: { main: "6", annex: "20" },
};

describe("stockAt", () => {
  it("reads a level, and treats an unrecorded pair as zero", () => {
    expect(stockAt(stock, "cable", "main")).toBe(50);
    expect(stockAt(stock, "cable", "nowhere")).toBe(0);
    expect(stockAt(stock, "unknown", "main")).toBe(0);
  });
});

describe("initialRows", () => {
  it("prefills the full target so the user only has to name a warehouse", () => {
    const rows = initialRows({ products, mode: "in" });
    expect(rows.cable).toEqual([{ warehouseId: "", quantity: "12" }]);
    expect(rows.switch).toEqual([{ warehouseId: "", quantity: "10" }]);
  });

  it("prefills the same way going out — stock only binds once a warehouse is named", () => {
    const rows = initialRows({ products, mode: "out" });
    expect(rows.switch).toEqual([{ warehouseId: "", quantity: "10" }]);
  });
});

describe("fillFromWarehouse, mode in", () => {
  it("puts every full outstanding quantity into the chosen warehouse", () => {
    const rows = fillFromWarehouse({ products, stock, mode: "in", warehouseId: "annex" });
    expect(rows.cable).toEqual([{ warehouseId: "annex", quantity: "12" }]);
    expect(rows.router).toEqual([{ warehouseId: "annex", quantity: "4" }]);
    // Receiving is not capped by what is already on hand there.
    expect(rows.switch).toEqual([{ warehouseId: "annex", quantity: "10" }]);
  });

  it("collapses a half-finished manual split back to one row, so it doubles as an undo", () => {
    const rows = fillFromWarehouse({ products, stock, mode: "in", warehouseId: "main" });
    expect(rows.switch).toHaveLength(1);
  });
});

describe("fillFromWarehouse, mode out", () => {
  it("caps each product at what that warehouse can actually ship", () => {
    const rows = fillFromWarehouse({ products, stock, mode: "out", warehouseId: "main" });
    expect(rows.cable).toEqual([{ warehouseId: "main", quantity: "12" }]);
    expect(rows.router).toEqual([{ warehouseId: "main", quantity: "4" }]);
    // Only 6 of the 10 switches are there. Take the 6, leave 4 outstanding —
    // rather than writing 10 the server would reject as INSUFFICIENT_STOCK.
    expect(rows.switch).toEqual([{ warehouseId: "main", quantity: "6" }]);
  });

  it("leaves a product the warehouse cannot help with entirely unassigned", () => {
    // Nothing is in annex for the router, so naming annex there would be a row
    // that looks answered and ships zero. Better it reads as still-to-do.
    const rows = fillFromWarehouse({ products, stock, mode: "out", warehouseId: "annex" });
    expect(rows.router).toEqual([{ warehouseId: "", quantity: "" }]);
    expect(rows.cable).toEqual([{ warehouseId: "annex", quantity: "3" }]);
  });
});

describe("allocatedFor and remainderFor", () => {
  it("sums the rows, ignoring blanks and unparseable entries", () => {
    expect(
      allocatedFor([
        { warehouseId: "main", quantity: "6" },
        { warehouseId: "annex", quantity: "4" },
        { warehouseId: "", quantity: "" },
        { warehouseId: "", quantity: "abc" },
      ]),
    ).toBe(10);
  });

  it("reports what is still owed, and never goes negative on an over-allocation", () => {
    expect(remainderFor("10", [{ warehouseId: "main", quantity: "6" }])).toBe(4);
    expect(remainderFor("10", [{ warehouseId: "main", quantity: "14" }])).toBe(0);
  });
});

describe("addRemainderRow", () => {
  it("seeds the next row with exactly what is left, so the shortfall is one click", () => {
    const rows = addRemainderRow("10", [{ warehouseId: "main", quantity: "6" }]);
    expect(rows).toEqual([
      { warehouseId: "main", quantity: "6" },
      { warehouseId: "", quantity: "4" },
    ]);
  });

  it("adds a blank row when nothing is outstanding", () => {
    const rows = addRemainderRow("10", [{ warehouseId: "main", quantity: "10" }]);
    expect(rows[1]).toEqual({ warehouseId: "", quantity: "" });
  });
});

describe("productStatus", () => {
  it("distinguishes the four states a product can be in", () => {
    expect(productStatus("10", [])).toBe("empty");
    expect(productStatus("10", [{ warehouseId: "main", quantity: "6" }])).toBe("short");
    expect(productStatus("10", [{ warehouseId: "main", quantity: "10" }])).toBe("complete");
    expect(productStatus("10", [{ warehouseId: "main", quantity: "11" }])).toBe("over");
  });
});

describe("canSubmit, mode out", () => {
  // deliverInvoice throws DELIVERY_MISMATCH unless every product is matched
  // exactly, so a partial delivery must not be submittable at all.
  const full = fillFromWarehouse({ products, stock, mode: "out", warehouseId: "main" });

  it("refuses while any product is short", () => {
    expect(canSubmit({ products, rows: full, mode: "out" })).toBe(false);
  });

  it("accepts once the shortfall is covered from a second warehouse", () => {
    const rows = { ...full, switch: addRemainderRow("10", full.switch) };
    rows.switch[1] = { warehouseId: "annex", quantity: "4" };
    expect(canSubmit({ products, rows, mode: "out" })).toBe(true);
  });

  it("refuses a quantity typed against no warehouse", () => {
    const rows = { ...full, switch: [{ warehouseId: "", quantity: "10" }] };
    expect(canSubmit({ products, rows, mode: "out" })).toBe(false);
  });

  it("refuses a pick larger than the shelf holds, when stock is supplied", () => {
    // main has 6 switches. Matching the invoice out of main alone would sum
    // correctly and then die in the transaction as INSUFFICIENT_STOCK.
    const rows = { ...full, switch: [{ warehouseId: "main", quantity: "10" }] };
    expect(canSubmit({ products, rows, mode: "out" })).toBe(true);
    expect(canSubmit({ products, rows, mode: "out", stock })).toBe(false);
  });

  it("refuses an over-allocation even though the total would otherwise match", () => {
    const rows = {
      ...full,
      switch: [
        { warehouseId: "main", quantity: "12" },
        { warehouseId: "annex", quantity: "-2" },
      ],
    };
    expect(canSubmit({ products, rows, mode: "out" })).toBe(false);
  });
});

describe("canSubmit, mode in", () => {
  it("accepts a short shipment — the rest stays outstanding for a later receipt", () => {
    const rows = {
      cable: [{ warehouseId: "main", quantity: "5" }],
      router: [{ warehouseId: "", quantity: "" }],
      switch: [{ warehouseId: "", quantity: "" }],
    };
    expect(canSubmit({ products, rows, mode: "in" })).toBe(true);
  });

  it("refuses an empty form — a receipt of nothing is not a receipt", () => {
    const rows = {
      cable: [{ warehouseId: "", quantity: "" }],
      router: [{ warehouseId: "", quantity: "" }],
      switch: [{ warehouseId: "", quantity: "" }],
    };
    expect(canSubmit({ products, rows, mode: "in" })).toBe(false);
  });

  it("refuses more than was ordered", () => {
    const rows = {
      cable: [{ warehouseId: "main", quantity: "13" }],
      router: [{ warehouseId: "", quantity: "" }],
      switch: [{ warehouseId: "", quantity: "" }],
    };
    expect(canSubmit({ products, rows, mode: "in" })).toBe(false);
  });
});

describe("toPayloadLines", () => {
  it("drops blank and zero rows, so a skipped product simply does not appear", () => {
    const lines = toPayloadLines({
      cable: [
        { warehouseId: "main", quantity: "6" },
        { warehouseId: "annex", quantity: "6" },
      ],
      router: [{ warehouseId: "main", quantity: "0" }],
      switch: [{ warehouseId: "", quantity: "" }],
    });
    expect(lines).toEqual([
      { productId: "cable", warehouseId: "main", quantity: "6" },
      { productId: "cable", warehouseId: "annex", quantity: "6" },
    ]);
  });
});
