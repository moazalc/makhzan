import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// Every page under app/(app) must gate itself with `guardPage`, or be on the
// exempt list below.
//
// This is a UX contract, not a security one — `enforce()` in the service is
// still what refuses the work (lib/rbac/guard.ts). Without `guardPage`, a
// permission denial renders `error.tsx`: "Something went wrong — try again",
// on a page where trying again cannot possibly help. The test exists because
// the failure is silent: nobody notices a wrong error page for a permission
// they don't have.
// ---------------------------------------------------------------------------

const APP_DIR = path.resolve(import.meta.dirname, "../../app/(app)");
// Printable documents are held to the same contract. They sit outside (app) —
// no chrome, no sidebar — but a permission denial there renders the same
// unhelpful "try again" page, and a print URL is exactly the kind of link that
// gets forwarded to someone who cannot open it.
const PRINT_DIR = path.resolve(import.meta.dirname, "../../app/(print)");

// Pages every signed-in user may see, so there is nothing to gate.
const EXEMPT = new Set([
  "page.tsx", // the dashboard — its widgets gate themselves per permission
  "profile/page.tsx", // your own account
  "whats-new/page.tsx", // app updates; every item is filtered to what you may open
  "settings/page.tsx", // the hub; each card is permission-filtered in place
  // The Documents list. `guardPage` takes permission keys and this page has
  // none to give: an attachment borrows the permission of the record it hangs
  // off (lib/attachments/entities.ts), so a `documents:read` key would be a
  // door through every wall in the app. The list narrows itself to the record
  // types the viewer can already read instead, which makes the empty table —
  // not a 403 — the correct rendering for someone with no access at all.
  "documents/page.tsx",
]);

function pagesUnder(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...pagesUnder(path.join(dir, entry.name), rel));
    else if (entry.name === "page.tsx") out.push(rel);
  }
  return out;
}

describe("guardPage coverage", () => {
  const appPages = pagesUnder(APP_DIR);
  // Keyed by the route group so a failure names which sweep found it.
  const pages: [label: string, dir: string, page: string][] = [
    ...appPages.map((page): [string, string, string] => ["(app)", APP_DIR, page]),
    ...pagesUnder(PRINT_DIR).map((page): [string, string, string] => [
      "(print)",
      PRINT_DIR,
      page,
    ]),
  ];

  it("finds the app's pages at all (guards against a silently empty sweep)", () => {
    expect(appPages.length).toBeGreaterThan(50);
  });

  it("finds the printable documents too", () => {
    expect(pages.filter(([group]) => group === "(print)").length).toBeGreaterThan(0);
  });

  it.each(pages)("%s/%s gates itself with guardPage", (_group, dir, page) => {
    if (dir === APP_DIR && EXEMPT.has(page)) return;
    const source = fs.readFileSync(path.join(dir, page), "utf8");
    expect(source).toContain("await guardPage(");
  });

  it("only names permissions that exist in the catalog", async () => {
    const { PERMISSION_KEYS } = await import("@/lib/rbac/permissions");
    const known = new Set<string>(PERMISSION_KEYS);

    for (const [, dir, page] of pages) {
      const source = fs.readFileSync(path.join(dir, page), "utf8");
      for (const call of source.matchAll(/await guardPage\(([^)]*)\)/g)) {
        for (const literal of call[1].matchAll(/"([^"]+)"/g)) {
          expect(known, `${page} → ${literal[1]}`).toContain(literal[1]);
        }
      }
    }
  });

  it("keeps the exempt list honest — every exempt page still exists", () => {
    for (const page of EXEMPT) expect(appPages).toContain(page);
  });
});
