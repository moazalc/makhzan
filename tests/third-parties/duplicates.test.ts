import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import {
  archiveThirdParty,
  createThirdParty,
  ensureWalkInParty,
  findPartyDuplicates,
} from "@/modules/third-parties/service";
import type { ThirdPartyInput } from "@/modules/third-parties/schema";
import { partyDupeKeys } from "@/modules/third-parties/dedupe";

// ---------------------------------------------------------------------------
// Duplicate detection for third parties, end to end against the database.
//
// The keys themselves are pinned in tests/dupe-keys.test.ts and the field list
// in tests/third-parties/dedupe.test.ts; what is proven HERE is that a create
// actually writes the keys, and that an overlap query finds them again. Those
// are two different failures — a perfect normalizer whose output never reaches
// a column detects nothing, and says nothing while doing so.
//
// The check is a WARNING, not a rule: nothing in this file asserts that a
// create is refused, because none is. See duplicate-override.test.ts for what
// the action does with the answer.
// ---------------------------------------------------------------------------

const company = (over: Partial<ThirdPartyInput> = {}): ThirdPartyInput =>
  ({
    kind: "COMPANY",
    name: "شركة النور",
    isCustomer: true,
    isVendor: false,
    ...over,
  }) as ThirdPartyInput;

describe("findPartyDuplicates", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("finds a party whose name differs only by orthography", async () => {
    const existing = await createThirdParty(company({ name: "شركة النور" }));

    // ة → ه, and a stray double space. One company, two typists.
    const found = await findPartyDuplicates(
      company({ name: "شركه  النور" }),
    );

    expect(found.map((p) => p.id)).toEqual([existing.id]);
  });

  it("says which kind of field matched", async () => {
    await createThirdParty(company({ name: "شركة النور", phone: "0912345678" }));

    const found = await findPartyDuplicates(company({ name: "اسم اخر", phone: "+218 91 234 5678" }));

    expect(found).toHaveLength(1);
    expect(found[0].matchedOn).toEqual(["phone"]);
  });

  it("reports every kind that matched, not just the first", async () => {
    await createThirdParty(
      company({ name: "شركة النور", phone: "0912345678", email: "a@nour.ly" }),
    );

    const found = await findPartyDuplicates(
      company({ name: "شركه النور", phone: "0912345678", email: "a@nour.ly" }),
    );

    expect(found[0].matchedOn.sort()).toEqual(["email", "name", "phone"]);
  });

  it("matches a phone against the other record's mobile box", async () => {
    const existing = await createThirdParty(
      company({ name: "شركة النور", mobile: "0912345678" }),
    );

    const found = await findPartyDuplicates(
      company({ name: "اسم مختلف", phone: "0912345678" }),
    );

    expect(found.map((p) => p.id)).toEqual([existing.id]);
  });

  it("finds an ARCHIVED party and surfaces its status", async () => {
    // The case the whole feature exists for: re-creating a customer somebody
    // archived splits their receivable across two accounts. The right move is
    // to restore, which nobody can do without being told the row is there.
    const existing = await createThirdParty(company({ name: "شركة النور" }));
    await archiveThirdParty(existing.id);

    const found = await findPartyDuplicates(company({ name: "شركة النور" }));

    expect(found.map((p) => p.id)).toEqual([existing.id]);
    expect(found[0].status).toBe("ARCHIVED");
  });

  it("ignores a party that shares nothing", async () => {
    await createThirdParty(company({ name: "شركة الفجر", phone: "0911111111" }));

    expect(
      await findPartyDuplicates(company({ name: "شركة النور", phone: "0922222222" })),
    ).toEqual([]);
  });

  it("never offers the walk-in party as a duplicate", async () => {
    // It is hidden from the address book everywhere else; surfacing it here
    // would invite somebody to "merge" the counter account into a customer.
    const walkIn = await ensureWalkInParty();
    // `ensureWalkInParty` writes the row directly rather than through `toData`,
    // so it starts with no keys and would be missed for that reason alone —
    // which would make this test pass without proving anything. The backfill
    // DOES key it, so key it here too and test the exclusion that will then be
    // the only thing keeping it out.
    await prisma.thirdParty.update({
      where: { id: walkIn.id },
      data: { dupeKeys: partyDupeKeys({ name: walkIn.name }) },
    });

    const found = await findPartyDuplicates(company({ name: walkIn.name }));

    expect(found).toEqual([]);
  });

  it("matches nobody when the new party has no identifying field to key", async () => {
    // Two parties with a blank phone must not match on the blank.
    await createThirdParty(company({ name: "شركة النور" }));

    const found = await findPartyDuplicates(company({ name: undefined }));

    expect(found).toEqual([]);
  });

  it("writes the keys on create, so the second party finds the first", async () => {
    const first = await createThirdParty(company({ name: "شركة النور" }));

    const row = await prisma.thirdParty.findUniqueOrThrow({ where: { id: first.id } });
    expect(row.dupeKeys).toContain("name:شركه النور");
  });
});
