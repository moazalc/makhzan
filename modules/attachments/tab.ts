import "server-only";

import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import {
  attachableOf,
  type AttachableType,
  type AttachmentKindKey,
} from "@/lib/attachments/entities";
import { getAttachmentCount } from "./queries";

/**
 * Whether an entity's Documents TAB should exist, and how many files sit behind
 * it.
 *
 * This mirrors — and must keep mirroring — the two conditions under which
 * <AttachmentsCard> renders null: no read permission, or nothing to show and no
 * way to add anything. A tab is a promise that there is something on the other
 * side of it, so a tab that opens onto a blank panel is worse than no tab. If
 * you change a `return null` in attachments-card.tsx, change this with it.
 *
 * The permission check has to come BEFORE the count: `countAttachments` enforces
 * the read permission itself and throws, which would take down the whole page
 * for a viewer who simply should not see the tab.
 */
export async function getAttachmentsTab(
  entityType: AttachableType,
  entityId: string,
  /**
   * Count only this kind. MUST match the `kind` given to <AttachmentsCard> on
   * the same page — products count documents only, because their photos live
   * on the form and the Identification panel, and counting those here would
   * promise a tab full of files that the panel behind it does not show.
   */
  kind?: AttachmentKindKey,
) {
  const entity = attachableOf(entityType);
  const user = await getCurrentUser();

  if (!can(user, entity.read)) return { show: false, count: 0 };

  const count = await getAttachmentCount(entityType, entityId, kind);
  return { show: count > 0 || can(user, entity.write), count };
}
