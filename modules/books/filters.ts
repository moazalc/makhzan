import type { FilterDef, FilterOption } from "@/components/data-table/filter-types";
import { CURRENCIES } from "@/lib/currencies";
import type { JournalKind } from "@/lib/generated/prisma/client";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { JournalFacets } from "./queries";
import { sourceLabel } from "./source-labels";

export { SOURCE_LABELS, sourceLabel } from "./source-labels";

// Filter chips for the books lists (books 3a, plan Decisions 6 and 10). The
// account, party and source options come from what the journal actually holds.

const KINDS: JournalKind[] = ["AUTO", "MANUAL", "REVERSAL", "REVALUATION", "OPENING"];

const kindOptions: FilterOption[] = KINDS.map((k) => ({ value: k, label: { en: en.books.kind[k], ar: ar.books.kind[k] } }));

const currencyOptions: FilterOption[] = CURRENCIES.map((c) => ({ value: c.code, label: { en: c.code, ar: c.symbolAr } }));

const partyFilter = (facets: Pick<JournalFacets, "parties">): FilterDef => ({
  id: "party",
  type: "select",
  label: { en: "Party", ar: "الجهة" },
  options: facets.parties.map((p) => ({ value: p.id, label: { en: p.name, ar: p.name } })),
});

export function journalFilters(facets: JournalFacets): FilterDef[] {
  return [
    { id: "date", type: "date-range", label: { en: "Date", ar: "التاريخ" } },
    { id: "kind", type: "multi-select", label: { en: "Kind", ar: "النوع" }, options: kindOptions },
    {
      id: "source",
      type: "multi-select",
      label: { en: "Document", ar: "المستند" },
      options: facets.sources.map((s) => ({ value: s, label: sourceLabel(s) })),
    },
    {
      id: "account",
      type: "select",
      label: { en: "Account", ar: "الحساب" },
      options: facets.accounts.map((a) => ({
        value: a.id,
        label: { en: `${a.code} ${a.nameEn ?? a.name}`, ar: `${a.code} ${a.name}` },
      })),
    },
    partyFilter(facets),
  ];
}

export function ledgerFilters(facets: Pick<JournalFacets, "parties">): FilterDef[] {
  return [partyFilter(facets), { id: "currency", type: "select", label: { en: "Currency", ar: "العملة" }, options: currencyOptions }];
}
