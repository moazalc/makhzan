import "server-only";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/rbac/session";
import { viewerChecker } from "@/lib/rbac/access";
import { RELEASES, unseenReleases, visibleReleases } from "@/lib/releases";

// ---------------------------------------------------------------------------
// What's new: which updates the signed-in person has not seen yet, and marking
// them seen. No permission of its own — it is about the reader's own account,
// and every item is already filtered to what that reader may open.
// ---------------------------------------------------------------------------

/** Every update this person may read, and the ones they have not seen. */
export async function getWhatsNew() {
  const user = await getCurrentUser();
  if (!user) return { releases: [], unseen: [] };
  const record = await prisma.user.findUnique({
    where: { id: user.id },
    select: { lastSeenReleaseId: true, createdAt: true },
  });
  const can = viewerChecker(user);
  return {
    releases: visibleReleases(can),
    unseen: record ? unseenReleases(record, can) : [],
  };
}

/** The newest update counts as seen — opened the page, or closed the toast. */
export async function markWhatsNewSeen() {
  const user = await getCurrentUser();
  const latest = RELEASES[0];
  if (!user || !latest) return;
  await prisma.user.update({ where: { id: user.id }, data: { lastSeenReleaseId: latest.id } });
}
