import { existsSync, readdirSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asUser } from "../helpers/auth";
import { makeProduct, makeThirdParty } from "../helpers/fixtures";
import { StorageError, absolute } from "@/lib/storage";
import {
  deleteAttachment,
  getAttachmentForDownload,
  getPrimaryImages,
  listAttachments,
  uploadAttachment,
} from "@/modules/attachments/service";
import { syncProductPhotos } from "@/modules/products/photos";
import { listProducts } from "@/modules/products/service";

// ---------------------------------------------------------------------------
// Product photos and their thumbnails.
//
// Two claims are worth a test here, and they are the two that would be
// expensive to discover in production:
//
//  1. A THUMBNAIL IS OPTIONAL EVERYWHERE. It is made in the browser, so any
//     browser that cannot make one — and every photo uploaded before the
//     feature existed — must still work. Every reader falls back to the full
//     file, and nothing treats a null as "no picture".
//
//  2. THE TWO FILES LIVE AND DIE TOGETHER. A thumbnail whose row is gone is
//     unreachable and nothing else would ever collect it.
//
// Plus the split itself: the products Documents card takes PDFs only, and the
// photo strip takes images only, checked against the SNIFFED bytes rather than
// whatever the browser called the file.
// ---------------------------------------------------------------------------

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];

function fileOf(magic: number[], name: string): File {
  const bytes = new Uint8Array(magic.length + 32);
  bytes.set(magic, 0);
  return new File([bytes], name);
}

function filesUnder(namespace: string): number {
  const root = absolute(namespace);
  if (!existsSync(root)) return 0;
  return readdirSync(root, { recursive: true, withFileTypes: true }).filter(
    (entry) => entry.isFile(),
  ).length;
}

const CAN_EDIT_PRODUCTS = ["products:read", "products:update"] as const;

describe("attachment thumbnails", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("stores the thumbnail beside the file and records both", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const product = await makeProduct();

    const before = filesUnder("thumb");
    const row = await uploadAttachment(
      { entityType: "Product", entityId: product.id },
      fileOf(JPEG, "part.jpg"),
      fileOf(JPEG, "part-thumb.jpg"),
    );

    expect(row.kind).toBe("IMAGE");
    expect(row.hasThumb).toBe(true);
    expect(filesUnder("thumb")).toBe(before + 1);

    // The two files are separate objects on disk, in separate namespaces.
    const stored = await prisma.attachment.findUniqueOrThrow({
      where: { id: row.id },
      select: { path: true, thumbPath: true },
    });
    expect(stored.thumbPath).not.toBeNull();
    expect(stored.thumbPath).not.toBe(stored.path);
    expect(stored.path.startsWith("attachment/")).toBe(true);
    expect(stored.thumbPath!.startsWith("thumb/")).toBe(true);
  });

  it("uploads fine when the browser could not make a thumbnail", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const product = await makeProduct();

    const row = await uploadAttachment(
      { entityType: "Product", entityId: product.id },
      fileOf(PNG, "part.png"),
      null,
    );

    expect(row.kind).toBe("IMAGE");
    expect(row.hasThumb).toBe(false);

    // The download path still resolves — to the full-size file, which is what
    // `?v=thumb` falls back to.
    const file = await getAttachmentForDownload(row.id);
    expect(file?.thumbPath).toBeNull();
    expect(file?.path).toBeTruthy();
  });

  it("deletes the thumbnail with its attachment", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const product = await makeProduct();

    const row = await uploadAttachment(
      { entityType: "Product", entityId: product.id },
      fileOf(JPEG, "part.jpg"),
      fileOf(JPEG, "part-thumb.jpg"),
    );
    const thumbs = filesUnder("thumb");
    const originals = filesUnder("attachment");

    await deleteAttachment(row.id);

    expect(filesUnder("thumb")).toBe(thumbs - 1);
    expect(filesUnder("attachment")).toBe(originals - 1);
  });

  it("never stores a thumbnail for a document", async () => {
    await asUser(["third-parties:read", "third-parties:update"]);
    const party = await makeThirdParty();

    // Even when one is offered, a PDF has no thumbnail: the column is
    // meaningless on a DOCUMENT row.
    const row = await uploadAttachment(
      { entityType: "ThirdParty", entityId: party.id },
      fileOf(PDF, "contract.pdf"),
      fileOf(JPEG, "contract-thumb.jpg"),
    );

    expect(row.kind).toBe("DOCUMENT");
    expect(row.hasThumb).toBe(false);
  });
});

