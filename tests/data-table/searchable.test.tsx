import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n/locale", () => ({ getLocale: async () => "en" }));
vi.mock("@/lib/calendar/calendar", () => ({ getCalendar: async () => "gregorian" }));

import { DataTable } from "@/components/data-table/data-table";
import { DataTableSearch } from "@/components/data-table/data-table-search";

// Books 3a final review: the account ledger has no search (a running balance
// over a searched subset is fiction), so the table must be able to leave the
// search box out instead of showing one that does nothing.

function contains(node: ReactNode, type: unknown): boolean {
  if (Array.isArray(node)) return node.some((n) => contains(n, type));
  if (!isValidElement(node)) return false;
  const el = node as ReactElement<{ children?: ReactNode }>;
  return el.type === type || contains(el.props.children, type);
}

const base = {
  columns: [{ id: "a", header: { en: "A", ar: "أ" }, cell: () => null }],
  rows: [],
  total: 0,
  page: 1,
  pageSize: 25,
  sort: null,
  searchValue: "",
  getRowId: () => "x",
};

describe("DataTable search box", () => {
  it("is shown by default", async () => {
    expect(contains(await DataTable(base), DataTableSearch)).toBe(true);
  });

  it("is left out when the list is not searchable", async () => {
    expect(contains(await DataTable({ ...base, searchable: false }), DataTableSearch)).toBe(false);
  });
});
