import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// The date and name rules behind `trial` (deploy/trials/lib.sh), run in the real
// shell: a wrong one ends a client's trial on the wrong day.
// ---------------------------------------------------------------------------

const DIR = path.resolve(import.meta.dirname, "../deploy/trials");
const sh = (script: string, env: Record<string, string> = {}) => {
  const run = spawnSync("bash", ["-c", `. ./lib.sh; ${script}`], {
    cwd: DIR,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  return { ok: run.status === 0, out: run.stdout.trim() };
};
const HAS_BASH = spawnSync("bash", ["-c", "date -u -d '2026-01-31 +1 days' +%F"]).status === 0;

describe.skipIf(!HAS_BASH)("trial names", () => {
  it.each(["ali", "mustafa", "al-noor", "shop2"])("accepts %s", (name) => {
    expect(sh(`valid_name '${name}'`).ok).toBe(true);
  });
  it.each(["", "a", "Ali", "2ali", "-ali", "ali-", "al noor", "../ali", "ali;ls", "dev", "staging", "a".repeat(21)])(
    "refuses '%s'",
    (name) => {
      expect(sh(`valid_name '${name}'`).ok).toBe(false);
    },
  );
});

describe.skipIf(!HAS_BASH)("trial dates", () => {
  it("counts days across a month and a year end", () => {
    expect(sh("add_days 2026-12-15 30").out).toBe("2027-01-14");
    expect(sh("days_until 2027-01-14", { TRIAL_TODAY: "2026-12-15" }).out).toBe("30");
    expect(sh("days_until 2027-01-14", { TRIAL_TODAY: "2027-01-14" }).out).toBe("0");
    expect(sh("days_until 2027-01-14", { TRIAL_TODAY: "2027-01-20" }).out).toBe("-6");
  });

  it("sends each reminder once, at 7, 3 and 1 days", () => {
    const sent: string[] = [];
    let last = "";
    for (let left = 10; left >= 1; left--) {
      const due = sh(`due_reminder ${left} '${last}'`).out;
      if (due) {
        sent.push(`${left}:${due}`);
        last = due;
      }
    }
    expect(sent).toEqual(["7:7", "3:3", "1:1"]);
  });

  it("catches up once after missed days, with the latest reminder only", () => {
    expect(sh("due_reminder 2 ''").out).toBe("3");
    expect(sh("due_reminder 2 3").out).toBe("");
  });
});
