import "server-only";
import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { command } from "@/lib/command";
import { enforce } from "@/lib/rbac/enforce";
import {
  ATTACHABLE,
  ATTACHABLE_TYPES,
  attachableOf,
  isAttachable,
  type AttachableType,
} from "@/lib/attachments/entities";
import { put, remove, type StoredFile } from "@/lib/storage";
import { isImageMime } from "@/lib/storage/sniff";
import type { UploadAttachmentInput } from "./schema";

// ---------------------------------------------------------------------------
// Attachments — one service for every entity in the app.
//
// The permission is NOT static, which is the one thing that makes this module
// look different from every other service here. `command()` takes a single
// `PermissionKey` at definition time, so there is one command PER attachable
// entity, built once from the registry below. That keeps the envelope — audit
// row in the same transaction, denials recorded, events emitted — instead of
// hand-rolling `enforce()` + `writeAudit()` and drifting from it.
//
// The audit rows are written against the PARENT's entityType/entityId, not the
// attachment's own id. So "receipt attached" and "receipt deleted" show up in
// the expense's own Activity card, next to the edit that changed its amount,
// which is where someone looking into a missing receipt would actually look.
// ---------------------------------------------------------------------------

export class AttachmentNotFoundError extends Error {
  constructor() {
    super("NOT_FOUND");
    this.name = "AttachmentNotFoundError";
  }
}

export type AttachmentRow = {
  id: string;
  entityType: string;
  entityId: string;
  kind: "IMAGE" | "DOCUMENT";
  mime: string;
  size: number;
  originalName: string;
  caption: string | null;
  isPrimary: boolean;
  uploadedByName: string | null;
  createdAt: Date;
};

const SELECT = {
  id: true,
  entityType: true,
  entityId: true,
  kind: true,
  mime: true,
  size: true,
  originalName: true,
  caption: true,
  isPrimary: true,
  uploadedByName: true,
  createdAt: true,
} satisfies Prisma.AttachmentSelect;

// --- reads -----------------------------------------------------------------

/**
 * One record's files, oldest first — upload order carries meaning for a
 * shipment's photos, so it is not reversed the way the audit trail is.
 *
 * Enforces the PARENT's read permission (lib/attachments/entities.ts).
 */
export async function listAttachments(
  entityType: AttachableType,
  entityId: string,
): Promise<AttachmentRow[]> {
  await enforce(attachableOf(entityType).read);
  return prisma.attachment.findMany({
    where: { entityType, entityId },
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
    select: SELECT,
  });
}

/**
 * Resolve a file for app/api/files/[id]. Returns the stored path alongside the
 * row, so the route never has to build one.
 *
 * This is the security boundary for downloads. The URL names a database ROW,
 * not a location: an id that is not in this database resolves to nothing, and
 * an id that is resolves only after the parent's read permission passes. There
 * is no path in the request to traverse and no filename to guess.
 */
export async function getAttachmentForDownload(
  id: string,
): Promise<(AttachmentRow & { path: string }) | null> {
  const row = await prisma.attachment.findUnique({
    where: { id },
    select: { ...SELECT, path: true },
  });
  if (!row) return null;

  // A row whose entityType is no longer in the registry is unreachable rather
  // than public: dropping an entity from the catalog must not silently turn its
  // files loose. `enforce` cannot be called with an undeclared key anyway.
  if (!isAttachable(row.entityType)) return null;
  await enforce(attachableOf(row.entityType).read);

  return row;
}

/** How many files a record carries — for a count badge, without loading them. */
export async function countAttachments(
  entityType: AttachableType,
  entityId: string,
): Promise<number> {
  await enforce(attachableOf(entityType).read);
  return prisma.attachment.count({ where: { entityType, entityId } });
}

// --- writes ----------------------------------------------------------------

type UploadArgs = {
  input: UploadAttachmentInput;
  file: File;
  /**
   * Filled in by the handler so the caller can delete the bytes if the
   * transaction rolls back. A mutable holder rather than a return value because
   * on the failure path there IS no return value.
   */
  stored: { value: StoredFile | null };
};

/**
 * One upload command per attachable entity, built from the registry so a new
 * entity gets its command by adding a line there and nothing else.
 */
const uploadCommands = Object.fromEntries(
  ATTACHABLE_TYPES.map((type) => [
    type,
    command({
      permission: ATTACHABLE[type].write,
      audit: { action: "attachment.upload", entityType: type },
      async handler(ctx, { input, file, stored }: UploadArgs) {
        // The bytes are written inside the transaction on purpose. The
        // alternative — store first, then insert — leaves a file on disk with
        // no row pointing at it whenever the insert fails, and an orphan on
        // disk is invisible. This way the only failure that can strand a file
        // is a rollback, and the caller cleans that up (see uploadAttachment).
        // It holds the transaction open for a local write of at most 10 MB,
        // which is milliseconds; the File is already fully buffered in memory
        // by the time a Server Action runs, so no network wait is involved.
        const saved = await put("attachment", file);
        stored.value = saved;

        const row = await ctx.tx.attachment.create({
          data: {
            entityType: input.entityType,
            entityId: input.entityId,
            kind: isImageMime(saved.mime) ? "IMAGE" : "DOCUMENT",
            path: saved.path,
            mime: saved.mime,
            size: saved.size,
            originalName: saved.originalName,
            caption: input.caption ?? null,
            uploadedById: ctx.user.id,
            uploadedByName: ctx.user.name,
          },
          select: SELECT,
        });

        // Against the PARENT, so the row lands in the parent's Activity card.
        ctx.audit({
          entityId: input.entityId,
          meta: {
            attachmentId: row.id,
            name: saved.originalName,
            mime: saved.mime,
            size: saved.size,
          },
        });
        ctx.emit({
          type: "attachment.uploaded",
          entityType: input.entityType,
          entityId: input.entityId,
        });
        return row;
      },
    }),
  ]),
) as Record<AttachableType, (args: UploadArgs) => Promise<AttachmentRow>>;

