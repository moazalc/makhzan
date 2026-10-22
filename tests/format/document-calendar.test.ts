import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// A printed document is the COMPANY's paper, so it renders in
// `AppSettings.documentCalendar` and never in the calendar of whoever happened
// to press Print. Two clerks printing the same invoice must produce the same
// sheet.
//
// This is a structural test because the failure mode is invisible: a print page
// that reached for `getCalendar()` would look right in every review and in
// every screenshot taken by one person, and would only be caught by two people
// with different preferences comparing paper.
//
// It follows tests/rbac/guard-pages.test.ts, which sweeps the same tree for the
// same reason — a per-page convention nothing else enforces.
// ---------------------------------------------------------------------------

const PRINT_ROOT = join(process.cwd(), "app", "(print)");

function pagesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return pagesUnder(path);
    return entry.name === "page.tsx" ? [path] : [];
  });
}

const pages = pagesUnder(PRINT_ROOT);

describe("printed documents use the company calendar", () => {
  it("finds the print pages at all, so a passing sweep means something", () => {
    expect(pages.length).toBeGreaterThan(5);
  });

  it.each(pages.map((p) => [p.slice(PRINT_ROOT.length + 1), p]))(
    "%s does not resolve the viewer's own calendar",
    (_label, path) => {
      const source = readFileSync(path, "utf8");
      expect(source).not.toContain("getCalendar");
    },
  );

  // A page either resolves the calendar itself or hands its document to
  // `PrintRoute`, which resolves it once for every document it renders.
  it("every print page that renders a date resolves documentCalendar", () => {
    const missing = pages.filter((path) => {
      const source = readFileSync(path, "utf8");
      return (
        source.includes("calendar={calendar}") &&
        !source.includes("documentCalendar") &&
        !source.includes("<PrintRoute")
      );
    });
    expect(missing).toEqual([]);
  });

  it("the shared print route resolves the company calendar, not the viewer's", () => {
    const source = readFileSync(join(process.cwd(), "components", "print", "print-route.tsx"), "utf8");
    expect(source).toContain("documentCalendar()");
    expect(source).not.toContain("getCalendar");
  });
});
