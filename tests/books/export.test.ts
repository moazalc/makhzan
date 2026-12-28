import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { systemAccountId } from "@/lib/ledger/accounts";
import { EXPORTABLES } from "@/lib/export/registry";
import { ExportInputError } from "@/lib/export/types";
import { cr, dr, post } from "./helpers";

beforeEach(resetDb);

type Loaded = { rows: Record<string, unknown>[]; total: number };
const load = (key: string, raw: Record<string, string>, page = 1, pageSize = 1000) =>
  EXPORTABLES[key].load({ raw, params: { page, pageSize, q: "", sort: null } }) as unknown as Promise<Loaded>;

describe("books exports", () => {
  it("books-journal exports the filtered list", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const payables = await systemAccountId(prisma, "payables");
    await post("2026-03-01T10:00:00Z", [dr(stock, "1"), cr(payables, "1")]);
    const m = await post("2026-03-02T10:00:00Z", [dr(stock, "2"), cr(payables, "2")], { kind: "MANUAL" });
    const { rows, total } = await load("books-journal", { kind: "MANUAL" });
    expect(total).toBe(1);
    expect(rows.map((r) => r.number)).toEqual([m.number]);
  });

  it("books-ledger needs an accountId", async () => {
    await expect(load("books-ledger", {})).rejects.toBeInstanceOf(ExportInputError);
  });

  it("books-ledger starts with the opening row", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const payables = await systemAccountId(prisma, "payables");
    await post("2026-01-05T10:00:00Z", [dr(stock, "10"), cr(payables, "10")]);
    await post("2026-02-05T10:00:00Z", [dr(stock, "3"), cr(payables, "3")]);
    const { rows, total } = await load("books-ledger", { accountId: stock, from: "2026-02", to: "2026-02" });
    expect(total).toBe(1);
    expect(rows.map((r) => r.opening)).toEqual([true, false]);
    expect(String(rows[0].runningMain)).toBe("10");
    expect(String(rows[1].runningMain)).toBe("13");
  });

  it("books-ledger chunks keep one opening row and a continuous balance", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const payables = await systemAccountId(prisma, "payables");
    for (let i = 1; i <= 25; i++) {
      await post(`2026-01-${String(i).padStart(2, "0")}T10:00:00Z`, [dr(stock, `${i}`), cr(payables, `${i}`)]);
    }
    const raw = { accountId: stock, from: "2026-01", to: "2026-01" };
    const pages = [await load("books-ledger", raw, 1, 10), await load("books-ledger", raw, 2, 10), await load("books-ledger", raw, 3, 10)];
    const all = pages.flatMap((p) => p.rows);
    expect(all.filter((r) => r.opening)).toHaveLength(1);
    expect(all.filter((r) => !r.opening)).toHaveLength(25);
    const p1Last = pages[0].rows.at(-1)!;
    const p2First = pages[1].rows[0];
    expect(String(p2First.runningMain)).toBe(String((p1Last.runningMain as { plus(x: unknown): unknown }).plus(p2First.debitMain)));
  });

  it("books-trial-balance exports every row plus the prior-years line", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const sales = await systemAccountId(prisma, "sales");
    await post("2025-06-05T10:00:00Z", [dr(stock, "8"), cr(sales, "8")]);
    const { rows, total } = await load("books-trial-balance", { from: "2026-01", to: "2026-01" });
    expect(total).toBe(3);
    expect(rows.map((r) => r.accountId)).toContain(null);
  });

  it("books-trial-balance returns nothing after the first chunk", async () => {
    const stock = await systemAccountId(prisma, "stock");
    const sales = await systemAccountId(prisma, "sales");
    await post("2026-01-05T10:00:00Z", [dr(stock, "8"), cr(sales, "8")]);
    const { rows } = await load("books-trial-balance", { from: "2026-01", to: "2026-01" }, 2);
    expect(rows).toHaveLength(0);
  });

  it("every books export requires books:read", () => {
    for (const key of ["books-journal", "books-ledger", "books-trial-balance"]) {
      expect(EXPORTABLES[key]?.permission).toBe("books:read");
    }
  });
});
