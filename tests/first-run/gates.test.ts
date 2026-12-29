import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Every way into the business data waits for the setup. Read from disk, so a new
// API route fails here until somebody decides which side it is on.

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

/** Open before the setup: signing in, the pictures of the shell, and the backups. */
const OPEN = ["auth/[...all]", "backups/[stamp]", "files/org/[slot]", "files/user/[id]/avatar", "public/branding/logo"];

const routes = (fs.readdirSync(path.join(ROOT, "app/api"), { recursive: true }) as string[])
  .map((f) => f.replaceAll("\\", "/"))
  .filter((f) => f.endsWith("/route.ts"))
  .map((f) => f.replace("/route.ts", ""));

describe("before the setup is finished", () => {
  it.each(["app/(app)/layout.tsx", "app/(print)/layout.tsx"])("%s leads to it", (file) => {
    expect(read(file)).toMatch(/setupComplete\) redirect\("\/setup"\)/);
  });

  it("only these API routes answer", () => {
    // The two import downloads share lib/import/download.ts.
    expect(read("lib/import/download.ts")).toContain("await refuseBeforeSetup()");
    const open = routes.filter((r) => !/refuseBeforeSetup\(\)|importDownload\(/.test(read(`app/api/${r}/route.ts`)));
    expect(open.sort()).toEqual(OPEN);
  });
});