/**
 * Attach a file to a record. Cleans up the stored bytes if anything after the
 * write fails, so a rolled-back upload leaves nothing behind on either side.
 */
export async function uploadAttachment(
  input: UploadAttachmentInput,
  file: File,
): Promise<AttachmentRow> {
  const stored: { value: StoredFile | null } = { value: null };
  try {
    return await uploadCommands[input.entityType]({ input, file, stored });
  } catch (error) {
    if (stored.value) {
      // Never let cleanup replace the real error — the caller needs to see why
      // the upload failed, not why the tidy-up did.
      await remove(stored.value.path).catch(() => {});
    }
    throw error;
  }
}

type MutateArgs = { id: string };

const deleteCommands = Object.fromEntries(
  ATTACHABLE_TYPES.map((type) => [
    type,
    command({
      permission: ATTACHABLE[type].write,
      audit: { action: "attachment.delete", entityType: type },
      async handler(ctx, { id }: MutateArgs) {
        const row = await ctx.tx.attachment.delete({
          where: { id },
          select: { ...SELECT, path: true },
        });
        ctx.audit({
          entityId: row.entityId,
          meta: {
            attachmentId: row.id,
            name: row.originalName,
            mime: row.mime,
            size: row.size,
          },
        });
        ctx.emit({
          type: "attachment.deleted",
          entityType: row.entityType,
          entityId: row.entityId,
        });
        return row;
      },
    }),
  ]),
) as Record<AttachableType, (args: MutateArgs) => Promise<AttachmentRow & { path: string }>>;

/**
 * Detach and delete a file.
 *
 * The row goes first and the bytes second, never the other way round: if the
 * unlink succeeds and the transaction then rolls back, the app is left with a
 * row pointing at nothing, which renders as a broken download forever. A file
 * left on disk after a successful delete is the harmless direction of that
 * trade, and the orphan sweep in the runbook collects it.
 */
export async function deleteAttachment(id: string): Promise<void> {
  const type = await resolveType(id);
  const row = await deleteCommands[type]({ id });
  await remove(row.path).catch(() => {});
}

const setPrimaryCommands = Object.fromEntries(
  ATTACHABLE_TYPES.map((type) => [
    type,
    command({
      permission: ATTACHABLE[type].write,
      audit: { action: "attachment.set-primary", entityType: type },
      async handler(ctx, { id }: MutateArgs) {
        const row = await ctx.tx.attachment.findUniqueOrThrow({
          where: { id },
          select: SELECT,
        });

        // At most one primary per record. Clearing the previous holder in the
        // same transaction is what makes that true under two people pressing
        // the button at once.
        await ctx.tx.attachment.updateMany({
          where: { entityType: row.entityType, entityId: row.entityId, isPrimary: true },
          data: { isPrimary: false },
        });
        const after = await ctx.tx.attachment.update({
          where: { id },
          data: { isPrimary: true },
          select: SELECT,
        });

        ctx.audit({
          entityId: row.entityId,
          meta: { attachmentId: id, name: row.originalName },
        });
        return after;
      },
    }),
  ]),
) as Record<AttachableType, (args: MutateArgs) => Promise<AttachmentRow>>;

/** Promote one image to the record's main photo. */
export async function setPrimaryAttachment(id: string): Promise<AttachmentRow> {
  const type = await resolveType(id);
  return setPrimaryCommands[type]({ id });
}

/**
 * Which entity an attachment belongs to, so the right command (and therefore
 * the right permission) can be picked.
 *
 * Unauthenticated and unpermissioned by design: it reads nothing but the type
 * name, and the command it selects immediately enforces that type's write key.
 * Doing it the other way round is impossible — the permission cannot be known
 * before the row is.
 */
async function resolveType(id: string): Promise<AttachableType> {
  const row = await prisma.attachment.findUnique({
    where: { id },
    select: { entityType: true },
  });
  if (!row || !isAttachable(row.entityType)) throw new AttachmentNotFoundError();
  return row.entityType;
}

/**
 * Delete every attachment of a record, inside the caller's transaction.
 *
 * For a parent's own delete command: the (entityType, entityId) pair is not a
 * foreign key, so nothing cascades and a deleted draft invoice would otherwise
 * leave its scans behind as rows nothing can reach. Returns the stored paths —
 * the caller removes those bytes AFTER its transaction commits, for the same
 * reason `deleteAttachment` does.
 */
export async function deleteAttachmentsFor(
  tx: Prisma.TransactionClient,
  entityType: AttachableType,
  entityId: string,
): Promise<string[]> {
  const rows = await tx.attachment.findMany({
    where: { entityType, entityId },
    select: { path: true },
  });
  if (rows.length === 0) return [];
  await tx.attachment.deleteMany({ where: { entityType, entityId } });
  return rows.map((row) => row.path);
}

/** Remove bytes for paths returned by `deleteAttachmentsFor`, post-commit. */
export async function removeStoredFiles(paths: readonly string[]): Promise<void> {
  await Promise.all(paths.map((path) => remove(path).catch(() => {})));
}
