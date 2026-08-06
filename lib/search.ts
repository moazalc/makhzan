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
