import { beforeEach, describe, expect, it, vi } from "vitest";

// The route logs through `getLogger`, which reads request headers that do not
// exist outside an HTTP request. Nothing else is stubbed: the service, Prisma,
// Postgres and the real files on disk are all live, so what this proves is
// that a URL in gives the right bytes — or the right refusal — out.
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers({ "x-request-id": "test-request" }),
}));

const { finishSetup, resetDb } = await import("../helpers/db");
const { asUser } = await import("../helpers/auth");
const { makeProduct } = await import("../helpers/fixtures");
const { uploadAttachment } = await import("@/modules/attachments/service");
const { GET } = await import("@/app/api/files/[id]/route");

// ---------------------------------------------------------------------------
// GET /api/files/<id>[?v=thumb]
//
// This is the path a URL reaches, so it is where the security claim has to
// hold: `?v=thumb` selects which of a row's two files to open and NOTHING
// else — it is not a second way in, and it cannot be used to reach a file the
// caller could not already read.
//
// The other claim is the one that keeps old photos working: a row with no
// thumbnail serves the full-size image rather than a 404.
// ---------------------------------------------------------------------------

const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];

/** Distinct sizes so a response body identifies WHICH file came back. */
function fileOf(magic: number[], name: string, padding: number): File {
  const bytes = new Uint8Array(magic.length + padding);
  bytes.set(magic, 0);
  return new File([bytes], name);
}

function call(id: string, query = "") {
  return GET(new Request(`http://localhost/api/files/${id}${query}`), {
    params: Promise.resolve({ id }),
  });
}

const CAN_EDIT_PRODUCTS = ["products:read", "products:update"] as const;

/** A product photo with a thumbnail; the two bodies differ in length. */
async function aPhotoWithThumb() {
  const product = await makeProduct();
  return uploadAttachment(
    { entityType: "Product", entityId: product.id },
    fileOf(JPEG, "part.jpg", 256),
    fileOf(JPEG, "part-thumb.jpg", 32),
  );
}

describe("GET /api/files/[id]", () => {
  beforeEach(async () => {
    await resetDb();
    await finishSetup();
  });

  it("serves the full file by default", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const photo = await aPhotoWithThumb();

    const response = await call(photo.id);

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Length")).toBe("260");
    expect(response.headers.get("Content-Type")).toBe("image/jpeg");
  });

  it("serves the small copy for ?v=thumb", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const photo = await aPhotoWithThumb();

    const response = await call(photo.id, "?v=thumb");

    expect(response.status).toBe(200);
    // The 36-byte thumbnail, not the 260-byte original — this single number is
    // the whole point of the feature.
    expect(response.headers.get("Content-Length")).toBe("36");
  });

  it("falls back to the full image when there is no thumbnail", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const product = await makeProduct();
    // A photo uploaded before thumbnails existed, or by a browser that could
    // not make one. It must still render, not 404.
    const photo = await uploadAttachment(
      { entityType: "Product", entityId: product.id },
      fileOf(JPEG, "old.jpg", 128),
      null,
    );

    const response = await call(photo.id, "?v=thumb");

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Length")).toBe("132");
  });

  it("ignores ?v=thumb on a document", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const product = await makeProduct();
    const doc = await uploadAttachment(
      { entityType: "Product", entityId: product.id },
      fileOf(PDF, "sheet.pdf", 64),
      null,
      ["application/pdf"],
    );

    const response = await call(doc.id, "?v=thumb");

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    // Still a download, never inlined — a PDF rendered on our own origin is
    // the thing the disposition rule exists to prevent.
    expect(response.headers.get("Content-Disposition")).toContain("attachment");
  });

  it("refuses ?v=thumb to someone who may not read the parent", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const photo = await aPhotoWithThumb();

    // A different session, with no products permission at all.
    await asUser(["banking:read"]);

    expect((await call(photo.id, "?v=thumb")).status).toBe(403);
    expect((await call(photo.id)).status).toBe(403);
  });

  it("404s an id that is not in this database", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    expect((await call("nope", "?v=thumb")).status).toBe(404);
  });
});
