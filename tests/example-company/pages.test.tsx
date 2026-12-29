import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { open, openAll, routes, visits } from "../helpers/every-page";
import { setViewer } from "../helpers/viewer-state";
import { confirmOrder, createInvoiceFromOrder, createOrder, registerPayment, validateInvoice } from "@/modules/invoices/service";
import { at, buildExampleCompany, type Company } from "./build";
import { visitExampleCompany } from "./visit";

// What the pages, prints and exports SAY about the example company. The totals are in
// totals.test.ts; this holds the places that once showed a different figure.

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, getAll: () => [] }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NOT_FOUND"); },
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); },
  forbidden: () => { throw new Error("FORBIDDEN"); },
  usePathname: () => "/",
  useRouter: () => ({ push() {}, replace() {}, refresh() {}, back() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));

let c: Company;
beforeAll(async () => {
  c = await buildExampleCompany();
  await visitExampleCompany(c);
}, 60_000);
beforeEach(() => setViewer(c.viewer));

const plain = (html: string) =>
  html
    .replace(/<(script|style|option|svg)\b[\s\S]*?<\/\1>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/[\u00a0\u200e\u200f\u2066-\u2069]|&nbsp;/g, " ")
    .replace(/\s+/g, " ");
const page = async (name: string, params: Record<string, string> = {}, search: Record<string, string> = {}) =>
  plain(await open(routes.find((r) => r.name === name)!, params, search));
const print = (name: string, id: string) => page(name, { id }, { p_render: "1", p_lang: "en" });
const voucher = async (ref: string) =>
  print("/banking/transactions/[id]/voucher", (await prisma.accountTransaction.findFirstOrThrow({ where: { ref } })).id);

it("opens every page", async () => {
  const failed: string[] = [];
  for (const { route, report, name } of visits) await openAll(route, report, () => {}).catch((e) => failed.push(`${name}: ${e}`));
  expect(failed).toEqual([]);
}, 120_000);

describe("printed", () => {
  it("an invoice takes returns off what is due", async () => {
    const paper = await print("/invoices/[id]/print", c.sales.omarSale.id);
    expect(paper).toContain("Returned −USD 57.00");
    expect(paper).toContain("Balance due USD 0.00");
  });
  it("a rounded sale states the dinars that were paid", async () => {
    const paper = await print("/invoices/[id]/print", c.sales.roundedSale.id);
    expect(paper).toContain("Paid LYD 520.00 at Cash 7.00");
    expect(paper).toContain("Balance due USD 0.00");
  });
  it("a voucher states what it settled in its own money, in words", async () => {
    expect(await voucher("RV-2026-0006")).toContain("Allocated LYD 520.00");
    expect(await voucher("PV-2026-0008")).toContain("Allocated LYD 840.00");
    const kept = await voucher("RV-2026-0015");
    expect(kept).toContain("Settlement LYD 643.80");
    expect(kept).not.toContain("SETTLEMENT");
  });
});

describe("on screen", () => {
  it("the dashboard: no order waits, and a return is not an unpaid invoice", async () => {
    const text = await page("/");
    expect(text).not.toContain("PO0001");
    expect(text).toContain("USD 57.00 خُصم من المستحق");
    expect(text).toContain("USD 120.00 مُسترد");
  });
  it("a return paid back in dinars", async () => {
    const note = await prisma.invoice.findFirstOrThrow({ where: { number: "CN-2026-0002" } });
    expect(await page("/invoices/[id]", { id: note.id }, { tab: "payments" })).toContain("USD 120.00 LYD 840.00 · 7");
  });
  it("Omar's average invoice counts invoices, not returns", async () => {
    expect(await page("/third-parties/[id]", { id: c.parties.omar.id })).toContain("متوسط الفاتورة USD 513.00");
  });
  it("Alpha, both customer and supplier, shows the last payment", async () => {
    expect(await page("/third-parties/[id]", { id: c.parties.alpha.id })).toContain("آخر سداد: USD 700.00");
  });
});

it("exports date the 11:30 pm sale on the company's day, whatever the server's clock", async () => {
  const { GET } = await import("@/app/api/export/[resource]/route");
  const res = await GET(new Request("http://localhost/api/export/books-journal?format=csv"), {
    params: Promise.resolve({ resource: "books-journal" }),
  });
  expect(res.status).toBe(200);
  const sale = (await res.text()).split("\n").filter((l) => l.includes("INV-2026-0006"));
  expect(sale.length).toBeGreaterThan(0);
  for (const line of sale) expect(line).toContain("2026-11-30");
});

// Last: it adds a sale to the company.
it("a payment typed with an earlier date sits on that date on the customer's statement too", async () => {
  at("12-28");
  const order = await createOrder({
    customerId: c.parties.omar.id, currency: "USD", discountPct: "0",
    lines: [{ productId: c.products.pad.id, description: "Brake pad", quantity: "1", unitPrice: "30", discountPct: "0", taxRate: "0" }],
  });
  await confirmOrder(order.id);
  const invoice = await createInvoiceFromOrder(order.id);
  await validateInvoice(invoice.id);
  at("12-31");
  await registerPayment({
    customerId: c.parties.omar.id, accountId: c.accounts.safe.id, date: "2026-12-30",
    allocations: [{ invoiceId: invoice.id, amount: "30" }],
  });
  const entry = await prisma.creditEntry.findFirstOrThrow({
    where: { sourceId: invoice.id, type: "SETTLEMENT" }, include: { cashTxn: true },
  });
  expect(entry.valueDate).toEqual(entry.cashTxn!.valueDate);
  expect(entry.valueDate.toISOString().slice(0, 10)).toBe("2026-12-30");
});
