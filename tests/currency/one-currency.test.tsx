import { beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../helpers/db";
import { openAll, REDIRECTS, sampleCompany, visits } from "../helpers/every-page";

// ---------------------------------------------------------------------------
// A company with one currency. No other may be named on any page: not in a
// figure, a dropdown, a filter or a rate box. There is no choice to make, so
// there is nothing to show (docs/superpowers/specs/2026-12-28-main-currency-
// design.md, "What each part of the app shows").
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

/** Where another currency can be switched on. */
const CHOOSER = "/settings/preferences";
/** Hidden altogether. */
const RATES = "/settings/exchange-rates";

beforeAll(async () => {
  await sampleCompany("USD");
  await prisma.appSettings.upsert({
    where: { id: "app" },
    create: { id: "app", otherCurrencies: [] },
    update: { otherCurrencies: [] },
  });
});

/** Every other currency named anywhere on the page, with the words around it. */
function others(html: string): string[] {
  const text = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  return [...text.matchAll(/\b(?:LYD|AED|EUR|CNY|TRY|GBP|SAR)\b|\bdinars?\b|\bdirhams?\b/gi)].map((m) =>
    text.slice(Math.max(0, m.index - 45), m.index + 30).trim(),
  );
}

describe("a company with one currency sees no other", () => {
  for (const { route, report, name } of visits) {
    if (route.name === CHOOSER) continue;
    it(name, async () => {
      const opened = await openAll(
        route,
        report,
        (html, id, search) => expect.soft(others(html), `${id} ${JSON.stringify(search)}`).toEqual([]),
        ["USD"],
      );
      if (route.name === RATES) expect(opened).toBe(0);
      else if (!REDIRECTS.has(route.name)) expect(opened, "rows this page opens for").toBeGreaterThan(0);
    });
  }
});
