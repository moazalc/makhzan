import { describe, expect, it } from "vitest";
import { EXPORTABLES } from "@/lib/export/registry";
import { exportableColumns } from "@/lib/export/types";
import { PERMISSION_KEYS } from "@/lib/rbac/permissions";
import { allReports } from "@/modules/reports/catalogue";

// ---------------------------------------------------------------------------
// Structural checks on the catalog. These are cheap and they catch the two ways
// this file rots: a resource wired to a permission that no longer exists, and a
// resource whose columns all lost their `exportValue` (which would ship an
// empty-but-successful download — the failure mode nobody notices).
// ---------------------------------------------------------------------------

const entries = Object.entries(EXPORTABLES);

describe("EXPORTABLES", () => {
  it("covers every list page named in the spec", () => {
    // Report exports are GENERATED, one per catalogue entry (lib/export/
    // reports.ts), so they are excluded here and asserted below instead.
    // Listing them by hand would mean editing this test for every new report,
    // which is exactly the per-report work the reflection exists to remove.
    expect(Object.keys(EXPORTABLES).filter((key) => !key.startsWith("report-")).sort()).toEqual(
      [
        "account-transactions",
        "audit",
        // Books 3a: the journal, an account's ledger, the trial balance.
        "books-journal",
        "books-ledger",
        "books-trial-balance",
        "credit-balances",
        "credit-entries",
        "expenses",
        "invoices",
        // An invoice's products tab — scoped to one invoice, sliced in memory.
        "invoice-lines",
        // Phase 3.5 §3.5.8 — landed costs became a list page of their own.
        "landed-costs",
        "loans",
        // A sale or purchase order's lines tab.
        "order-lines",
        // Not a list page: the statement of account is a detail TAB, and the
        // first resource here whose loader slices a computed document rather
        // than calling a paged list service.
        "party-statement",
        // Settlements between third parties (حوالة / مقاصة).
        "party-settlements",
        "payslips",
        "products",
        "purchase-invoice-lines",
        "purchase-invoices",
        // Also not a list page: the reorder report is a printable, and the
        // second resource whose loader slices a computed document.
        "reorder-report",
        "stock-levels",
        "stock-movements",
        "third-parties",
      ].sort(),
    );
  });

  it("covers every report in the catalogue, without being told about them", () => {
    const reported = Object.keys(EXPORTABLES).filter((key) => key.startsWith("report-"));
    expect(reported.sort()).toEqual(allReports().map((r) => `report-${r.key}`).sort());
  });

  it.each(entries)("%s: key matches its map slot", (slot, resource) => {
    expect(resource.key).toBe(slot);
  });

  it.each(entries)("%s: names a permission that exists", (_slot, resource) => {
    expect(PERMISSION_KEYS).toContain(resource.permission);
  });

  it.each(entries)("%s: is titled in both locales", (_slot, resource) => {
    expect(resource.title.en.length).toBeGreaterThan(0);
    expect(resource.title.ar.length).toBeGreaterThan(0);
  });

  it.each(entries)("%s: has at least one exportable column", async (_slot, resource) => {
    const columns = exportableColumns(await resource.columns({}));
    expect(columns.length).toBeGreaterThan(0);
  });

  it.each(entries)("%s: every exported column is headed in both locales", async (
    _slot,
    resource,
  ) => {
    for (const column of exportableColumns(await resource.columns({}))) {
      expect(column.header.en, column.id).toBeTruthy();
      expect(column.header.ar, column.id).toBeTruthy();
    }
  });

  it.each(entries)("%s: column ids are unique within the file", async (_slot, resource) => {
    const ids = exportableColumns(await resource.columns({})).map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("sorts only by fields its list actually allows", () => {
    for (const [slot, resource] of entries) {
      if (!resource.defaultSort) continue;
      // A default outside the allowlist would silently be dropped by
      // parseListParams, so the export would order differently from the page.
      expect(resource.sortable, slot).toContain(resource.defaultSort.field);
    }
  });
});
