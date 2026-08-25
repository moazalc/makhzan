import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import { getSettleableAmount } from "@/modules/banking/manual";

// ---------------------------------------------------------------------------
// Manual ledger entries (spec §4). Every row here is one a human typed, so the
// invariants under test are about what the system REFUSES to let them assert.
// ---------------------------------------------------------------------------

describe("manual transactions", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  describe("invoice-backed debt guard", () => {
    it("treats debt with no open invoice behind it as fully settleable", async () => {
      const party = await makeThirdParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(5000),
        },
      });

      const result = await getSettleableAmount({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
      });

      expect(result.outstanding.equals(dec(5000))).toBe(true);
      expect(result.invoiceBacked.equals(dec(0))).toBe(true);
      expect(result.settleable.equals(dec(5000))).toBe(true);
      expect(result.invoices).toEqual([]);
    });

    it("subtracts the unpaid remainder of open invoices and names them", async () => {
      const party = await makeThirdParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(5000),
        },
      });
      await prisma.invoice.create({
        data: {
          ref: "SI0001",
          number: "INV-2026-0001",
          direction: "SALE",
          type: "INVOICE",
          status: "PARTIALLY_PAID",
          customerId: party.id,
          currency: "LYD",
          total: dec(3000),
          paidAmount: dec(800),
        },
      });

      const result = await getSettleableAmount({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
      });

      expect(result.invoiceBacked.equals(dec(2200))).toBe(true);
      expect(result.settleable.equals(dec(2800))).toBe(true);
      expect(result.invoices).toHaveLength(1);
      expect(result.invoices[0].label).toBe("INV-2026-0001");
      expect(result.invoices[0].remaining.equals(dec(2200))).toBe(true);
    });

    it("ignores a PAID invoice and a DRAFT one", async () => {
      const party = await makeThirdParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(1000),
        },
      });
      await prisma.invoice.createMany({
        data: [
          {
            ref: "SI0002",
            direction: "SALE",
            type: "INVOICE",
            status: "PAID",
            customerId: party.id,
            currency: "LYD",
            total: dec(500),
            paidAmount: dec(500),
          },
          {
            ref: "SI0003",
            direction: "SALE",
            type: "INVOICE",
            status: "DRAFT",
            customerId: party.id,
            currency: "LYD",
            total: dec(400),
            paidAmount: dec(0),
          },
        ],
      });

      const result = await getSettleableAmount({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
      });

      expect(result.invoiceBacked.equals(dec(0))).toBe(true);
      expect(result.settleable.equals(dec(1000))).toBe(true);
    });

    it("never reports a negative settleable amount", async () => {
      const party = await makeThirdParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(100),
        },
      });
      await prisma.invoice.create({
        data: {
          ref: "SI0004",
          direction: "SALE",
          type: "INVOICE",
          status: "VALIDATED",
          customerId: party.id,
          currency: "LYD",
          total: dec(900),
          paidAmount: dec(0),
        },
      });

      const result = await getSettleableAmount({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
      });

      expect(result.settleable.equals(dec(0))).toBe(true);
    });
  });
});
