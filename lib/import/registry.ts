import "server-only";
import { productImportResource } from "@/modules/products/import";
import type { ImportResource } from "./fields";
import { withCatalogFields } from "@/lib/catalog-profile";
import { catalogProfile } from "@/lib/preferences";

// ---------------------------------------------------------------------------
// The importable resources (D40), mirroring lib/export/registry.ts.
//
// One entry today and one more coming (§12, third parties). The registry earns
// its keep before the second entry exists, because it is what lets the route,
// the wizard and the template generator all be written against `ImportResource`
// rather than against products — which is the difference between adding third
// parties as a file and adding it as a refactor.
// ---------------------------------------------------------------------------

const IMPORTABLES: Record<string, ImportResource> = {
  [productImportResource.key]: productImportResource,
};

/**
 * The resource as this install imports it. Products follow the catalogue
 * profile (lib/catalog-profile.ts): a GENERAL install's template, column
 * matching and error report never mention a vehicle.
 */
export async function findImportable(key: string): Promise<ImportResource | null> {
  if (!Object.hasOwn(IMPORTABLES, key)) return null;
  const resource = IMPORTABLES[key];
  if (resource.key !== productImportResource.key) return resource;
  return { ...resource, fields: withCatalogFields(resource.fields, await catalogProfile()) };
}

export const IMPORT_KEYS = Object.keys(IMPORTABLES);
