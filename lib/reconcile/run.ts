import { CHECKS } from "./checks";
import type { Check, CheckResult, ReconcileDb } from "./types";

// Runs each check in order. Nothing is caught: a check that throws is a bug in
// the check, and reporting it as a failed reconciliation would blame the data.
export async function runChecks(db: ReconcileDb, checks: Check[] = CHECKS): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  for (const check of checks) {
    const failures = await check.run(db);
    results.push({ key: check.key, title: check.title, ok: failures.length === 0, failures });
  }
  return results;
}
