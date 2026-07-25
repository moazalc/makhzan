import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma, resetDb, seedPermissions } from "../helpers/db";

// ---------------------------------------------------------------------------
// The REAL `getCurrentUser` (tests/setup.ts mocks it globally for convenience;
// this file opts out with `vi.importActual`). It owns two rules that exist
// nowhere else:
//
//   1. Permissions are the UNION of every role the user holds — which is what
//      makes multi-role assignment (spec Phase 2) a UI-only change.
//   2. A `disabled` account is treated as having NO session at all.
//
// Only the two things that cannot exist outside an HTTP request are faked: the
// request headers and Better Auth's session lookup. Everything else — the role
// join, the flattening — runs against the real database.
// ---------------------------------------------------------------------------

const sessionUserId = { current: null as string | null };

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: async () =>
        sessionUserId.current ? { user: { id: sessionUserId.current, name: "N", email: "e@x.test" } } : null,
    },
  },
}));

async function realGetCurrentUser() {
  const actual = await vi.importActual<typeof import("@/lib/rbac/session")>("@/lib/rbac/session");
  return actual.getCurrentUser;
}

async function makeUserWithRoles(
  roles: { name: string; permissions: string[] }[],
  options: { disabled?: boolean; isSuperAdmin?: boolean } = {},
) {
  const id = randomUUID();
  const user = await prisma.user.create({
    data: {
      id,
      name: "Session User",
      email: `session-${id}@example.test`,
      emailVerified: true,
      disabled: options.disabled ?? false,
      isSuperAdmin: options.isSuperAdmin ?? false,
    },
  });

  for (const role of roles) {
    const created = await prisma.role.create({
      data: {
        name: `${role.name}-${id.slice(0, 6)}`,
        permissions: {
          create: role.permissions.map((key) => ({ permission: { connect: { key } } })),
        },
      },
    });
    await prisma.userRole.create({ data: { userId: user.id, roleId: created.id } });
  }

  sessionUserId.current = user.id;
  return user;
}

describe("getCurrentUser (real)", () => {
  beforeEach(async () => {
    await resetDb();
    await seedPermissions();
    sessionUserId.current = null;
  });

  it("returns null when there is no session", async () => {
    const getCurrentUser = await realGetCurrentUser();
    expect(await getCurrentUser()).toBeNull();
  });

  it("flattens a single role's permissions", async () => {
    await makeUserWithRoles([{ name: "clerk", permissions: ["products:read", "stock:read"] }]);
    const getCurrentUser = await realGetCurrentUser();

    const viewer = await getCurrentUser();
    expect(viewer).not.toBeNull();
    expect([...viewer!.permissions].sort()).toEqual(["products:read", "stock:read"]);
    expect(viewer!.isSuperAdmin).toBe(false);
  });

  it("UNIONS permissions across multiple roles, de-duplicating overlaps", async () => {
    // This is the assertion that makes spec Phase 2's multi-role work UI-only:
    // the session layer already handles it correctly.
    await makeUserWithRoles([
      { name: "clerk", permissions: ["stock:read", "stock:adjust"] },
      { name: "cashier", permissions: ["stock:read", "banking:read"] },
    ]);
    const getCurrentUser = await realGetCurrentUser();

    const viewer = await getCurrentUser();
    expect([...viewer!.permissions].sort()).toEqual([
      "banking:read",
      "stock:adjust",
      "stock:read",
    ]);
  });

  it("treats a DISABLED account as no session at all", async () => {
    // The account is real and the Better Auth session is valid — the rule is
    // enforced here, not at the auth layer, so this is the only thing standing
    // between a dismissed employee and a live session.
    await makeUserWithRoles([{ name: "clerk", permissions: ["products:read"] }], { disabled: true });
    const getCurrentUser = await realGetCurrentUser();

    expect(await getCurrentUser()).toBeNull();
  });

  it("reports isSuperAdmin from the row, independent of roles", async () => {
    await makeUserWithRoles([], { isSuperAdmin: true });
    const getCurrentUser = await realGetCurrentUser();

    const viewer = await getCurrentUser();
    expect(viewer!.isSuperAdmin).toBe(true);
    expect(viewer!.permissions.size).toBe(0);
  });

  it("a user with no roles gets an empty permission set, not null", async () => {
    await makeUserWithRoles([]);
    const getCurrentUser = await realGetCurrentUser();

    const viewer = await getCurrentUser();
    expect(viewer).not.toBeNull();
    expect(viewer!.permissions.size).toBe(0);
  });
});
