import { describe, expect, it } from "vitest";
import { renderTemplate } from "@/lib/mail/render";

// ---------------------------------------------------------------------------
// Email markup is not web markup: clients strip <style>, many refuse to load a
// stylesheet at all, and Arabic mail that arrives without an explicit direction
// renders as a mirror-image mess. Those are claims about the RENDERED STRING, so
// the only honest way to assert them is to render the template — the same
// reasoning as tests/documents/paper.test.tsx.
//
// The reset URL carries the token, so "the link survives rendering intact" is
// the single most load-bearing assertion here: a mangled URL is a reset flow
// that fails only in production, only for real users.
// ---------------------------------------------------------------------------

const DATA = {
  url: "https://erp.example.test/reset-password?token=abc123",
  userName: "Layla",
  orgName: "Makhzan Trading",
  expiresInMinutes: 60,
};

describe("renderTemplate — reset-password", () => {
  it("puts the reset URL in both the HTML and the plain-text part", () => {
    const { html, text } = renderTemplate("reset-password", "en", DATA);

    expect(html).toContain(DATA.url);
    expect(text).toContain(DATA.url);
  });

  it("always returns a non-empty subject and plain-text alternative", () => {
    for (const locale of ["en", "ar"] as const) {
      const { subject, text } = renderTemplate("reset-password", locale, DATA);
      expect(subject.trim().length).toBeGreaterThan(0);
      expect(text.trim().length).toBeGreaterThan(0);
    }
  });

  it("renders Arabic RTL and English LTR", () => {
    const ar = renderTemplate("reset-password", "ar", DATA);
    const en = renderTemplate("reset-password", "en", DATA);

    expect(ar.html).toContain('dir="rtl"');
    expect(ar.html).toContain('lang="ar"');
    expect(en.html).toContain('dir="ltr"');
    expect(en.html).toContain('lang="en"');
    expect(ar.subject).not.toBe(en.subject);
  });

  it("uses inline styles only — no <style> block and no external stylesheet", () => {
    const { html } = renderTemplate("reset-password", "ar", DATA);

    expect(html).not.toMatch(/<style/i);
    expect(html).not.toMatch(/<link/i);
    expect(html).toMatch(/style="/);
  });

  it("lays out with tables rather than flex or grid", () => {
    const { html } = renderTemplate("reset-password", "en", DATA);

    expect(html).toMatch(/<table/i);
    expect(html).not.toMatch(/display:\s*(flex|grid)/i);
  });

  it("escapes data that came from a user", () => {
    const { html } = renderTemplate("reset-password", "en", {
      ...DATA,
      userName: '<script>alert("x")</script>',
      orgName: "Ben & Sons <Ltd>",
    });

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Ben &amp; Sons");
  });

  it("carries the company name and the recipient's name", () => {
    const { html, text } = renderTemplate("reset-password", "en", DATA);

    for (const part of [html, text]) {
      expect(part).toContain("Makhzan Trading");
      expect(part).toContain("Layla");
    }
  });

  it("tells the recipient how long the link is good for", () => {
    const en = renderTemplate("reset-password", "en", DATA);
    const ar = renderTemplate("reset-password", "ar", DATA);

    expect(en.text).toContain("60");
    expect(ar.text).toContain("60");
  });

  it("leaves no unresolved placeholders", () => {
    for (const locale of ["en", "ar"] as const) {
      const { subject, html, text } = renderTemplate("reset-password", locale, DATA);
      for (const part of [subject, html, text]) {
        expect(part).not.toMatch(/\{\w+\}/);
      }
    }
  });

  it("keeps markup out of the plain-text part", () => {
    const { text } = renderTemplate("reset-password", "ar", DATA);

    expect(text).not.toMatch(/<[a-z][^>]*>/i);
  });
});
