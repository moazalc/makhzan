import type { PrismaClient } from "@/lib/generated/prisma/client";

// One row that does not reconcile: ids, refs and the figures on both sides, all
// as strings so a Decimal never passes through a float on its way to a report.
export type CheckFailure = Record<string, string>;

export type CheckResult = { key: string; title: string; ok: boolean; failures: CheckFailure[] };

// A named question about the database. `run` takes the client rather than
// importing the app's singleton so the CLI can point it at any DATABASE_URL.
export type Check = {
  key: string;
  title: string;
  run(db: PrismaClient): Promise<CheckFailure[]>; // empty = pass
};
