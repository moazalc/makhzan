import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb, seedPermissions } from "./helpers/db";
import { asAnonymous, asSuperAdmin, asUser } from "./helpers/auth";
import { can } from "@/lib/rbac/access";
import { enforce, ForbiddenError } from "@/lib/rbac/enforce";

// Proves the harness itself works before any invariant depends on it: the test
// database is reachable and isolated, the session mock is wired, and enforce()
// sees the viewer the helpers set.
describe("test harness", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("connects to a database whose name contains 'test'", () => {
    const database = new URL(process.env.DATABASE_URL!).pathname.replace(/^\//, "");
    expect(database).toContain("test");
  });

  it("resetDb empties tables between tests", async () => {
    await asUser();
    expect(await prisma.user.count()).toBe(1);
    await resetDb();
    expect(await prisma.user.count()).toBe(0);
  });

  it("seedPermissions reflects the whole code catalog", async () => {
    await seedPermissions();
    const { PERMISSION_KEYS } = await import("@/lib/rbac/permissions");
    expect(await prisma.permission.count()).toBe(PERMISSION_KEYS.length);
  });

  it("the session mock drives enforce()", async () => {
    await asUser(["products:read"]);
    await expect(enforce("products:read")).resolves.toBeUndefined();
    await expect(enforce("products:create")).rejects.toThrow(ForbiddenError);
  });

  it("a super admin passes every permission", async () => {
    const viewer = await asSuperAdmin();
    expect(can(viewer, "invoices:validate")).toBe(true);
    await expect(enforce("invoices:validate")).resolves.toBeUndefined();
  });

  it("an anonymous viewer is denied everything", async () => {
    asAnonymous();
    await expect(enforce("dashboard:read")).rejects.toThrow(ForbiddenError);
  });

  it("resets the viewer between tests (no leaked super admin)", async () => {
    await expect(enforce("dashboard:read")).rejects.toThrow(ForbiddenError);
  });
});
