import { describe, expect, it } from "vitest";
import { hiddenColumnsCss, parseHidden } from "@/components/data-table/hidden-columns";

// Hidden table columns live in the URL (`?hide=tax,discount`) — not saved
// anywhere, so a fresh visit shows every column again (client decision,
// 2026-10-21) — and the export reads the same param, so the file matches.
describe("hidden columns", () => {
  it("reads the ids from ?hide=, ignoring blanks and duplicates", () => {
    expect([...parseHidden("tax, discount,,tax")]).toEqual(["tax", "discount"]);
    expect([...parseHidden(null)]).toEqual([]);
  });

  it("drops anything that is not a plain column id, so the CSS cannot be injected into", () => {
    expect([...parseHidden('tax,"]{}*{display:none}')]).toEqual(["tax"]);
  });

  it("writes one rule hiding header, cells and footer of each hidden column", () => {
    expect(hiddenColumnsCss(new Set(["tax"]))).toBe(
      '[data-slot="data-table"] [data-col="tax"]{display:none}',
    );
    expect(hiddenColumnsCss(new Set())).toBe("");
  });
});
