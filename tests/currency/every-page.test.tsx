import { beforeAll, describe, expect, it, vi } from "vitest";
import { openAll, REDIRECTS, sampleCompany, visits } from "../helpers/every-page";

// ---------------------------------------------------------------------------
// Every page of the app, opened on a business that keeps its books in dollars
// and takes some dinars. The rule (docs/superpowers/specs/2026-12-28-main-
// currency-design.md, R1): a figure is in the main currency, or it is an amount
// that really moved in another one and its main value stands beside it.
//
// Pages are found on disk, so a page added later is checked without anybody
// remembering to list it here.
// ---------------------------------------------------------------------------

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, getAll: () => [] }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  forbidden: () => {
    throw new Error("FORBIDDEN");
  },
  usePathname: () => "/",
  useRouter: () => ({ push() {}, replace() {}, refresh() {}, back() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));

/** Pages where an unpaired amount in another currency is the point of the page. */
const RATE_PAGES = new Set([
  "/settings/exchange-rates"]);

beforeAll(async () => {
  await sampleCompany();
});

/** Other-currency amounts with no main value beside them, with the words around each. */
export function strayAmounts(html: string): string[] {
  const text = html
    .replace(/<(script|style|option)\b[\s\S]*?<\/\1>/g, " ")
    // A pair says both; its spans hold no nested elements but its own two or more lines.
    .replace(/<span data-money="pair"[^>]*>(?:<span[^>]*>[^<]*<\/span>)+<\/span>/g, " ")
    // A figure that is only true in its own currency, and says why in the code.
    .replace(/<span data-money="own"[^>]*>[^<]*<\/span>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;| /g, " ")
    // "USD 100.00 (LYD 500.00)"
    .replace(/USD [\d.,-]+ \([A-Z]{3} [\d.,-]+\)/g, " ")
    .replace(/\s+/g, " ");
  return [...text.matchAll(/\b(?:LYD|AED|EUR|CNY|TRY|GBP|SAR) -?\d[\d.,]*/g)].map((m) =>
    text.slice(Math.max(0, m.index - 45), m.index + m[0].length + 15).trim(),
  );
}

describe("every page speaks the main currency", () => {
  for (const { route, report, name } of visits) {
    if (RATE_PAGES.has(route.name)) continue;
    it(name, async () => {
      const opened = await openAll(route, report, (html, id, search) => {
        const stray = strayAmounts(html);
        // An old dinar debt keeps its own table until it is settled (R12), and
        // an old dinar draft is typed in dinars. Both must say their worth.
        const ownTable = search.tab === "statement" || route.name.endsWith("/edit");
        if (ownTable && stray.length) expect.soft(html.replace(/<[^>]+>/g, " ")).toMatch(/≈\s+USD/);
        else expect.soft(stray, `${id} ${JSON.stringify(search)}`).toEqual([]);
      });
      if (!REDIRECTS.has(route.name)) expect(opened, "rows this page opens for").toBeGreaterThan(0);
    });
  }
});
