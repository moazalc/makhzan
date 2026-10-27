import { beforeEach, describe, expect, it } from "vitest";
import { resetDb, prisma } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { put, remove } from "@/lib/storage";
import { buildTemplate } from "@/lib/import/template";
import { openImport } from "@/lib/import/session";
import { planImport, type ImportPlan } from "@/lib/import/plan";
import { commitImport } from "@/lib/import/commit";
import { productImportResource } from "@/modules/products/import";
import type { PermissionKey } from "@/lib/rbac/permissions";

// ---------------------------------------------------------------------------
// Permissions (spec §10, D52, D59).
//
// Every entry point enforces BOTH `data:import` and the resource's own
// `:create`, because they are different amounts of trust: reading three hundred
// products one at a time and creating three hundred at once are not the same
// act, which is the reasoning `data:export` already stands on.
//
// A mapped quantity column adds `stock:adjust` and specifically NOT
// `stock:adjust-count` — an opening balance on a product that did not exist a
// second ago is a receipt, not an assertion about what is on a shelf.
//
// The guards live in lib/import/*, not in the actions or the routes: the
// service is the authoritative check and the route's own pair only decides
// whether the denial renders as a 403.
// ---------------------------------------------------------------------------

const IMPORTER: PermissionKey[] = ["data:import", "products:create", "products:read"];

const HEADERS = ["label", "sellPrice", "quantity"];

async function planAs(rows: string[][]): Promise<ImportPlan> {
  return planImport({
    resource: productImportResource,
    headers: HEADERS,
    rows,
    mapping: ["label", "sellPrice", "quantity"],
  });
}

/** A plan built as an admin, so a later commit tests only the commit's guard. */
async function planAsAdmin(rows: string[][]): Promise<ImportPlan> {
  await asSuperAdmin();
  return planAs(rows);
}

async function makeWarehouse(): Promise<string> {
  const row = await prisma.warehouse.create({
    data: { ref: "W0001", name: "المستودع الرئيسي", status: "ACTIVE", isDefault: true },
  });
  return row.id;
}

beforeEach(async () => {
  await resetDb();
});

describe("every entry point needs both keys", () => {
  const entries: {
    name: string;
    run: () => Promise<unknown>;
  }[] = [
    {
      name: "template download",
      run: () => buildTemplate(productImportResource, "en"),
    },
    {
      name: "plan",
      run: () => planAs([["فلتر", "45", ""]]),
    },
  ];

  for (const entry of entries) {
    it(`${entry.name} rejects without data:import`, async () => {
      await asUser(["products:create", "products:read"]);
      await expect(entry.run()).rejects.toBeInstanceOf(ForbiddenError);
    });

    it(`${entry.name} rejects without products:create`, async () => {
      await asUser(["data:import", "products:read"]);
      await expect(entry.run()).rejects.toBeInstanceOf(ForbiddenError);
    });

    it(`${entry.name} passes with both`, async () => {
      await asUser(IMPORTER);
      await expect(entry.run()).resolves.toBeDefined();
    });
  }
});

describe("reading the uploaded file", () => {
  async function upload(): Promise<{ token: string; name: string }> {
    const csv = new File(
      [new TextEncoder().encode("label,sellPrice\nفلتر زيت,45\n")],
      "catalogue.csv",
      { type: "text/csv" },
    );
    await asSuperAdmin();
    const stored = await put("import", csv);
    return { token: stored.path, name: stored.originalName };
  }

  it("rejects without data:import, and reads with it", async () => {
    const file = await upload();

    await asUser(["products:create", "products:read"]);
    await expect(
      openImport({ resource: productImportResource, token: file.token, fileName: file.name }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await asUser(IMPORTER);
    const session = await openImport({
      resource: productImportResource,
      token: file.token,
      fileName: file.name,
    });
    expect(session.headers).toEqual(["label", "sellPrice"]);

    await remove(file.token);
  });

  it("refuses a token outside the import namespace", async () => {
    // The token is caller-controlled — it travels in the URL between wizard
    // steps — so this is the check that stops the wizard being pointed at
    // somebody's attachment and rendering it as rows.
    await asUser(IMPORTER);
    await expect(
      openImport({
        resource: productImportResource,
        token: "attachment/2026/08/0d7c1f2e-9a3b-4c5d-8e6f-1a2b3c4d5e6f.pdf",
        fileName: "x.pdf",
      }),
    ).rejects.toMatchObject({ code: "BAD_TOKEN" });
  });
});

describe("commit", () => {
  it("rejects without data:import", async () => {
    const plan = await planAsAdmin([["فلتر", "45", ""]]);
    await asUser(["products:create"]);

    await expect(
      commitImport({ resource: productImportResource, plan, fileName: "c.csv" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("rejects without products:create", async () => {
    const plan = await planAsAdmin([["فلتر", "45", ""]]);
    await asUser(["data:import"]);

    await expect(
      commitImport({ resource: productImportResource, plan, fileName: "c.csv" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("writes a catalogue with both, and no stock permission at all", async () => {
    // The whole point of splitting D59 out: someone who may not touch stock can
    // still bring in a catalogue. The quantity column is simply not theirs.
    const plan = await planAsAdmin([["فلتر", "45", ""]]);
    await asUser(IMPORTER);

    const result = await commitImport({
      resource: productImportResource,
      plan,
      fileName: "c.csv",
    });
    expect(result.created).toBe(1);
    expect(result.stockRows).toBe(0);
  });
});

describe("a mapped quantity column (D59)", () => {
  it("needs stock:adjust on top", async () => {
    const plan = await planAsAdmin([["فلتر", "45", "12"]]);
    const warehouseId = await makeWarehouse();
    await asUser(IMPORTER);

    await expect(
      commitImport({
        resource: productImportResource,
        plan,
        warehouseId,
        fileName: "c.csv",
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("does NOT need stock:adjust-count", async () => {
    // An opening balance on a product created milliseconds ago is a receipt,
    // not "the shelf says 12, fix it". Requiring the guarded counting
    // permission would put a catalogue migration behind the wrong door.
    const plan = await planAsAdmin([["فلتر", "45", "12"]]);
    const warehouseId = await makeWarehouse();
    await asUser([...IMPORTER, "stock:adjust", "warehouses:read"]);

    const result = await commitImport({
      resource: productImportResource,
      plan,
      warehouseId,
      fileName: "c.csv",
    });

    expect(result.created).toBe(1);
    expect(result.stockRows).toBe(1);
  });

  it("refuses to guess a warehouse (D57)", async () => {
    const plan = await planAsAdmin([["فلتر", "45", "12"]]);
    await asUser([...IMPORTER, "stock:adjust", "warehouses:read"]);

    await expect(
      commitImport({ resource: productImportResource, plan, fileName: "c.csv" }),
    ).rejects.toThrow();
  });
});
