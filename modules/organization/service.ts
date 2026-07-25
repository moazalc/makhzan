import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { command } from "@/lib/command";
import { diff } from "@/lib/audit";
import type { OrganizationInput } from "./schema";

// The company profile is a singleton, addressed by a fixed id and written via
// upsert so the first save creates it.
const ORG_ID = "org";

export async function getOrganization() {
  await enforce("organization:read");
  return prisma.organization.findUnique({ where: { id: ORG_ID } });
}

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
    baseCurrency: input.baseCurrency.toUpperCase(),
  } satisfies Prisma.OrganizationUncheckedUpdateInput;
}
