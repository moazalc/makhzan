import "server-only";
import { productImportResource } from "@/modules/products/import";
import type { ImportResource } from "./fields";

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

export function findImportable(key: string): ImportResource | null {
  return Object.hasOwn(IMPORTABLES, key) ? IMPORTABLES[key] : null;
}

export const IMPORT_KEYS = Object.keys(IMPORTABLES);