describe("photos and documents are separate on products", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("refuses an image on the products Documents card", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const product = await makeProduct();

    // The registry narrows products' Documents card to PDFs. A JPEG named
    // "scan.pdf" is still refused: the check is against the sniffed bytes.
    await expect(
      uploadAttachment(
        { entityType: "Product", entityId: product.id },
        fileOf(JPEG, "scan.pdf"),
        null,
        ["application/pdf"],
      ),
    ).rejects.toBeInstanceOf(StorageError);
  });

  it("refuses a PDF in the photo strip", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const product = await makeProduct();

    const result = await syncProductPhotos({
      productId: product.id,
      removeIds: [],
      added: [{ file: fileOf(PDF, "sheet.pdf"), thumb: null, index: 0 }],
      primary: null,
    });

    // Reported, never thrown: the product is already saved by this point.
    expect(result.uploaded).toEqual([]);
    expect(result.failed).toEqual([{ index: 0, name: "sheet.pdf" }]);
  });

  it("lists photos and documents apart", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const product = await makeProduct();

    await uploadAttachment(
      { entityType: "Product", entityId: product.id },
      fileOf(JPEG, "part.jpg"),
      fileOf(JPEG, "thumb.jpg"),
    );
    await uploadAttachment(
      { entityType: "Product", entityId: product.id },
      fileOf(PDF, "datasheet.pdf"),
      null,
    );

    const photos = await listAttachments("Product", product.id, "IMAGE");
    const documents = await listAttachments("Product", product.id, "DOCUMENT");
    const everything = await listAttachments("Product", product.id);

    expect(photos.map((row) => row.originalName)).toEqual(["part.jpg"]);
    expect(documents.map((row) => row.originalName)).toEqual(["datasheet.pdf"]);
    expect(everything).toHaveLength(2);
  });
});

describe("the product list's photo", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("falls back to the oldest photo when no main one is set", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const product = await makeProduct();

    const first = await uploadAttachment(
      { entityType: "Product", entityId: product.id },
      fileOf(JPEG, "first.jpg"),
      fileOf(JPEG, "first-thumb.jpg"),
    );
    await uploadAttachment(
      { entityType: "Product", entityId: product.id },
      fileOf(JPEG, "second.jpg"),
      fileOf(JPEG, "second-thumb.jpg"),
    );

    const found = await getPrimaryImages("Product", [product.id]);
    expect(found.get(product.id)?.id).toBe(first.id);
  });

  it("prefers the main photo once one is chosen", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const product = await makeProduct();

    await uploadAttachment(
      { entityType: "Product", entityId: product.id },
      fileOf(JPEG, "first.jpg"),
      null,
    );
    const second = await uploadAttachment(
      { entityType: "Product", entityId: product.id },
      fileOf(JPEG, "second.jpg"),
      fileOf(JPEG, "second-thumb.jpg"),
    );

    await syncProductPhotos({
      productId: product.id,
      removeIds: [],
      added: [],
      primary: { existing: second.id },
    });

    const found = await getPrimaryImages("Product", [product.id]);
    expect(found.get(product.id)).toEqual({ id: second.id, hasThumb: true });
  });

  it("ignores documents, and reports products with no photo at all", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const withPhoto = await makeProduct();
    const withDocument = await makeProduct();
    const withNothing = await makeProduct();

    await uploadAttachment(
      { entityType: "Product", entityId: withPhoto.id },
      fileOf(JPEG, "part.jpg"),
      null,
    );
    await uploadAttachment(
      { entityType: "Product", entityId: withDocument.id },
      fileOf(PDF, "sheet.pdf"),
      null,
    );

    const found = await getPrimaryImages("Product", [
      withPhoto.id,
      withDocument.id,
      withNothing.id,
    ]);

    expect(found.has(withPhoto.id)).toBe(true);
    expect(found.has(withDocument.id)).toBe(false);
    expect(found.has(withNothing.id)).toBe(false);
  });

  it("carries the photo onto the list row", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const product = await makeProduct();
    const photo = await uploadAttachment(
      { entityType: "Product", entityId: product.id },
      fileOf(JPEG, "part.jpg"),
      fileOf(JPEG, "part-thumb.jpg"),
    );

    const { rows } = await listProducts({
      page: 1,
      pageSize: 25,
      q: "",
      sort: undefined,
    });

    const row = rows.find((candidate) => candidate.id === product.id);
    expect(row?.photo).toEqual({ id: photo.id, hasThumb: true });
    // Products without photos carry an explicit null rather than nothing —
    // the column renders a placeholder of the same size for them.
    expect(rows.every((candidate) => "photo" in candidate)).toBe(true);
  });
});

