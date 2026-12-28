import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { DuplicateWarning, type DuplicateMatch } from "@/components/ui/duplicate-warning";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/config";

// ---------------------------------------------------------------------------
// The "this already exists" panel, as MARKUP.
//
// Two details in here are load-bearing and invisible to a service test:
//
//   1. **The override is a submit BUTTON carrying `confirmDuplicate=1`**, not a
//      hidden input. A hidden input would be present on the first submit too,
//      and the warning would never appear at all — the feature would silently
//      do nothing while looking finished.
//   2. **Every match opens in a NEW TAB.** The answer to "is this the same
//      customer" is on the other record, and a link that navigated away would
//      throw away the form the person has just filled in.
//
// No database: the component is a pure function of its props.
// ---------------------------------------------------------------------------

const MATCH: DuplicateMatch = {
  id: "cust-1",
  ref: "C0007",
  label: "شركة النور",
  status: "ACTIVE",
  matchedOn: ["name"],
};

async function render(
  matches: DuplicateMatch[],
  locale: Locale = "en",
): Promise<string> {
  const dict = await getDictionary(locale);
  return renderToStaticMarkup(
    <I18nProvider value={{ locale, dir: locale === "ar" ? "rtl" : "ltr", calendar: "gregorian", mainCurrency: "USD", dict }}>
      <DuplicateWarning matches={matches} hrefFor={(id) => `/third-parties/${id}`} />
    </I18nProvider>,
  );
}

describe("DuplicateWarning", () => {
  it("renders nothing when there is nothing to warn about", async () => {
    expect(await render([])).toBe("");
  });

  it("names each match by its ref and label", async () => {
    const html = await render([MATCH]);

    expect(html).toContain("C0007");
    expect(html).toContain("شركة النور");
  });

  it("links each match to its own record", async () => {
    const html = await render([MATCH]);

    expect(html).toContain('href="/third-parties/cust-1"');
  });

  it("opens matches in a new tab so the filled-in form survives", async () => {
    const html = await render([MATCH]);

    expect(html).toContain('target="_blank"');
  });

  it("offers the override as a submit button carrying confirmDuplicate", async () => {
    // The single most important assertion in this file, and it has to look at
    // the BUTTON TAG rather than at the page. An earlier version of this test
    // asserted only that `name="confirmDuplicate"` appeared somewhere in the
    // markup, which a hidden input satisfies just as well — and a hidden input
    // is exactly the bug: it would be submitted on the FIRST attempt too, so
    // the warning would never appear and the feature would silently do nothing.
    const html = await render([MATCH]);

    const button = html.match(/<button[^>]*>/)?.[0];
    expect(button).toBeDefined();
    expect(button).toContain('type="submit"');
    expect(button).toContain('name="confirmDuplicate"');
    expect(button).toContain('value="1"');
  });

  it("carries confirmDuplicate nowhere except on that button", async () => {
    // The other half of the same guard: any second carrier — a hidden input, a
    // form attribute — reintroduces the always-confirmed bug on its own.
    const html = await render([MATCH]);

    const carriers = html.match(/name="confirmDuplicate"/g) ?? [];
    expect(carriers).toHaveLength(1);
    expect(html).not.toMatch(/<input[^>]*name="confirmDuplicate"/);
  });

  it("marks an archived match, and leaves an active one unmarked", async () => {
    const dict = await getDictionary("en");
    const archived = await render([{ ...MATCH, status: "ARCHIVED" }]);
    const active = await render([MATCH]);

    expect(archived).toContain(dict.duplicates.archived);
    expect(active).not.toContain(dict.duplicates.archived);
  });

  it("says which kinds of field matched", async () => {
    const dict = await getDictionary("en");
    const html = await render([{ ...MATCH, matchedOn: ["name", "phone"] }]);

    expect(html).toContain(dict.duplicates.matchedOn.name);
    expect(html).toContain(dict.duplicates.matchedOn.phone);
  });

  it("renders in Arabic too", async () => {
    const dict = await getDictionary("ar");
    const html = await render([MATCH], "ar");

    expect(html).toContain(dict.duplicates.saveAnyway);
    expect(html).toContain(dict.duplicates.matchedOn.name);
  });

  it("uses the singular heading for one match and the plural for several", async () => {
    const dict = await getDictionary("en");

    expect(await render([MATCH])).toContain(dict.duplicates.titleOne);
    expect(await render([MATCH, { ...MATCH, id: "cust-2", ref: "C0008" }])).toContain(
      dict.duplicates.titleMany,
    );
  });
});
