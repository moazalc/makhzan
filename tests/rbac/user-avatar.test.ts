import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asUser, useViewer } from "../helpers/auth";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { absolute } from "@/lib/storage";
import { clearUserAvatar, setUserAvatar } from "@/modules/rbac/users-service";

// ---------------------------------------------------------------------------
// The admin-for-anyone avatar path.
//
// This one IS audited, unlike the self-service path in modules/profile: it is
// an act on somebody else's account, and "who put that picture on my profile"
// deserves an answer. Everything else — the put/commit/remove ordering — is the
// same dance `updateBranding` does, and tests/profile/avatar.test.ts covers the
// disk side of it in more detail.
// ---------------------------------------------------------------------------

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function avatarFile(name: string, pad = 32): File {
  const bytes = new Uint8Array(PNG.length + pad);
  bytes.set(PNG, 0);
  return new File([bytes], name);
}

async function avatarFileCount(): Promise<number> {
  const entries = await readdir(absolute("avatar"), {
    recursive: true,
    withFileTypes: true,
  });
  return entries.filter((entry) => entry.isFile()).length;
}

async function imagePathOf(id: string): Promise<string | null> {
  const row = await prisma.user.findUnique({
    where: { id },
    select: { imagePath: true },
  });
  return row?.imagePath ?? null;
}

describe("setUserAvatar", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("sets another user's picture and records who did it", async () => {
    const target = await asUser([], { email: "clerk@example.test" });
    const admin = await asUser(["users:manage"]);

    await setUserAvatar({ userId: target.id, file: avatarFile("face.png") });

    expect(await imagePathOf(target.id)).toMatch(/^avatar\//);

    const row = await prisma.auditLog.findFirst({
      where: { action: "user.avatar.update" },
    });
    expect(row).toMatchObject({
      entityType: "User",
      entityId: target.id,
      // The target's email, so the row stays readable after the account goes.
      entityRef: "clerk@example.test",
      userId: admin.id,
      result: "OK",
    });
  });

  it("replaces the previous picture and drops its bytes", async () => {
    const target = await asUser();
    await asUser(["users:manage"]);

    await setUserAvatar({ userId: target.id, file: avatarFile("first.png", 32) });
    const first = (await imagePathOf(target.id))!;

    await setUserAvatar({ userId: target.id, file: avatarFile("second.png", 64) });
    const second = (await imagePathOf(target.id))!;

    expect(second).not.toBe(first);
    expect(existsSync(absolute(second))).toBe(true);
    expect(existsSync(absolute(first))).toBe(false);
  });

  it("refuses a caller without users:manage, and writes no file", async () => {
    const target = await asUser();
    const outsider = await asUser(["users:read"]);
    useViewer(outsider);

    const before = await avatarFileCount();
    await expect(
      setUserAvatar({ userId: target.id, file: avatarFile("face.png") }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    expect(await imagePathOf(target.id)).toBeNull();
    // The permission check runs before the handler, so `put()` never ran.
    expect(await avatarFileCount()).toBe(before);

    // A denial is the most valuable row in the table and is recorded as one.
    const denial = await prisma.auditLog.findFirst({
      where: { action: "user.avatar.update" },
    });
    expect(denial?.result).toBe("FORBIDDEN");
  });
});

describe("clearUserAvatar", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("nulls the column, removes the bytes and records it", async () => {
    const target = await asUser();
    await asUser(["users:manage"]);
    await setUserAvatar({ userId: target.id, file: avatarFile("face.png") });
    const path = (await imagePathOf(target.id))!;

    await clearUserAvatar(target.id);

    expect(await imagePathOf(target.id)).toBeNull();
    expect(existsSync(absolute(path))).toBe(false);
    expect(
      await prisma.auditLog.count({ where: { action: "user.avatar.update" } }),
    ).toBe(2);
  });

  it("refuses a caller without users:manage", async () => {
    const target = await asUser();
    await asUser(["users:read"]);

    await expect(clearUserAvatar(target.id)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
