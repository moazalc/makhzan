import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// Every shared UI primitive that calls a hook must be a client component.
//
// `Badge` called Base UI's `useRender` without "use client". Rendered from a
// server component it ran its hooks on the server, which `next dev` tolerated
// and the production build did not: the third-party page crashed in production
// ("Element type is invalid … got: undefined") for any party that is both
// customer and vendor — the one case that put two badges in its header — and
// worked on every developer machine. A render test cannot see a failure that
// only exists in a production bundle, so the rule is checked on the source.
// ---------------------------------------------------------------------------

const dir = path.resolve(import.meta.dirname, "../../components/ui");

describe("components/ui client boundary", () => {
  const files = readdirSync(dir).filter((f) => f.endsWith(".tsx"));

  it.each(files)("%s declares \"use client\" if it calls a hook", (file) => {
    const source = readFileSync(path.join(dir, file), "utf8");
    // Direct calls only: `useX(` or `React.useX(` — not a hook merely named in a type.
    const callsHook = /(^|[^.\w]|React\.)use[A-Z]\w*\(/m.test(source);
    if (!callsHook) return;
    expect(source.trimStart().startsWith('"use client"') || source.trimStart().startsWith("'use client'")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// A server component must not hand `ConfirmAction` its trigger as an element.
//
// `ConfirmAction` clones its trigger. An element sent from a server component
// can arrive as a lazy Flight placeholder instead of an element — depending on
// the rest of the payload — and cloning that placeholder crashes the production
// render with the same "Element type is invalid … got: undefined". It hit bank
// accounts with no colour and nothing else, and never under `next dev`. Server
// call sites pass `trigger={{ label, variant, size }}` instead, which is plain
// data, so the button is built on the client.
// ---------------------------------------------------------------------------

function tsxFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith(".tsx"))
    .map((e) => path.join(e.parentPath, e.name));
}

describe("ConfirmAction from server components", () => {
  const repo = path.resolve(import.meta.dirname, "../..");
  const files = ["app", "modules", "components"]
    .flatMap((d) => tsxFiles(path.join(repo, d)))
    .filter((f) => {
      const source = readFileSync(f, "utf8").trimStart();
      return (
        source.includes("<ConfirmAction") &&
        !source.startsWith('"use client"') &&
        !source.startsWith("'use client'")
      );
    })
    .map((f) => path.relative(repo, f));

  it.each(files)("%s passes `trigger`, not children", (file) => {
    const source = readFileSync(path.join(repo, file), "utf8");
    expect(source).not.toContain("</ConfirmAction>");
  });
});
