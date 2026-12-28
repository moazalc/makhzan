import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { makeThirdParty } from "../helpers/fixtures";
import { systemAccountId } from "@/lib/ledger/accounts";
import { getEntry, listEntries } from "@/modules/books/queries";
import { cr, dr, post, reverse } from "./helpers";

beforeEach(resetDb);

const base = { page: 1, pageSize: 25, q: "", sort: null };

describe("listEntries", () => {
  it("lists only posted entries, newest first", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const payables = await systemAccountId(prisma, "payables");
    const a = await post("2026-03-01T10:00:00Z", [dr(stock, "1"), cr(payables, "1")]);
    const b = await post("2026-03-03T10:00:00Z", [dr(stock, "2"), cr(payables, "2")]);
    const c = await post("2026-03-02T10:00:00Z", [dr(stock, "3"), cr(payables, "3")]);
    await prisma.journalEntry.create({
      data: { number: "JE-PENDING", date: new Date("2026-03-04T10:00:00Z"), period: "2026-03", kind: "MANUAL", status: "PENDING_APPROVAL", lineCount: 0 },
    });
    const { rows, total } = await listEntries(base);
    expect(rows.map((r) => r.number)).toEqual([b.number, c.number, a.number]);
    expect(total).toBe(3);
  });

  it("filters by account, party, kind and source", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const payables = await systemAccountId(prisma, "payables");
    const sales = await systemAccountId(prisma, "sales");
    const cogs = await systemAccountId(prisma, "cogs");
    const party = await makeThirdParty();
    const a = await post("2026-03-01T10:00:00Z", [dr(stock, "5"), cr(payables, "5", {}, { counterpartyId: party.id })], {
      sourceType: "RECEIPT",
      sourceId: "r1",
    });
    const b = await post("2026-03-02T10:00:00Z", [dr(cogs, "4"), cr(sales, "4")], { kind: "MANUAL" });

    const numbers = async (p: Parameters<typeof listEntries>[0]) => (await listEntries(p)).rows.map((r) => r.number);
    expect(await numbers({ ...base, accountId: stock })).toEqual([a.number]);
    expect(await numbers({ ...base, partyId: party.id })).toEqual([a.number]);
    expect(await numbers({ ...base, kinds: ["MANUAL"] })).toEqual([b.number]);
    expect(await numbers({ ...base, sources: ["RECEIPT"] })).toEqual([a.number]);
  });

  it("total is the sum of debits", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const cogs = await systemAccountId(prisma, "cogs");
    const payables = await systemAccountId(prisma, "payables");
    await post("2026-03-01T10:00:00Z", [dr(stock, "10"), dr(cogs, "5.5"), cr(payables, "15.5")]);
    const { rows } = await listEntries(base);
    expect(rows[0].totalMain.toString()).toBe("15.5");
  });

  it("searches by number and reason", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const payables = await systemAccountId(prisma, "payables");
    const a = await post("2026-03-01T10:00:00Z", [dr(stock, "1"), cr(payables, "1")], { reason: "حاوية رقم سبعة" });
    const b = await post("2026-03-02T10:00:00Z", [dr(stock, "1"), cr(payables, "1")]);
    expect((await listEntries({ ...base, q: "سبعة" })).rows.map((r) => r.number)).toEqual([a.number]);
    expect((await listEntries({ ...base, q: b.number })).rows.map((r) => r.number)).toEqual([b.number]);
  });
});

describe("listEntries search over document names", () => {
  it("finds entries by the document name the column shows, in both languages", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const payables = await systemAccountId(prisma, "payables");
    const r = await post("2026-03-01T10:00:00Z", [dr(stock, "1"), cr(payables, "1")], { sourceType: "RECEIPT", sourceId: "r1" });
    await post("2026-03-02T10:00:00Z", [dr(stock, "1"), cr(payables, "1")], { sourceType: "LANDED_COST", sourceId: "c1" });
    expect((await listEntries({ ...base, q: "استلام" })).rows.map((x) => x.number)).toEqual([r.number]);
    expect((await listEntries({ ...base, q: "goods receipt" })).rows.map((x) => x.number)).toEqual([r.number]);
  });
});

describe("getEntry", () => {
  it("returns lines, tags and the reversal link", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const payables = await systemAccountId(prisma, "payables");
    const party = await makeThirdParty({ name: "مورد التجربة" });
    const x = await post("2026-03-01T10:00:00Z", [dr(stock, "7"), cr(payables, "7", {}, { counterpartyId: party.id })]);
    const rev = await reverse(x.id, "2026-03-02T10:00:00Z");

    const entry = await getEntry(x.id);
    expect(entry?.reversedBy?.number).toBe(rev.number);
    expect((await getEntry(rev.id))?.reverses?.id).toBe(x.id);
    const payLine = entry!.lines.find((l) => l.creditMain.gt(0))!;
    expect(payLine.account.code).toBe("2100");
    expect(payLine.counterparty?.name).toBe("مورد التجربة");
  });

  it("getEntry of an unknown id is null", async () => {
    expect(await getEntry("nope")).toBeNull();
  });
});
