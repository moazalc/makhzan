import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CURRENCY_CODES } from "@/lib/currencies";

// ---------------------------------------------------------------------------
// No screen may name a currency in code. The company's main currency comes from
// `getMainCurrency()` / `useMainCurrency()`, any other from the row it belongs
// to: a "USD" typed into a page is wrong for the next company.
// ---------------------------------------------------------------------------

const ROOT = path.resolve(import.meta.dirname, "../..");

const files = ["app", "modules", "components"].flatMap((dir) =>
  (fs.readdirSync(path.join(ROOT, dir), { recursive: true }) as string[])
    .map((f) => `${dir}/${f.replaceAll("\\", "/")}`)
    .filter((f) => /\.tsx?$/.test(f)),
);

/** Code only: a comment may say "LYD" to explain itself. */
const withoutComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const fixed = files.filter((f) =>
  new RegExp(`["'\`](${CURRENCY_CODES.join("|")})["'\`]`).test(withoutComments(fs.readFileSync(path.join(ROOT, f), "utf8"))),
);

describe("currencies are never typed into the code", () => {
  it("names none", () => {
    expect(files.length).toBeGreaterThan(500);
    expect(fixed).toEqual([]);
  });
});
