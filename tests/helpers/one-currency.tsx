import { beforeAll, describe, expect, it } from "vitest";
import { CURRENCY_CODES, type CurrencyCode } from "@/lib/currencies";
import { openAll, REDIRECTS, sampleCompany, visits } from "./every-page";

// ---------------------------------------------------------------------------
// A company with one currency. No other may be named on any page: not in a
// figure, a dropdown, a filter or a rate box. There is no choice to make, so
// there is nothing to show (docs/superpowers/specs/2026-12-28-main-currency-
// design.md, "What each part of the app shows").
// ---------------------------------------------------------------------------

/** Where another currency can be switched on. */
const CHOOSER = "/settings/preferences";
/** Hidden altogether. */
const RATES = "/settings/exchange-rates";

/** Every other currency named anywhere on the page, with the words around it. */
function others(html: string, main: string): string[] {
  const text = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  const codes = CURRENCY_CODES.filter((c) => c !== main).join("|");
  const found = [...text.matchAll(new RegExp(`\\b(?:${codes})\\b`, "g")), ...text.matchAll(/\b(?:dollar|dinar|dirham)s?\b|\{currency\}/gi)];
  return found.map((m) => text.slice(Math.max(0, m.index - 45), m.index + 30).trim());
}

export const oneCurrency = (main: CurrencyCode) => describe(`a company that only uses ${main} sees no other`, () => {
  beforeAll(async () => {
    await sampleCompany(main);
  });

  for (const { route, report, name } of visits) {
    if (route.name === CHOOSER) continue;
    it(name, async () => {
      const opened = await openAll(
        route,
        report,
        (html, id, search) => expect.soft(others(html, main), `${id} ${JSON.stringify(search)}`).toEqual([]),
        [main],
      );
      if (route.name === RATES) expect(opened).toBe(0);
      else if (!REDIRECTS.has(route.name)) expect(opened, "rows this page opens for").toBeGreaterThan(0);
    });
  }
});
