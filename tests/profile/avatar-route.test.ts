import { beforeEach, describe, expect, it, vi } from "vitest";

// Same reason as tests/attachments/files-route.test.ts: the route's session
// lookup reads request headers that do not exist outside an HTTP request.
// Nothing below that is stubbed — Prisma, Postgres and the real files on disk
// are all live, so what this proves is that a URL in gives the right bytes, or
// the right refusal, out.
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers({ "x-request-id": "test-request" }),
}));

const { prisma, resetDb } = await import("../helpers/db");
const { asAnonymous, asUser } = await import("../helpers/auth");
const { put } = await import("@/lib/storage");
const { GET } = await import("@/app/api/files/user/[id]/avatar/route");

// ---------------------------------------------------------------------------
// GET /api/files/user/<id>/avatar
//
// The decision under test is the one most likely to be "tightened" by someone
// who has not read why: this route requires a SESSION and no permission. An
// avatar renders inside an attachments card a warehouse clerk can see and
// beside every actor in an audit log its reader is entitled to; gating it on
// `users:read` would blank the picture for most of the company while leaving
// the name — which the same page already shows — right beside the hole.
//
// If that check is ever added, the third test here fails and says why.
// ---------------------------------------------------------------------------

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

async function giveAvatar(userId: string, padding = 64): Promise<string> {
  const bytes = new Uint8Array(PNG.length + padding);
  bytes.set(PNG, 0);
  const stored = await put("avatar", new File([bytes], "face.png"));
  await prisma.user.update({ where: { id: userId }, data: { imagePath: stored.path } });
  return stored.path;
}

function call(id: string) {
  return GET(new Request(`http://localhost/api/files/user/${id}/avatar`), {
    params: Promise.resolve({ id }),
  });
}

describe("GET /api/files/user/[id]/avatar", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("refuses a caller with no session", async () => {
    const target = await asUser();
    await giveAvatar(target.id);
    asAnonymous();

    expect((await call(target.id)).status).toBe(401);
  });

  it("serves a picture to a signed-in caller with NO users:read", async () => {
    const target = await asUser();
    await giveAvatar(target.id);
    // A warehouse clerk. This is the D5 decision: the face is protected by
    // exactly what the name beside it is — being signed in.
    await asUser(["stock:read"]);

    const response = await call(target.id);

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("Content-Length")).toBe("72");
  });

  it("serves a DISABLED user's picture", async () => {
    // They cannot request one — `getCurrentUser` treats a disabled account as
    // no session — but their face still has to render beside their name in the
    // users list and in history.
    const target = await asUser([], { disabled: true });
    await giveAvatar(target.id);
    await asUser(["stock:read"]);

    expect((await call(target.id)).status).toBe(200);
  });

  it("gives the same 404 for a user with no picture and for an unknown id", async () => {
    const target = await asUser();
    await asUser(["users:read"]);

    expect((await call(target.id)).status).toBe(404);
    // Whether an id exists is not something this endpoint discloses.
    expect((await call("no-such-user")).status).toBe(404);
  });

  it("reports a row that points at bytes that are gone", async () => {
    const target = await asUser();
    await prisma.user.update({
      where: { id: target.id },
      data: { imagePath: "avatar/2026/08/vanished.png" },
    });
    await asUser();

    // A database restore without the storage volume. 410, not 500 and not 404:
    // the row says there is a picture, the disk disagrees.
    expect((await call(target.id)).status).toBe(410);
  });

  it("serves the bytes with the headers that keep them inert", async () => {
    const target = await asUser();
    await giveAvatar(target.id);
    await asUser();

    const headers = (await call(target.id)).headers;

    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
    // An hour is safe only because the caller appends a `?v=` token derived
    // from the stored file's uuid — see avatarUrl().
    expect(headers.get("Cache-Control")).toContain("max-age=3600");
  });

  it("resolves the file by user id, never from anything in the URL", async () => {
    const target = await asUser();
    await giveAvatar(target.id);
    await asUser();

    // A traversal attempt is just an id that matches no row.
    expect((await call("../../../etc/passwd")).status).toBe(404);
  });
});
