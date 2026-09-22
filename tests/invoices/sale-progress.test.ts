import { describe, expect, it } from "vitest";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { saleSteps } from "@/modules/invoices/components/sale-progress";

// ---------------------------------------------------------------------------
// The order → invoice → delivered → paid line shown on both the order and the
// invoice page. Pure, so its rules are pinned here rather than through a page.
// ---------------------------------------------------------------------------

const date = new Date("2026-09-12T10:00:00.000Z");

async function steps(over: Partial<Parameters<typeof saleSteps>[0]>) {
  const t = (await getDictionary("en")).invoices.sale.progress;
  return saleSteps({
    order: { id: "o1", ref: "SO-0412", status: "CONFIRMED", date },
    invoice: null,
    hasGoods: true,
    locale: "en",
    calendar: "gregorian",
    t,
    ...over,
  });
}

const invoice = {
  id: "i1",
  label: "INV-0931",
  status: "VALIDATED",
  date,
  validatedAt: date,
  deliveredAt: null,
  total: "2300",
  paid: "0",
  currency: "LYD",
  settled: false,
};

describe("saleSteps", () => {
  it("a confirmed order with no invoice is waiting to be billed", async () => {
    const s = await steps({});
    expect(s.map((x) => [x.key, x.state])).toEqual([
      ["order", "done"],
      ["invoice", "todo"],
      ["delivery", "todo"],
      ["payment", "todo"],
    ]);
  });

  it("an invoiced, part-paid, undelivered sale says exactly that", async () => {
    const s = await steps({ invoice: { ...invoice, paid: "1000", status: "PARTIALLY_PAID" } });
    expect(s.find((x) => x.key === "invoice")?.state).toBe("done");
    expect(s.find((x) => x.key === "delivery")?.state).toBe("todo");
    const pay = s.find((x) => x.key === "payment")!;
    expect(pay.state).toBe("partial");
    expect(pay.label).toContain("of");
  });

  it("leaves out the delivery step for a sale with no stock on it, and the order step for a direct invoice", async () => {
    const s = await steps({ order: null, hasGoods: false, invoice: { ...invoice, settled: true, status: "PAID", paid: "2300" } });
    expect(s.map((x) => [x.key, x.state])).toEqual([
      ["invoice", "done"],
      ["payment", "done"],
    ]);
  });

  it("marks every later step cancelled when the invoice was cancelled", async () => {
    const s = await steps({ invoice: { ...invoice, status: "CANCELLED" } });
    expect(s.slice(1).every((x) => x.state === "cancelled")).toBe(true);
  });
});
