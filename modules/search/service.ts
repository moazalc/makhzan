import "server-only";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { getLogger } from "@/lib/request-context";
import { getLocale } from "@/lib/i18n/locale";
import { ENTITIES } from "./registry";
import {
  MIN_QUERY_LENGTH,
  PER_TYPE_LIMIT,
  type SearchGroup,
  type SearchResponse,
} from "./types";

// ---------------------------------------------------------------------------
// The fan-out behind the command palette.
//
// Deliberately thin. It decides three things — who may be asked, how little is
// asked of them, and what a failure costs — and holds no knowledge of any
// entity, because a second place that knows how to find a product is a second
// place for the two to disagree.
//
// `can()`, not `enforce()`: a palette is a place you type a word, not a place
// you assert a right. A user without `banking:read` should see the sections
// they may see and no banking one — not an error, and certainly not a 403 that
// tells them a matching account exists.
// ---------------------------------------------------------------------------

export async function searchAll(q: string): Promise<SearchResponse> {
  const query = q.trim();
  if (query.length < MIN_QUERY_LENGTH) return { groups: [] };

  const user = await getCurrentUser();
  if (!user) return { groups: [] };

  const viewer = { isSuperAdmin: user.isSuperAdmin, permissions: user.permissions };
  const locale = await getLocale();

  // Entities the viewer may not read are not queried at all — the cheapest
  // possible filter, and it means an absent section is indistinguishable from
  // an empty one.
  const allowed = ENTITIES.filter((entity) => can(viewer, entity.permission));

  const settled = await Promise.all(
    allowed.map(async (entity): Promise<SearchGroup | null> => {
      try {
        const hits = await entity.search(query, PER_TYPE_LIMIT, locale);
        return hits.length ? { type: entity.type, hits } : null;
      } catch (error) {
        // One slow or broken entity degrades its own section. Blanking the
        // whole palette because the loans table is unhappy would make every
        // other section unreachable at exactly the wrong moment.
        const log = await getLogger();
        log.error("search entity failed", { entity: entity.type, error });
        return null;
      }
    }),
  );

  return { groups: settled.filter((g): g is SearchGroup => g !== null) };
}
