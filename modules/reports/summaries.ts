// TYPE-ONLY: both modules are server-only; this one is read by the catalogue.
import type { AgingRow } from "@/modules/invoices/aging-report";
import type { InventoryRow } from "@/modules/warehouses/reports";

// ---------------------------------------------------------------------------
// Totals rows recomputed from a subset — what the footer and the cards show
// once the table's search box narrows a report (see ./resolve.ts). Each
// mirrors its query's own `totalsOf`, in integer hundredths (thousandths for
// quantities) because Decimal cannot come to the client, and spelled the way
// a Decimal prints, so the two never read differently.
// ---------------------------------------------------------------------------

const sum = (rows: string[], scale: number) =>
  String(rows.reduce((acc, value) => acc + Math.round(Number(value) * scale), 0) / scale);

export function summarizeAging(rows: AgingRow[]): AgingRow | null {
  if (rows.length === 0) return null;
  const money = (pick: (row: AgingRow) => string) => sum(rows.map(pick), 100);
  return {
    id: "__total__",
    label: "",
    current: money((r) => r.current),
    d1to30: money((r) => r.d1to30),
    d31to60: money((r) => r.d31to60),
    d61to90: money((r) => r.d61to90),
    d90plus: money((r) => r.d90plus),
    total: money((r) => r.total),
    documents: rows.reduce((acc, row) => acc + row.documents, 0),
  };
}

export function summarizeInventory(rows: InventoryRow[]): InventoryRow | null {
  if (rows.length === 0) return null;
  // One product without a cost makes the total unknown — never a partial sum.
  const anyUnknown = rows.some((row) => row.valueBase === null);
  const anyUnknownMain = rows.some((row) => row.valueMain === null);
  return {
    id: "__total__",
    label: "",
    quantity: sum(rows.map((r) => r.quantity), 1000),
    valueBase: anyUnknown ? null : sum(rows.map((r) => r.valueBase!), 100),
    valueMain: anyUnknownMain ? null : sum(rows.map((r) => r.valueMain!), 100),
    daysSinceSale: null,
    products: rows.reduce((acc, row) => acc + row.products, 0),
  };
}
