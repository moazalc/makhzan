import { describe, expect, it } from "vitest";
import { documentVouchers } from "@/modules/invoices/vouchers";

// The voucher card on an invoice: one voucher per cash movement, oldest first.

const alloc = (txn: string | null, ref: string, day: number) => ({
  cashTxnId: txn,
  cashTxn: txn ? { ref, valueDate: new Date(2026, 9, day) } : null,
});

describe("documentVouchers", () => {
  it("lists each cash movement once, in the order the money moved", () => {
    const vouchers = documentVouchers({
      allocations: [alloc("t2", "RV-2", 5), alloc("t1", "RV-1", 3), alloc("t2", "RV-2", 5)],
    });
    expect(vouchers).toEqual([
      { txnId: "t1", ref: "RV-1", href: "/banking/transactions/t1/voucher" },
      { txnId: "t2", ref: "RV-2", href: "/banking/transactions/t2/voucher" },
    ]);
  });

  it("counts a credit note's refunds as vouchers too", () => {
    const vouchers = documentVouchers({
      refunds: [{ id: "r1", ref: "PV-9", valueDate: new Date(2026, 9, 7) }],
    });
    expect(vouchers.map((v) => v.ref)).toEqual(["PV-9"]);
  });

  it("has nothing to show for an unpaid invoice", () => {
    expect(documentVouchers({ allocations: [] })).toEqual([]);
    expect(documentVouchers({ allocations: [alloc(null, "", 1)] })).toEqual([]);
  });
});
