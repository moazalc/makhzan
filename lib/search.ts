import { foldDigits } from "./dupe-keys";
// Shared free-text search for list views. Every list turns the URL's `?q=` into
// a Prisma `where` fragment through this, so the matching rules are identical
// everywhere instead of being re-hand-rolled per module.
//
// Two rules the old per-module `OR` lists got wrong:
//
//  1. The query is split into words. Each word must match *something* (AND
//     across words, OR across fields), so "بوش فلتر" finds the Bosch filter
//     even though no single column contains that exact string, and word order
//     doesn't matter. Matching the whole raw string against one column meant
//     any two-word search silently returned nothing.
//  2. The field list is passed per call, but it must cover what the table
//     actually *shows* — if a column is on screen, it should be searchable.
//     Products displayed the manufacturer but didn't search it, so searching a
//     brand returned only the rows that happened to repeat it in the label.

export type SearchWhere<W> = { AND: { OR: W[] }[] };

/** Split a raw query into search words. Collapses any run of whitespace. */
export function tokenize(q: string): string[] {
  return q.trim().split(/\s+/).filter(Boolean);
}

/**
 * Build the `where` fragment for a free-text query. `orFor` is called once per
 * word and returns the field clauses that word may match, e.g.
 *
 *   searchWhere(params.q, (t) => [
 *     { label: contains(t) },
 *     { manufacturer: { name: contains(t) } },
 *   ])
 *
 * Returns `null` for an empty query so callers can skip assigning.
 */
export function searchWhere<W>(
  q: string | undefined,
  orFor: (term: string) => W[],
): SearchWhere<W> | null {
  const terms = tokenize(q ?? "");
  if (terms.length === 0) return null;
  return { AND: terms.map((term) => ({ OR: orFor(term) })) };
}

/** `{ contains, mode: "insensitive" }` — the clause every field uses. */
export function contains(term: string) {
  return { contains: term, mode: "insensitive" as const };
}

/** In-memory equivalent, for the few lists that filter an assembled array. */
export function matchesSearch(q: string | undefined, ...fields: (string | null | undefined)[]) {
  const terms = tokenize(q ?? "");
  if (terms.length === 0) return true;
  const hay = fields.filter(Boolean).join(" ").toLowerCase();
  return terms.every((term) => hay.includes(term.toLowerCase()));
}

// --- Phone numbers ----------------------------------------------------------
//
// Numbers are free text everywhere in this app, so the same mobile is stored as
// "0912345678", "091-234 5678" and "+218 91 234 5678" depending on who typed
// it. `contains` matches the stored CHARACTERS, and the characters are exactly
// what differs — which is why "search by phone" can be wired up correctly and
// still find nothing.
//
// The rule lives here rather than in one module because two lists already need
// it (third parties, and counter sales by the name on the receipt) and a second
// copy would drift. The SQL that applies it stays with each table, since the
// columns differ.

/** A search word that is a number rather than a name or a code. */
const PHONE_TERM = /^[+()\s./-]*\d[\d+()\s./-]*$/;

/** Below this, "search by number" is just "show me most of the address book". */
export const MIN_PHONE_DIGITS = 4;

/**
 * A number reduced to what identifies it: digits only, with the leading zeros
 * of a trunk or international prefix dropped.
 *
 * That last step is what makes "0912345678" and "+218 91 234 5678" the same
 * number — both collapse to a national part ending the same way, which is why
 * callers compare them end-first. The front of a number says which country and
 * network you dialled through; the back says who you reached.
 */
export const phoneDigits = (s: string) =>
  foldDigits(s).replace(/\D/g, "").replace(/^0+/, "");

// The same fold, for the half of the comparison that happens in SQL. The
// STORED number has to be folded too: a phone typed on an Arabic keyboard
// normalises to '' under a bare '[^0-9]' strip and is then excluded by the
// `d <> ''` guard, so it can never be found by number no matter what is typed
// into the search box.
//
// Two strings rather than a SQL fragment so callers can pass them as ordinary
// bind parameters — `translate(col, ${FROM}, ${TO})` — with no raw
// interpolation anywhere near a query.
export const ARABIC_DIGITS_FROM = "٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹";
export const ARABIC_DIGITS_TO = "01234567890123456789";

/**
 * The words in a query that are worth resolving as phone numbers, with their
 * normalised digits. Empty when the query has none.
 *
 * A party code like "C0003" reduces to four digits too, so a word must be ALL
 * digits and separators to qualify — otherwise searching for one account would
 * answer with everyone whose mobile happens to contain those digits.
 */
export function phoneSearchTerms(q: string | undefined): { term: string; digits: string }[] {
  return tokenize(q ?? "")
    // Folded BEFORE the shape test, not after. `PHONE_TERM` uses `\d`, which is
    // ASCII-only, so `٠٩١٢٣٤٥٦٧٨` would not look like a number at all and would
    // be searched for as a NAME — a failure one layer earlier than the digit
    // strip, and invisible behind it.
    .map((term) => ({ term, folded: foldDigits(term) }))
    .filter((t) => PHONE_TERM.test(t.folded))
    // `term` stays the word AS TYPED: callers key their result maps by it and
    // match those keys back against the original query.
    .map(({ term, folded }) => ({ term, digits: phoneDigits(folded) }))
    .filter((t) => t.digits.length >= MIN_PHONE_DIGITS);
}
