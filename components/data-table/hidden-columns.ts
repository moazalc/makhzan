// ---------------------------------------------------------------------------
// Columns hidden from a table, carried in the URL as `?hide=tax,discount`.
//
// The URL and not a saved preference: a fresh visit shows every column again
// (client decision, 2026-10-21). Living in the query string is also what makes
// the export match the screen — the export link carries the page's params, and
// the export route drops the same columns (app/api/export/[resource]/route.ts).
//
// Hiding is a CSS rule rather than a re-render, so the server-rendered table
// needs no new prop on any of the pages that use it: every header, body and
// footer cell carries `data-col`, and one rule per hidden id switches it off.
// ---------------------------------------------------------------------------

export const HIDE_PARAM = "hide";

/** Column ids are code identifiers; anything else is dropped before it reaches CSS. */
const COLUMN_ID = /^[A-Za-z][\w-]*$/;

export function parseHidden(value: string | null | undefined): Set<string> {
  const ids = (value ?? "").split(",").map((id) => id.trim());
  return new Set(ids.filter((id) => COLUMN_ID.test(id)));
}

export function hiddenColumnsCss(hidden: Set<string>): string {
  return [...hidden]
    .map((id) => `[data-slot="data-table"] [data-col="${id}"]{display:none}`)
    .join("");
}
