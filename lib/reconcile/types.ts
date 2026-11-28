import type { PrismaClient } from "@/lib/generated/prisma/client";

// One row that does not reconcile: ids, refs and the figures on both sides, all
// as strings so a Decimal never passes through a float on its way to a report.
export type CheckFailure = Record<string, string>;

export type CheckResult = { key: string; title: string; ok: boolean; failures: CheckFailure[] };

// What a check needs from the client: raw reads only, which both a client and
// an interactive transaction provide, so a backfill can run the checks on its
// own uncommitted writes.
export type ReconcileDb = Pick<PrismaClient, "$queryRaw" | "$queryRawUnsafe">;

// A named question about the database. `run` takes the client rather than
// importing the app's singleton so the CLI can point it at any DATABASE_URL.
export type Check = {
  key: string;
  title: string;
  run(db: ReconcileDb): Promise<CheckFailure[]>; // empty = pass
};
