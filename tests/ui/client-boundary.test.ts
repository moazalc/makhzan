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
