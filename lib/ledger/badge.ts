import type { PrismaClient } from "@/lib/generated/prisma/client";

export type BooksCheckStatus = {
  /** When the newest nightly check ran; null before the first. */
  ranAt: Date | null;
  /** Failing rows in that run plus journal failures still open. */
  problems: number;
  /** That run's verdict; null before the first. */
  ok: boolean | null;
};

/** What the admin badge on the dashboard shows (books 2d, Decision 2). The page gates it on settings:manage. */
export async function booksCheckStatus(db: Pick<PrismaClient, "journalCheckRun" | "journalFailure">): Promise<BooksCheckStatus> {
  const [run, open] = await Promise.all([
    db.journalCheckRun.findFirst({ orderBy: { ranAt: "desc" }, select: { ranAt: true, ok: true, failureCount: true } }),
    db.journalFailure.count({ where: { resolvedAt: null } }),
  ]);
  return { ranAt: run?.ranAt ?? null, problems: (run?.failureCount ?? 0) + open, ok: run?.ok ?? null };
}
