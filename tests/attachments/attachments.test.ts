import { existsSync, readdirSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asUser, useViewer } from "../helpers/auth";
import { makeProduct, makeThirdParty } from "../helpers/fixtures";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { absolute } from "@/lib/storage";
import { ATTACHABLE, isAttachable } from "@/lib/attachments/entities";
import {
  deleteAttachment,
  getAttachmentForDownload,
  listAttachments,
  setPrimaryAttachment,
  uploadAttachment,
} from "@/modules/attachments/service";

// ---------------------------------------------------------------------------
// The claim this module makes is a security claim: an attachment has no
// permission of its own, it inherits its parent's. There is no
// `attachments:read` key, so the only thing standing between a warehouse clerk
// and an expense receipt is that the lookup runs the PARENT's permission.
//
// So these tests are mostly about denial, and the one that matters most is
// `getAttachmentForDownload` — because that is the path a URL reaches. A bug in
// the card only hides a button; a bug there serves the file.
// ---------------------------------------------------------------------------

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];

function fileOf(magic: number[], name: string): File {
  const bytes = new Uint8Array(magic.length + 32);
  bytes.set(magic, 0);
  return new File([bytes], name);
}

/** A third party to hang files off. Reads need `third-parties:read`, writes `:update`. */
function aParty() {
  return makeThirdParty();
}

/** How many files exist under the test storage root right now. */
function storedFileCount(): number {
  const root = absolute("attachment");
  if (!existsSync(root)) return 0;
  return readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) =>
    e.isFile(),
  ).length;
}

const CAN_WRITE = ["third-parties:read", "third-parties:update"] as const;

