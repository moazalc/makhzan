import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeThirdParty } from "../helpers/fixtures";
import {
  ThirdPartyError,
  archiveThirdParty,
  ensureWalkInParty,
  listThirdParties,
  updateThirdParty,
} from "@/modules/third-parties/service";

// ---------------------------------------------------------------------------
// The walk-in party — the one account a counter sale is booked against.
//
// Its whole safety story rests on it being ONE row that can never hold a
// balance. "One row" is enforced by the database rather than by convention,
// because the day a second one appears is the day half the counter takings
// stop showing up in the filter everyone uses to count them.
// ---------------------------------------------------------------------------

const params = { page: 1, pageSize: 20, q: "", sort: null };

describe("the walk-in party", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("creates one on demand and returns the same one every time after", async () => {
    const first = await ensureWalkInParty();
    const second = await ensureWalkInParty();

    expect(second.id).toBe(first.id);
    expect(first.isWalkIn).toBe(true);
    expect(first.isCustomer).toBe(true);
    expect(await prisma.thirdParty.count({ where: { isWalkIn: true } })).toBe(1);
  });

  it("cannot be joined by a second walk-in party", async () => {
    await ensureWalkInParty();
    // Enforced in the schema, not in a service check — a second row created by
    // a script, a seed or a future import must fail just as hard.
    await expect(makeThirdParty({ isWalkIn: true })).rejects.toThrow();
  });

  it("stays out of the address book", async () => {
    const walkIn = await ensureWalkInParty();
    const real = await makeThirdParty();

    const { rows, total } = await listThirdParties(params);
    expect(rows.map((r) => r.id)).toEqual([real.id]);
    expect(total).toBe(1);
    expect(rows.map((r) => r.id)).not.toContain(walkIn.id);
  });

  it("cannot be archived", async () => {
    const walkIn = await ensureWalkInParty();
    // Archiving it would take the counter offline with no error anyone could
    // read — the sale would just stop finding a customer to book against.
    await expect(archiveThirdParty(walkIn.id)).rejects.toThrow(ThirdPartyError);
    expect((await prisma.thirdParty.findUniqueOrThrow({ where: { id: walkIn.id } })).status).toBe(
      "ACTIVE",
    );
  });

  it("cannot be edited into an ordinary customer", async () => {
    const walkIn = await ensureWalkInParty();
    await expect(
      updateThirdParty(walkIn.id, {
        kind: "COMPANY",
        name: "Someone real",
        isCustomer: true,
        isVendor: false,
      }),
    ).rejects.toThrow(ThirdPartyError);
  });
});
