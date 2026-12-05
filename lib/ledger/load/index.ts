import type { Prisma } from "@/lib/generated/prisma/client";
import type { LoadCtx, Loader, SourceType } from "../source";

// The loader for every source. Filled in by the selling, buying and money
// loader files; a source with no loader yet fails its post as NO_LOADER.

export const LOADERS: Partial<Record<SourceType, Loader>> = {};

const overrides = new Map<SourceType, Loader>();

/** Tests only: replace one source's loader (null restores it). */
export function __setLoaderForTest(type: SourceType, loader: Loader | null): void {
  if (loader) overrides.set(type, loader);
  else overrides.delete(type);
}

export function loaderFor(type: SourceType): Loader | undefined {
  return overrides.get(type) ?? LOADERS[type];
}

export function makeLoadCtx(_tx: Prisma.TransactionClient): LoadCtx {
  return { firstUsdRate: async () => null };
}
