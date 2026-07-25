import { beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "../helpers/db";
import { asAnonymous, asSuperAdmin, asUser } from "../helpers/auth";
import { accessChecker, can, type Viewer } from "@/lib/rbac/access";
import { enforce, ForbiddenError } from "@/lib/rbac/enforce";
import { PERMISSION_KEYS } from "@/lib/rbac/permissions";

// ---------------------------------------------------------------------------
// The authorization contract (architecture §7). `enforce()` is the security
// boundary: every service mutation calls it, and `can()` is the same rule reused
// by the nav for presentation only. If these two ever disagree, the UI shows
// something the server refuses — or worse, hides something it would allow.
// ---------------------------------------------------------------------------

describe("enforce / can", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("denies everything without a session", async () => {
    asAnonymous();
    for (const key of PERMISSION_KEYS) {
      expect(can(null, key)).toBe(false);
    }
    await expect(enforce("dashboard:read")).rejects.toThrow(ForbiddenError);
  });

  it("grants only the permissions a user actually holds", async () => {
    const viewer = await asUser(["products:read", "products:update"]);

    expect(can(viewer, "products:read")).toBe(true);
    expect(can(viewer, "products:update")).toBe(true);
    expect(can(viewer, "products:create")).toBe(false);
    expect(can(viewer, "invoices:validate")).toBe(false);

    await expect(enforce("products:read")).resolves.toBeUndefined();
    await expect(enforce("products:create")).rejects.toThrow(ForbiddenError);
  });

  it("a super admin short-circuits every permission in the catalog", async () => {
    const viewer = await asSuperAdmin();
    for (const key of PERMISSION_KEYS) {
      expect(can(viewer, key)).toBe(true);
    }
    // Even though its own permission set is empty.
    expect(viewer.permissions.size).toBe(0);
  });

  it("the thrown error names the missing permission", async () => {
    await asUser([]);
    // The action layer maps this to a localized form error, and Phase 1's audit
    // log records it — both need the key, not just a message.
    await expect(enforce("banking:transfer")).rejects.toMatchObject({
      name: "ForbiddenError",
      permission: "banking:transfer",
    });
  });

  it("accessChecker reproduces can() exactly from a serialized snapshot", async () => {
    // The snapshot is what crosses the server→client boundary for the nav (a Set
    // can't be a prop). Any divergence here means the sidebar lies.
    const viewer: Viewer = {
      isSuperAdmin: false,
      permissions: new Set(["invoices:read", "stock:read"]),
    };
    const check = accessChecker({
      isSuperAdmin: viewer.isSuperAdmin,
      permissions: [...viewer.permissions],
    });

    for (const key of PERMISSION_KEYS) {
      expect(check(key)).toBe(can(viewer, key));
    }
  });

  it("accessChecker mirrors the super-admin short-circuit", () => {
    const check = accessChecker({ isSuperAdmin: true, permissions: [] });
    for (const key of PERMISSION_KEYS) {
      expect(check(key)).toBe(true);
    }
  });

  it("an unknown key is simply denied, never granted", async () => {
    const viewer = await asUser(["products:read"]);
    // Cast: the point is runtime behaviour if a stale key ever reaches `can`.
    expect(can(viewer, "products:teleport" as never)).toBe(false);
  });
});
