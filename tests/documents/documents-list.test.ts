import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asUser, asSuperAdmin } from "../helpers/auth";
import { makeProduct, makeThirdParty } from "../helpers/fixtures";
import {
  ATTACHABLE,
  ATTACHABLE_TYPES,
  ATTACHMENT_MODULES,
  typesInModule,
  visibleAttachableTypes,
  type AttachableType,
} from "@/lib/attachments/entities";
import { modules } from "@/lib/navigation";
import { listDocuments, getVisibleTypes } from "@/modules/documents/service";

// ---------------------------------------------------------------------------
// The Documents list makes one security claim, and it is a load-bearing one:
// that a cross-module table of every file in the app leaks nothing, WITHOUT a
// permission key of its own.
//
// The claim rests entirely on the query being narrowed to the entity types the
// viewer may read. So these tests are mostly about what is ABSENT — and not
// only from the rows: a count or a byte total computed over a wider `where`
// would disclose that somebody else's paperwork exists, which is most of what
// an attacker wanted to know. Each is asserted separately for that reason.
// ---------------------------------------------------------------------------

/** An attachment row, arranged directly — the "given", not the thing under test. */
let seq = 0;
function attach(entityType: AttachableType, entityId: string, size = 1_000) {
  seq += 1;
  return prisma.attachment.create({
    data: {
      entityType,
      entityId,
      kind: "DOCUMENT",
      path: `attachment/test/${seq}.pdf`,
      mime: "application/pdf",
      size,
      originalName: `file-${seq}.pdf`,
    },
  });
}

const LIST = { page: 1, pageSize: 20, q: "", sort: null };

describe("the attachable registry is internally consistent", () => {
  it("gives every attachable type a module the nav registry knows", () => {
    const navIds = new Set(modules.map((m) => m.id));
    for (const type of ATTACHABLE_TYPES) {
      const moduleId = ATTACHABLE[type].module;
      // Both directions matter: the value must be a declared module id, AND
      // that id must be a real module — the filter builds its labels by looking
      // it up in the nav registry, and a miss would render a blank chip.
      expect(ATTACHMENT_MODULES).toContain(moduleId);
      expect(navIds.has(moduleId)).toBe(true);
    }
  });

  it("partitions every type across the modules exactly once", () => {
    const grouped = ATTACHMENT_MODULES.flatMap(typesInModule);
    expect(grouped.toSorted()).toEqual([...ATTACHABLE_TYPES].toSorted());
  });

  it("names every type for the filter in both languages", () => {
    for (const type of ATTACHABLE_TYPES) {
      expect(ATTACHABLE[type].typeLabel.en.length).toBeGreaterThan(0);
      expect(ATTACHABLE[type].typeLabel.ar.length).toBeGreaterThan(0);
    }
  });
});

describe("visibleAttachableTypes", () => {
  it("returns only the types whose read key the viewer holds", () => {
    const types = visibleAttachableTypes((key) => key === "third-parties:read");
    expect(types).toEqual(["ThirdParty"]);
  });

  it("returns nothing for a viewer holding nothing", () => {
    expect(visibleAttachableTypes(() => false)).toEqual([]);
  });
});

describe("the Documents list shows only what the viewer could already open", () => {
  let partyId: string;
  let productId: string;

  beforeEach(async () => {
    await resetDb();
    const [party, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    partyId = party.id;
    productId = product.id;
    // Two files of different sizes, so the byte total is a distinguishing
    // number rather than a coincidence of equal rows.
    await attach("ThirdParty", partyId, 1_000);
    await attach("Product", productId, 9_000);
  });

  it("gives a super admin everything", async () => {
    await asSuperAdmin();
    const result = await listDocuments(LIST);
    expect(result.total).toBe(2);
    expect(result.totalSize).toBe(10_000);
  });

  it("hides the rows of a type the viewer cannot read", async () => {
    await asUser(["third-parties:read"]);
    const result = await listDocuments(LIST);
    expect(result.rows.map((row) => row.entityType)).toEqual(["ThirdParty"]);
  });

  it("keeps the count and the byte total inside the same narrowing", async () => {
    await asUser(["third-parties:read"]);
    const result = await listDocuments(LIST);
    // The product's 9,000 bytes must not appear in either figure — a total
    // computed over an unnarrowed `where` would disclose that it exists.
    expect(result.total).toBe(1);
    expect(result.totalSize).toBe(1_000);
  });

  it("returns an empty table, not an error, for a viewer with no access", async () => {
    await asUser([]);
    await expect(listDocuments(LIST)).resolves.toEqual({
      rows: [],
      total: 0,
      totalSize: 0,
    });
  });

  it("cannot be widened by asking for a type the viewer lacks", async () => {
    await asUser(["third-parties:read"]);
    // The hand-edited URL: `?type=Product`. The type filter INTERSECTS the
    // permitted set, so this narrows to nothing rather than reaching Products.
    const result = await listDocuments({ ...LIST, entityType: ["Product"] });
    expect(result.rows).toEqual([]);
    expect(result.total).toBe(0);
  });

  it("cannot be widened by asking for a module the viewer lacks", async () => {
    await asUser(["third-parties:read"]);
    const result = await listDocuments({ ...LIST, module: ["products"] });
    expect(result.total).toBe(0);
  });

  it("filters to one module", async () => {
    await asSuperAdmin();
    const result = await listDocuments({ ...LIST, module: ["products"] });
    expect(result.rows.map((row) => row.entityType)).toEqual(["Product"]);
  });

  it("exposes the viewer's own type set for the filter chips", async () => {
    await asUser(["products:read", "third-parties:read"]);
    expect((await getVisibleTypes()).toSorted()).toEqual(["Product", "ThirdParty"]);
  });
});

describe("the attached-to column", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("identifies the parent record and links to its page", async () => {
    await asSuperAdmin();
    const party = await makeThirdParty({ name: "شركة النور" });
    await attach("ThirdParty", party.id);

    const { rows } = await listDocuments(LIST);
    expect(rows[0].entity).toEqual({
      label: "شركة النور",
      href: `/third-parties/${party.id}`,
    });
  });

  it("resolves several types in one page", async () => {
    await asSuperAdmin();
    const [party, product] = await Promise.all([makeThirdParty(), makeProduct()]);
    await attach("ThirdParty", party.id);
    await attach("Product", product.id);

    const { rows } = await listDocuments(LIST);
    // Every row identified — the grouped lookup must not drop a type because
    // another type's batch happened to run first.
    expect(rows.every((row) => row.entity !== null)).toBe(true);
  });

  it("reports a file whose record was deleted rather than hiding it", async () => {
    await asSuperAdmin();
    const party = await makeThirdParty();
    await attach("ThirdParty", party.id);
    // The pair is not a foreign key, so nothing cascades: only the parent's own
    // delete command clears its files. A parent removed any other way strands
    // them, and this list is the one screen where that becomes visible.
    await prisma.thirdParty.delete({ where: { id: party.id } });

    const { rows, total } = await listDocuments(LIST);
    expect(total).toBe(1);
    expect(rows[0].entity).toBeNull();
  });
});
