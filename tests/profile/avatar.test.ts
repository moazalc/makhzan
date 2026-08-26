import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asUser } from "../helpers/auth";
import { absolute } from "@/lib/storage";
import {
  clearMyAvatar,
  updateMyAvatar,
} from "@/modules/profile/profile-service";

// ---------------------------------------------------------------------------
// The self-service avatar path.
//
// Two of these tests are about BYTES, not rows, and they are the reason this
// file exists: `avatar/` is deliberately absent from prisma/storage-sweep.ts
// (it is a column-held file, exactly like branding), so nothing will ever come
// along later and reclaim a file this code forgot to remove. Every replacement
// and every deletion has to clean up inline or the disk grows forever.
// ---------------------------------------------------------------------------

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Distinct sizes so a path identifies WHICH picture was stored. */
function avatarFile(name: string, pad: number): File {
  const bytes = new Uint8Array(PNG.length + pad);
  bytes.set(PNG, 0);
  return new File([bytes], name);
}

/** Every file under the `avatar` namespace, however it is foldered by date. */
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

describe("updateMyAvatar", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("stores the picture under avatar/ and points the column at it", async () => {
    const me = await asUser();

    await updateMyAvatar(avatarFile("me.png", 32));

    const path = await imagePathOf(me.id);
    expect(path).toMatch(/^avatar\//);
    expect(existsSync(absolute(path!))).toBe(true);
  });

  it("removes the previous file when the picture is replaced", async () => {
    const me = await asUser();

    await updateMyAvatar(avatarFile("first.png", 32));
    const first = (await imagePathOf(me.id))!;

    await updateMyAvatar(avatarFile("second.png", 64));
    const second = (await imagePathOf(me.id))!;

    expect(second).not.toBe(first);
    expect(existsSync(absolute(second))).toBe(true);
    // Nothing references the old file any more, and no sweep will find it.
    expect(existsSync(absolute(first))).toBe(false);
  });

  it("resolves the actor from the session, so there is no id to spoof", async () => {
    const other = await asUser();
    const me = await asUser();

    await updateMyAvatar(avatarFile("me.png", 32));

    expect(await imagePathOf(me.id)).not.toBeNull();
    expect(await imagePathOf(other.id)).toBeNull();
  });

  it("removes the newly written bytes when the row write fails", async () => {
    const me = await asUser();
    await updateMyAvatar(avatarFile("kept.png", 32));
    const kept = (await imagePathOf(me.id))!;

    // A real failure rather than a mocked one: the account is deleted out from
    // under the still-valid session, so `put()` succeeds and the UPDATE that
    // follows it does not — the one ordering that can leave an orphan on disk.
    await prisma.user.delete({ where: { id: me.id } });

    // Counted rather than named, because `put()` chooses the name: if the
    // orphan survived, the directory would be one file heavier.
    const before = await avatarFileCount();
    await expect(updateMyAvatar(avatarFile("orphan.png", 128))).rejects.toThrow();

    // Nothing was left behind, and nothing will ever sweep what this misses.
    expect(await avatarFileCount()).toBe(before);
    expect(existsSync(absolute(kept))).toBe(true);
  });
});

describe("clearMyAvatar", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("nulls the column and removes the bytes", async () => {
    const me = await asUser();
    await updateMyAvatar(avatarFile("me.png", 32));
    const path = (await imagePathOf(me.id))!;

    await clearMyAvatar();

    expect(await imagePathOf(me.id)).toBeNull();
    expect(existsSync(absolute(path))).toBe(false);
  });

  it("is a no-op for a user who never had one", async () => {
    const me = await asUser();
    await expect(clearMyAvatar()).resolves.toBeUndefined();
    expect(await imagePathOf(me.id)).toBeNull();
  });
});
