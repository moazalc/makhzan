import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import type { OrganizationInput } from "./schema";

// The company profile is a singleton, addressed by a fixed id and written via
// upsert so the first save creates it.
const ORG_ID = "org";

export async function getOrganization() {
  await enforce("organization:read");
  return prisma.organization.findUnique({ where: { id: ORG_ID } });
}

export async function updateOrganization(input: OrganizationInput) {
  await enforce("organization:manage");
  const data = toData(input);
  return prisma.organization.upsert({
    where: { id: ORG_ID },
    update: data,
    create: { id: ORG_ID, ...data },
  });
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