describe("the product form's photo batch", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("adds, removes and re-points the main photo in one save", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const product = await makeProduct();

    const doomed = await uploadAttachment(
      { entityType: "Product", entityId: product.id },
      fileOf(JPEG, "old.jpg"),
      null,
    );

    const result = await syncProductPhotos({
      productId: product.id,
      removeIds: [doomed.id],
      added: [
        { file: fileOf(JPEG, "a.jpg"), thumb: fileOf(JPEG, "a-t.jpg"), index: 0 },
        { file: fileOf(PNG, "b.png"), thumb: null, index: 1 },
      ],
      // The second of the newly added photos — addressed by position, because
      // the browser cannot know an id for a file it has not uploaded yet.
      primary: { new: 1 },
    });

    expect(result.removed).toBe(1);
    expect(result.failed).toEqual([]);
    // Keyed by the index the browser submitted, so the form can rewrite each
    // draft it stored and retry only what failed.
    expect(result.uploaded.map((entry) => entry.index)).toEqual([0, 1]);

    const photos = await listAttachments("Product", product.id, "IMAGE");
    expect(photos.map((row) => row.originalName).sort()).toEqual([
      "a.jpg",
      "b.png",
    ]);
    const primary = photos.filter((row) => row.isPrimary);
    expect(primary).toHaveLength(1);
    expect(primary[0].originalName).toBe("b.png");
  });

  it("keeps the photos it could store when one of them fails", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const product = await makeProduct();

    const result = await syncProductPhotos({
      productId: product.id,
      removeIds: [],
      added: [
        { file: fileOf(JPEG, "good.jpg"), thumb: null, index: 0 },
        { file: fileOf(PDF, "bad.pdf"), thumb: null, index: 1 },
      ],
      primary: null,
    });

    expect(result.uploaded.map((entry) => entry.index)).toEqual([0]);
    expect(result.failed).toEqual([{ index: 1, name: "bad.pdf" }]);
    expect(await listAttachments("Product", product.id, "IMAGE")).toHaveLength(1);
  });

  it("leaves the main photo alone when the chosen one failed to upload", async () => {
    await asUser([...CAN_EDIT_PRODUCTS]);
    const product = await makeProduct();

    const result = await syncProductPhotos({
      productId: product.id,
      removeIds: [],
      added: [{ file: fileOf(PDF, "bad.pdf"), thumb: null, index: 0 }],
      primary: { new: 0 },
    });

    expect(result.uploaded).toEqual([]);
    // No throw, and nothing was marked primary — there is nothing to mark.
    expect(await listAttachments("Product", product.id, "IMAGE")).toHaveLength(0);
  });
});