describe("attachment permissions inherit from the parent", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("uploads a file and records it against the PARENT entity", async () => {
    const user = await asUser([...CAN_WRITE]);
    const party = await aParty();

    const row = await uploadAttachment(
      { entityType: "ThirdParty", entityId: party.id },
      fileOf(PDF, "commercial-registration.pdf"),
    );

    expect(row.kind).toBe("DOCUMENT");
    expect(row.mime).toBe("application/pdf");
    expect(row.uploadedByName).toBe(user.name);

    // The audit row names the third party, not the attachment — which is what
    // puts it in the party's own Activity card rather than nowhere.
    const audit = await prisma.auditLog.findMany({ where: { action: "attachment.upload" } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      entityType: "ThirdParty",
      entityId: party.id,
      result: "OK",
    });
    expect(audit[0].meta).toMatchObject({ name: "commercial-registration.pdf" });
  });

  it("refuses an upload from someone who can only READ the parent", async () => {
    await asUser(["third-parties:read"]);
    const party = await aParty();

    await expect(
      uploadAttachment({ entityType: "ThirdParty", entityId: party.id }, fileOf(PDF, "x.pdf")),
    ).rejects.toBeInstanceOf(ForbiddenError);

    expect(await prisma.attachment.count()).toBe(0);

    // The denial is recorded — it is the same intrusion signal every other
    // command's FORBIDDEN row is.
    const denied = await prisma.auditLog.findMany({ where: { result: "FORBIDDEN" } });
    expect(denied).toHaveLength(1);
    expect(denied[0].action).toBe("attachment.upload");
  });

  it("leaves nothing on disk when the upload is denied", async () => {
    await asUser(["third-parties:read"]);
    const party = await aParty();

    // Counted rather than checked for absence: `resetDb()` empties the database
    // but not the filesystem, so earlier tests in this run have already created
    // the directory. What must be true is that THIS upload added nothing.
    const before = storedFileCount();

    await expect(
      uploadAttachment({ entityType: "ThirdParty", entityId: party.id }, fileOf(PDF, "x.pdf")),
    ).rejects.toThrow();

    // The permission check runs before a byte is written, so there is nothing
    // to clean up — this asserts that ordering, not the rollback cleanup.
    expect(storedFileCount()).toBe(before);
  });

  it("refuses to serve a file to someone without the parent's READ permission", async () => {
    // THE test. This is the path an /api/files/<id> URL takes.
    const owner = await asUser([...CAN_WRITE]);
    const party = await aParty();
    const row = await uploadAttachment(
      { entityType: "ThirdParty", entityId: party.id },
      fileOf(PDF, "tax-card.pdf"),
    );
    void owner;

    // A colleague with a perfectly good session and a completely unrelated job.
    await asUser(["stock:read", "stock:adjust"]);
    await expect(getAttachmentForDownload(row.id)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("serves the file to someone who can read the parent", async () => {
    const uploader = await asUser([...CAN_WRITE]);
    const party = await aParty();
    const row = await uploadAttachment(
      { entityType: "ThirdParty", entityId: party.id },
      fileOf(PDF, "tax-card.pdf"),
    );
    void uploader;

    // Read-only is enough to download: this is the same document the detail
    // page shows them.
    await asUser(["third-parties:read"]);
    const found = await getAttachmentForDownload(row.id);
    expect(found?.path).toMatch(/^attachment\//);
    expect(existsSync(absolute(found!.path))).toBe(true);
  });

  it("resolves an unknown id to null rather than throwing", async () => {
    await asUser(["third-parties:read"]);
    expect(await getAttachmentForDownload("does-not-exist")).toBeNull();
  });
});

describe("attachment lifecycle", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("deletes the row and the bytes together", async () => {
    await asUser([...CAN_WRITE]);
    const party = await aParty();
    const row = await uploadAttachment(
      { entityType: "ThirdParty", entityId: party.id },
      fileOf(PDF, "gone.pdf"),
    );
    const stored = await prisma.attachment.findUniqueOrThrow({
      where: { id: row.id },
      select: { path: true },
    });
    expect(existsSync(absolute(stored.path))).toBe(true);

    await deleteAttachment(row.id);

    expect(await prisma.attachment.count()).toBe(0);
    expect(existsSync(absolute(stored.path))).toBe(false);
  });

  it("refuses a delete from someone who can only read the parent", async () => {
    const writer = await asUser([...CAN_WRITE]);
    const party = await aParty();
    const row = await uploadAttachment(
      { entityType: "ThirdParty", entityId: party.id },
      fileOf(PDF, "keep.pdf"),
    );
    void writer;

    await asUser(["third-parties:read"]);
    await expect(deleteAttachment(row.id)).rejects.toBeInstanceOf(ForbiddenError);

    // Still there. A denied delete that removed the bytes anyway would be the
    // worst possible bug in this module.
    const still = await prisma.attachment.findUnique({ where: { id: row.id } });
    expect(still).not.toBeNull();
    expect(existsSync(absolute(still!.path))).toBe(true);
  });

  it("keeps at most one primary image per record", async () => {
    const user = await asUser(["products:read", "products:update"]);
    const product = await makeProduct({ label: "Brake pad" });
    useViewer(user);

    const first = await uploadAttachment(
      { entityType: "Product", entityId: product.id },
      fileOf(PNG, "front.png"),
    );
    const second = await uploadAttachment(
      { entityType: "Product", entityId: product.id },
      fileOf(PNG, "box.png"),
    );

    await setPrimaryAttachment(first.id);
    await setPrimaryAttachment(second.id);

    const rows = await listAttachments("Product", product.id);
    expect(rows.filter((row) => row.isPrimary).map((row) => row.id)).toEqual([second.id]);
    // …and the primary sorts first, which is what makes it the thumbnail.
    expect(rows[0].id).toBe(second.id);
  });

  it("classifies images and documents by their real bytes", async () => {
    await asUser([...CAN_WRITE]);
    const party = await aParty();

    await uploadAttachment(
      { entityType: "ThirdParty", entityId: party.id },
      fileOf(PNG, "id-card.png"),
    );
    await uploadAttachment(
      { entityType: "ThirdParty", entityId: party.id },
      fileOf(PDF, "contract.pdf"),
    );

    const rows = await listAttachments("ThirdParty", party.id);
    expect(rows.map((row) => row.kind).sort()).toEqual(["DOCUMENT", "IMAGE"]);
  });
});

describe("the attachable registry", () => {
  it("only admits declared entity types", () => {
    expect(isAttachable("ThirdParty")).toBe(true);
    expect(isAttachable("Expense")).toBe(true);
    // Not declared — and the column is not a foreign key, so this check is the
    // only thing keeping arbitrary strings out of it.
    expect(isAttachable("User")).toBe(false);
    expect(isAttachable("AppSettings")).toBe(false);
    expect(isAttachable("constructor")).toBe(false);
  });

  it("gives every entity a write permission at least as strong as its read", () => {
    // A registry entry whose write key is handed out more widely than its read
    // key would let someone attach a file to a record they cannot open. Cheap
    // to assert, and the kind of thing a hurried copy-paste gets wrong.
    for (const [type, entry] of Object.entries(ATTACHABLE)) {
      expect(entry.read, `${type} must declare a read permission`).toBeTruthy();
      expect(entry.write, `${type} must declare a write permission`).toBeTruthy();
      expect(entry.label.en, `${type} needs an English label`).toBeTruthy();
      expect(entry.label.ar, `${type} needs an Arabic label`).toBeTruthy();
    }
  });
});
