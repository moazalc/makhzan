import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb, seedPermissions } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import {
  assignRoles,
  createUser,
  getUser,
  listUsers,
  updateUser,
} from "@/modules/rbac/users-service";
import { ForbiddenError } from "@/lib/rbac/enforce";

// ---------------------------------------------------------------------------
// Multi-role assignment (spec §4.5). `UserRole` was already many-to-many and
// `getCurrentUser` already unioned permissions across roles — the UI just
// refused to express it, silently keeping only the first role. These assert
// that a user really can hold several, and that a change to the set is
// recorded with names that survive the role being renamed.
// ---------------------------------------------------------------------------

async function makeRole(name: string, keys: string[] = []) {
  const permissions = await prisma.permission.findMany({
    where: { key: { in: keys } },
    select: { id: true },
  });
  return prisma.role.create({
    data: {
      name,
      permissions: { create: permissions.map((p) => ({ permissionId: p.id })) },
    },
  });
}

const user = (over: Record<string, unknown> = {}) => ({
  name: "موظف",
  email: `u${Math.random().toString(36).slice(2)}@makhzan.local`,
  password: "password123",
  roleIds: [],
  ...over,
});

describe("multi-role assignment", () => {
  beforeEach(async () => {
    await resetDb();
    await seedPermissions();
    await asSuperAdmin();
  });

  it("creates a user holding several roles at once", async () => {
    const clerk = await makeRole("Warehouse clerk", ["stock:adjust"]);
    const cashier = await makeRole("Cashier", ["banking:read"]);

    const created = await createUser(user({ roleIds: [clerk.id, cashier.id] }));

    const stored = await getUser(created.id);
    expect(stored?.roleIds.sort()).toEqual([clerk.id, cashier.id].sort());
  });

  it("lists every role, not just the first", async () => {
    const a = await makeRole("Alpha");
    const b = await makeRole("Beta");
    await createUser(user({ name: "زينب", roleIds: [a.id, b.id] }));

    const { rows } = await listUsers({ page: 1, pageSize: 20, q: "", sort: null });
    const row = rows.find((r) => r.name === "زينب");
    expect(row?.roles.map((r) => r.name)).toEqual(["Alpha", "Beta"]);
  });

  it("replaces the whole set — assignment is not additive", async () => {
    const a = await makeRole("Alpha");
    const b = await makeRole("Beta");
    const c = await makeRole("Gamma");
    const created = await createUser(user({ roleIds: [a.id, b.id] }));

    await assignRoles(created.id, [c.id]);

    expect((await getUser(created.id))?.roleIds).toEqual([c.id]);
  });

  it("clears every role when given an empty set", async () => {
    const a = await makeRole("Alpha");
    const created = await createUser(user({ roleIds: [a.id] }));

    await assignRoles(created.id, []);

    expect((await getUser(created.id))?.roleIds).toEqual([]);
  });

  it("ignores a duplicate id rather than failing on the composite key", async () => {
    const a = await makeRole("Alpha");
    const created = await createUser(user({ roleIds: [a.id, a.id] }));

    expect((await getUser(created.id))?.roleIds).toEqual([a.id]);
  });

  it("keeps roles when updateUser changes only the name", async () => {
    const a = await makeRole("Alpha");
    const created = await createUser(user({ roleIds: [a.id] }));
    const stored = await getUser(created.id);

    await updateUser(created.id, {
      name: "اسم جديد",
      email: stored!.email,
      roleIds: stored!.roleIds,
      disabled: false,
      newPassword: undefined,
    });

    expect((await getUser(created.id))?.roleIds).toEqual([a.id]);
  });

  describe("audit", () => {
    it("records user.role.assign with the before/after role NAMES", async () => {
      const a = await makeRole("Alpha");
      const b = await makeRole("Beta");
      const created = await createUser(user({ roleIds: [a.id] }));

      await assignRoles(created.id, [b.id]);

      const rows = await prisma.auditLog.findMany({
        where: { action: "user.role.assign", entityId: created.id },
        orderBy: { at: "asc" },
      });
      // One for the create, one for the reassignment.
      expect(rows).toHaveLength(2);
      expect(rows[0].after).toEqual({ roles: ["Alpha"] });
      expect(rows[1].before).toEqual({ roles: ["Alpha"] });
      expect(rows[1].after).toEqual({ roles: ["Beta"] });
      expect(rows[1].entityType).toBe("User");
    });

    it("writes nothing when the set is unchanged — a no-op is not an event", async () => {
      const a = await makeRole("Alpha");
      const created = await createUser(user({ roleIds: [a.id] }));

      await assignRoles(created.id, [a.id]);

      const rows = await prisma.auditLog.findMany({
        where: { action: "user.role.assign", entityId: created.id },
      });
      expect(rows).toHaveLength(1); // only the create
    });
  });

  it("requires users:manage", async () => {
    const a = await makeRole("Alpha");
    const created = await createUser(user({ roleIds: [] }));

    await asUser(["users:read"]);
    await expect(assignRoles(created.id, [a.id])).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});
