import "server-only";
import { cache } from "react";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { command } from "@/lib/command";
import { diff } from "@/lib/audit";
import { put, remove, type StoredFile } from "@/lib/storage";
import type { OrgNames } from "@/lib/org-name";
import type { BrandingSlot, OrganizationInput } from "./schema";

// The company profile is a singleton, addressed by a fixed id and written via
// upsert so the first save creates it.
const ORG_ID = "org";

export async function getOrganization() {
  await enforce("organization:read");
  return prisma.organization.findUnique({ where: { id: ORG_ID } });
}

/**
 * The company's display names, for the app shell.
 *
 * Ungated on purpose, exactly like `getBrandingPaths()` and for the same reason
 * (§4.2 finding 5): the topbar renders for every signed-in user, and a warehouse
 * clerk has `stock:read`, not `organization:read`. Gating it would mean most of
 * the company sees a shell branded for somebody else. One column, no secrets.
 */
export const getOrganizationName = cache(async (): Promise<OrgNames> => {
  const row = await prisma.organization.findUnique({
    where: { id: ORG_ID },
    select: { name: true, nameAr: true },
  });
  // BOTH names, not one resolved server-side: the locale is a cookie the
  // language toggle flips on the client, so the shell picks with `orgName()`
  // and the header changes script the moment the toggle does.
  return { name: row?.name?.trim() || null, nameAr: row?.nameAr?.trim() || null };
});

// On the command envelope (lib/command.ts). The company profile is exactly the
// kind of row where "who changed the tax id, and to what" is worth a permanent
// answer, and it is small enough to be a safe second migration after
// third-parties.
const updateOrganizationCmd = command({
  permission: "organization:manage",
  audit: { action: "organization.update", entityType: "Organization" },
  async handler(ctx, input: OrganizationInput) {
    const data = toData(input);
    // The upsert means `before` is null on the very first save — `diff` handles
    // that and reports every field as a change, which is accurate.
    const before = await ctx.tx.organization.findUnique({ where: { id: ORG_ID } });
    const after = await ctx.tx.organization.upsert({
      where: { id: ORG_ID },
      update: data,
      create: { id: ORG_ID, ...data },
    });

    ctx.audit({
      entityId: after.id,
      entityRef: after.name,
      ...(diff(before, after) ?? {}),
    });
    ctx.emit({ type: "organization.updated", entityType: "Organization", entityId: after.id });
    return after;
  },
});

export function updateOrganization(input: OrganizationInput) {
  return updateOrganizationCmd(input);
}

// Maps validated input to the row; undefined optionals become explicit null so
// edits clear them, and ISO codes are normalized to uppercase.
function toData(input: OrganizationInput) {
  return {
    name: input.name,
    nameAr: input.nameAr ?? null,
    legalName: input.legalName ?? null,
    taxId: input.taxId ?? null,
    email: input.email ?? null,
    phone: input.phone ?? null,
    website: input.website ?? null,
    addressLine1: input.addressLine1 ?? null,
    addressLine2: input.addressLine2 ?? null,
    city: input.city ?? null,
    state: input.state ?? null,
    postalCode: input.postalCode ?? null,
    country: input.country?.toUpperCase() ?? null,
  } satisfies Prisma.OrganizationUncheckedUpdateInput;
}

// --- branding ---------------------------------------------------------------

/**
 * Which column each slot writes. A map rather than a template string so the
 * only column names in play are ones that exist.
 */
const BRANDING_COLUMN = {
  logo: "logoPath",
  stamp: "stampPath",
} as const satisfies Record<BrandingSlot, "logoPath" | "stampPath">;

export type BrandingPaths = { logo: string | null; stamp: string | null };

/**
 * The logo and stamp paths, with NO `enforce()` — deliberately, and for exactly
 * the reason `getSettings()` has none (spec §4.2 finding 5).
 *
 * These are read by the print layer, and a warehouse clerk printing a delivery
 * note has `invoices:read`, not `organization:read`. Gating this would mean the
 * company's own documents come out unbranded for most of the people who print
 * them. The page and the write are gated instead; the paths themselves are not
 * user data.
 *
 * `cache()`d, so a document that renders the header twice still costs one query.
 */
export const getBrandingPaths = cache(async (): Promise<BrandingPaths> => {
  const row = await prisma.organization.findUnique({
    where: { id: ORG_ID },
    select: { logoPath: true, stampPath: true },
  });
  return { logo: row?.logoPath ?? null, stamp: row?.stampPath ?? null };
});

type BrandingArgs = {
  slot: BrandingSlot;
  file: File;
  stored: { value: StoredFile | null };
};

const updateBrandingCmd = command({
  permission: "organization:manage",
  audit: { action: "organization.branding.update", entityType: "Organization" },
  async handler(ctx, { slot, file, stored }: BrandingArgs) {
    const column = BRANDING_COLUMN[slot];
    const before = await ctx.tx.organization.findUnique({
      where: { id: ORG_ID },
      // Both columns selected rather than the computed one: a dynamic key makes
      // Prisma's result type `{}`, and the read below would be `undefined`.
      select: { logoPath: true, stampPath: true },
    });

    const saved = await put("org", file);
    stored.value = saved;

    await ctx.tx.organization.upsert({
      where: { id: ORG_ID },
      update: { [column]: saved.path },
      // A branding upload before the profile has ever been saved is unusual but
      // not an error; the name is required, so it gets a placeholder the form
      // immediately overwrites.
      create: { id: ORG_ID, name: "", [column]: saved.path },
    });

    ctx.audit({
      entityId: ORG_ID,
      entityRef: slot,
      meta: { slot, name: saved.originalName, mime: saved.mime, size: saved.size },
    });
    ctx.emit({ type: "organization.branding.updated", entityType: "Organization", entityId: ORG_ID });

    // The path the slot USED to hold, so the caller can drop those bytes once
    // the row is committed. Replacing a logo must not leave the old one on disk
    // forever — nothing else will ever reference it again.
    return before?.[column] ?? null;
  },
});

/** Upload a new logo or stamp, replacing whatever the slot held. */
export async function updateBranding(slot: BrandingSlot, file: File): Promise<void> {
  const stored: { value: StoredFile | null } = { value: null };
  let replaced: string | null = null;
  try {
    replaced = await updateBrandingCmd({ slot, file, stored });
  } catch (error) {
    // Rolled back: the row still points at the old file, so the new bytes are
    // the ones that must go.
    if (stored.value) await remove(stored.value.path).catch(() => {});
    throw error;
  }
  // Committed: nothing references the previous file any more.
  if (replaced) await remove(replaced).catch(() => {});
}

const clearBrandingCmd = command({
  permission: "organization:manage",
  audit: { action: "organization.branding.update", entityType: "Organization" },
  async handler(ctx, { slot }: { slot: BrandingSlot }) {
    const column = BRANDING_COLUMN[slot];
    const before = await ctx.tx.organization.findUnique({
      where: { id: ORG_ID },
      // Both columns selected rather than the computed one: a dynamic key makes
      // Prisma's result type `{}`, and the read below would be `undefined`.
      select: { logoPath: true, stampPath: true },
    });
    await ctx.tx.organization.update({
      where: { id: ORG_ID },
      data: { [column]: null },
    });
    ctx.audit({ entityId: ORG_ID, entityRef: slot, meta: { slot, cleared: true } });
    return before?.[column] ?? null;
  },
});

/** Remove the logo or stamp. Row first, bytes second — see deleteAttachment. */
export async function clearBranding(slot: BrandingSlot): Promise<void> {
  const removed = await clearBrandingCmd({ slot });
  if (removed) await remove(removed).catch(() => {});
}
