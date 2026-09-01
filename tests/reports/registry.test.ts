import { describe, expect, it } from "vitest";
import { allReports, visibleReports } from "@/modules/reports/catalogue";
import { allRunnableReports, getReport } from "@/modules/reports/registry";
import { PERMISSION_KEYS } from "@/lib/rbac/permissions";

// ---------------------------------------------------------------------------
// The catalogue sweep.
//
// The registry is the single place that says which reports exist, and the hub,
// the sidebar, the [key] route, the export adapter and the print route are all
// generated from it. These tests are what make "one entry, five places" safe:
// they fail when an entry is malformed rather than when a page 500s in Arabic
// on a Thursday.
// ---------------------------------------------------------------------------

const reports = allReports();

describe("the report catalogue", () => {
  it("has at least one report", () => {
    expect(reports.length).toBeGreaterThan(0);
  });

  it("gives every report a unique key that matches its route segment", () => {
    const keys = reports.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) expect(key).toMatch(/^[a-z][a-z0-9-]*$/);
  });

  it("names only permissions that exist in the catalog", () => {
    // A typo'd key would silently grant nothing to nobody, and the report would
    // be invisible to everyone including an administrator.
    for (const report of reports) {
      for (const key of report.permissions) {
        expect(PERMISSION_KEYS).toContain(key);
      }
    }
  });

  it("lists its own subject permission first", () => {
    for (const report of reports) {
      expect(report.permissions[0]).toBe(report.permission);
      expect(report.permissions[0]).toMatch(/^reports:/);
    }
  });

  it("carries a title, description and section in both languages", () => {
    for (const report of reports) {
      for (const field of [report.title, report.description, report.section]) {
        expect(field.en.length).toBeGreaterThan(0);
        expect(field.ar.length).toBeGreaterThan(0);
        // A missing Arabic string usually shows up as the English one copied.
        expect(field.ar).not.toBe(field.en);
      }
    }
  });

  it("gives every dimension a label in both languages and a chart shape", () => {
    for (const report of reports) {
      for (const dimension of report.dimensions ?? []) {
        expect(dimension.key).toMatch(/^[a-z][a-zA-Z0-9]*$/);
        expect(dimension.label.en.length).toBeGreaterThan(0);
        expect(dimension.label.ar.length).toBeGreaterThan(0);
        expect(dimension.chart).toBeTruthy();
      }
    }
  });

  it("defaults every sliceable report to one of its own dimensions", () => {
    for (const report of reports) {
      if (!report.dimensions?.length) continue;
      expect(report.dimensions.map((d) => d.key)).toContain(report.defaultDimension);
    }
  });

  it("gives every extras schema a complete set of defaults", () => {
    // The engine falls back to `extras.parse({})` on malformed input, so a
    // field without a default turns a hand-edited URL into a 500.
    for (const report of reports) {
      if (!report.extras) continue;
      expect(() => report.extras!.parse({})).not.toThrow();
    }
  });
});

describe("the catalogue and its runners cannot drift", () => {
  // The split exists because a report's metadata reaches the CLIENT bundle
  // (the sidebar reads it through lib/navigation) while its `run` reaches into
  // a server-only service. TypeScript already refuses a missing or extra
  // runner; this catches the case it cannot see — a runner wired to the wrong
  // report, which would silently show one report's numbers under another's
  // name.
  it("gives every catalogued report a runner", () => {
    const runnable = allRunnableReports();
    expect(runnable.map((r) => r.key).sort()).toEqual(reports.map((r) => r.key).sort());
    for (const report of runnable) {
      expect(report.run).toBeTypeOf("function");
    }
  });

  it("gives each report its own runner, never a neighbour's", () => {
    // The copy-paste failure this split invites: a second entry added by
    // duplicating the first and forgetting to change the function. Two reports
    // would then show identical numbers under different names and headers,
    // which reads as a data problem rather than a wiring one.
    const runners = allRunnableReports().map((r) => r.run);
    expect(new Set(runners).size).toBe(runners.length);
  });
});

describe("getReport", () => {
  it("finds a report by its key", () => {
    expect(getReport("sales-margin")?.key).toBe("sales-margin");
  });

  it("returns null for a key that is not in the catalogue", () => {
    // The [key] route turns this into a 404 rather than an exception.
    expect(getReport("profit-and-loss")).toBeNull();
    expect(getReport("")).toBeNull();
  });
});

describe("visibleReports", () => {
  it("hides a report when the viewer lacks its subject permission", () => {
    const can = (key: string) => key !== "reports:sales";
    expect(visibleReports(can).map((r) => r.key)).not.toContain("sales-margin");
  });

  it("hides a report when the viewer lacks the module permission it reaches into", () => {
    // Someone granted reports:sales but not invoices:read must not see a
    // catalogue entry whose page would immediately deny them.
    const can = (key: string) => key !== "invoices:read";
    expect(visibleReports(can).map((r) => r.key)).not.toContain("sales-margin");
  });

  it("shows a report when every permission it needs is held", () => {
    expect(visibleReports(() => true).map((r) => r.key)).toContain("sales-margin");
  });

  it("shows nothing to a viewer with no permissions at all", () => {
    expect(visibleReports(() => false)).toHaveLength(0);
  });
});
