import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import { listCreditBalances } from "@/modules/banking/service";
import { creditFilters } from "@/modules/banking/filters";
import { parseFilters } from "@/components/data-table/parse-filters";

// ---------------------------------------------------------------------------
// The filter chips on /banking/credit. The list is one row per (party,
// currency, direction), so without them "who owes me, in dinars" means reading
// every page — and settled rows stay on file forever (a balance is zeroed, not
// deleted), which is what the "outstanding only" chip is for.
//
// Asserted through `parseFilters` as well as the service, because the URL is
// the only way a chip reaches the query: a def whose id doesn't match the
// param the page reads is a chip that silently does nothing.
// ---------------------------------------------------------------------------

const params = { page: 1, pageSize: 50, q: "", sort: null };

async function balance(
  name: string,
  currency: "LYD" | "USD",
  direction: "RECEIVABLE" | "PAYABLE",
  amount: string,
) {
  const party = await makeThirdParty({ name });
  await prisma.creditBalance.create({
    data: { counterpartyId: party.id, currency, direction, balance: dec(amount) },
  });
  return party;
}

async function seed() {
  await balance("مدين بالدينار", "LYD", "RECEIVABLE", "1000");
  await balance("مدين بالدولار", "USD", "RECEIVABLE", "500");
  await balance("دائن بالدينار", "LYD", "PAYABLE", "300");
  await balance("مسدد", "LYD", "RECEIVABLE", "0");
}

const names = (rows: { counterparty: { name: string } }[]) =>
  rows.map((row) => row.counterparty.name).sort();

describe("credit balance filters", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("narrows to one direction", async () => {
    await seed();
    const { rows, total } = await listCreditBalances({
      ...params,
      direction: ["PAYABLE"],
    });
    expect(total).toBe(1);
    expect(names(rows)).toEqual(["دائن بالدينار"]);
  });

  it("narrows to a set of currencies", async () => {
    await seed();
    const { rows } = await listCreditBalances({ ...params, currency: ["USD"] });
    expect(names(rows)).toEqual(["مدين بالدولار"]);
  });

  it("combines direction and currency", async () => {
    await seed();
    const { rows } = await listCreditBalances({
      ...params,
      direction: ["RECEIVABLE"],
      currency: ["LYD"],
    });
    // The settled LYD receivable is still a receivable — only the outstanding
    // chip removes it.
    expect(names(rows)).toEqual(["مدين بالدينار", "مسدد"]);
  });

  it("hides settled rows when asked for outstanding only", async () => {
    await seed();
    const { rows, total } = await listCreditBalances({ ...params, outstanding: true });
    expect(total).toBe(3);
    expect(names(rows)).not.toContain("مسدد");
  });

  it("counts and rows agree under a filter", async () => {
    await seed();
    const { rows, total } = await listCreditBalances({
      ...params,
      pageSize: 2,
      outstanding: true,
    });
    expect(total).toBe(3);
    expect(rows).toHaveLength(2);
  });

  it("reads the chips off the URL the page reads", async () => {
    const filters = parseFilters(
      { direction: "PAYABLE,RECEIVABLE", currency: "USD", outstanding: "1" },
      creditFilters,
    );
    expect(filters.direction.values.sort()).toEqual(["PAYABLE", "RECEIVABLE"]);
    expect(filters.currency.values).toEqual(["USD"]);
    expect(filters.outstanding.values).toEqual(["1"]);
  });

  it("ignores values that aren't options", async () => {
    await seed();
    const filters = parseFilters({ direction: "SIDEWAYS", currency: "XXX" }, creditFilters);
    expect(filters.direction.values).toEqual([]);

    const { total } = await listCreditBalances({
      ...params,
      direction: filters.direction.values as never,
      currency: filters.currency.values as never,
    });
    expect(total).toBe(4); // an unparseable chip narrows nothing
  });
});
