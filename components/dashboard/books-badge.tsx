import { Badge } from "@/components/ui/badge";
import type { BooksCheckStatus } from "@/lib/ledger/badge";

export type BooksBadgeLabels = { passed: string; problem: string; problems: string; never: string };

/**
 * The books' nightly check, for admins only (books 2d). Shadow mode is
 * invisible otherwise, so this is how anyone learns the journal disagrees with
 * the ledgers or that a posting failed.
 */
export function BooksBadge({ status, labels }: { status: BooksCheckStatus; labels: BooksBadgeLabels }) {
  if (status.problems > 0) {
    const text = status.problems === 1 ? labels.problem : labels.problems.replace("{n}", String(status.problems));
    return <Badge variant="warning">{text}</Badge>;
  }
  if (status.ok) return <Badge variant="success">{labels.passed}</Badge>;
  return <Badge variant="outline">{labels.never}</Badge>;
}
