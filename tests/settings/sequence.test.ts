import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeProduct } from "../helpers/fixtures";
import { nextRef, peekRef } from "@/lib/sequence";
import { listSequences, updateSequence } from "@/modules/settings/service";
import { fiscalYear, periodKeyFor, renderRef } from "@/lib/sequences";

// ---------------------------------------------------------------------------
// Document numbering (spec §4.3). The properties that matter are: a number is
// never reissued, and concurrency can't hand two callers the same one. The old
// max(ref)+1 helpers this replaces could do both.
// ---------------------------------------------------------------------------

const take = (key: Parameters<typeof nextRef>[1]) =>
  prisma.$transaction((tx) => nextRef(tx, key));

describe("document sequences", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  describe("allocation", () => {
    it("issues consecutive, zero-padded refs and creates the counter on first use", async () => {
      expect(await take("product")).toBe("P0001");
      expect(await take("product")).toBe("P0002");
      expect(await take("product")).toBe("P0003");

      const row = await prisma.documentSequence.findUniqueOrThrow({
        where: { key: "product" },
      });
      expect(row.nextValue).toBe(4);
      expect(row.prefix).toBe("P");
    });

    it("keeps series that share a table independent", async () => {
      // order.sale and order.purchase are both `Order` rows. Interleaving them
      // would make the ref meaningless as a count of either document.
      expect(await take("order.sale")).toBe("SO0001");
      expect(await take("order.purchase")).toBe("PO0001");
      expect(await take("order.sale")).toBe("SO0002");
      expect(await take("order.purchase")).toBe("PO0002");
    });

    it("renders a year-scoped format for the legal invoice number", async () => {
      const year = new Date().getFullYear();
      expect(await take("invoice.number")).toBe(`INV-${year}-0001`);
      expect(await take("invoice.number")).toBe(`INV-${year}-0002`);

      const row = await prisma.documentSequence.findUniqueOrThrow({
        where: { key: "invoice.number" },
      });
      expect(row.periodKey).toBe(String(year));
    });

    it("restarts a YEARLY series when its stored period has ended", async () => {
      await take("invoice.number");
      // Pretend the counter was last used last year and had reached 42.
      await prisma.documentSequence.update({
        where: { key: "invoice.number" },
        data: { nextValue: 42, periodKey: String(new Date().getFullYear() - 1) },
      });

      const year = new Date().getFullYear();
      expect(await take("invoice.number")).toBe(`INV-${year}-0001`);
      expect(await take("invoice.number")).toBe(`INV-${year}-0002`);
    });

    it("honours an admin-edited prefix, padding and format", async () => {
      await take("product"); // create the row
      await prisma.documentSequence.update({
        where: { key: "product" },
        data: { prefix: "ART", padding: 6, format: "{PREFIX}/{SEQ}" },
      });

      expect(await take("product")).toBe("ART/000002");
    });
  });

  // The whole point of the rewrite: two concurrent callers must not compute the
  // same number. Under max(ref)+1 they did, and the @unique turned it into a
  // failed save.
  describe("concurrency", () => {
    it("serializes concurrent callers onto distinct numbers", async () => {
      const refs = await Promise.all(
        Array.from({ length: 8 }, () => take("product")),
      );
      expect(new Set(refs).size).toBe(8);
      expect([...refs].sort()).toEqual([
        "P0001", "P0002", "P0003", "P0004",
        "P0005", "P0006", "P0007", "P0008",
      ]);
    });
  });

  describe("backfill", () => {
    it("starts from the highest EXISTING ref, so no number is reissued", async () => {
      await makeProduct({ ref: "P0007" });

      expect(await take("product")).toBe("P0008");
    });

    it("ignores hand-typed refs that aren't in the series", async () => {
      // The exact shape that broke the old helper on real data: a manual ref
      // that sorts above the numbered ones and strips to no digits at all.
      await makeProduct({ ref: "P0003" });
      await makeProduct({ ref: "P-DEMO" });

      expect(await take("product")).toBe("P0004");
    });
  });

  describe("peekRef", () => {
    it("renders the next number without consuming it", async () => {
      await makeProduct({ ref: "P0005" });

      expect(await peekRef("product")).toBe("P0006");
      expect(await peekRef("product")).toBe("P0006"); // still not consumed
      expect(await prisma.documentSequence.findUnique({ where: { key: "product" } })).toBeNull();

      expect(await take("product")).toBe("P0006");
    });

    it("agrees with the number nextRef then issues", async () => {
      await take("product");
      const peeked = await peekRef("product");
      expect(await take("product")).toBe(peeked);
    });
  });

  describe("pure helpers", () => {
    it("derives the fiscal year from the configured start month", () => {
      const march = new Date("2026-03-15T00:00:00Z");
      expect(fiscalYear(march, 1)).toBe(2026); // calendar year
      expect(fiscalYear(march, 7)).toBe(2025); // July→June year: still 2025/26
    });

    it("builds a period key only for a resetting series", () => {
      const date = new Date("2026-07-15T00:00:00Z");
      expect(periodKeyFor("NEVER", date, 1)).toBeNull();
      expect(periodKeyFor("YEARLY", date, 1)).toBe("2026");
      expect(periodKeyFor("MONTHLY", date, 1)).toBe("2026-07");
    });

    it("expands every token", () => {
      const date = new Date("2026-07-15T00:00:00Z");
      const row = {
        prefix: "INV",
        padding: 5,
        format: "{PREFIX}-{YY}{MM}-{SEQ}",
        resetPeriod: "MONTHLY" as const,
        nextValue: 9,
        periodKey: "2026-07",
      };
      expect(renderRef(row, 9, date, 2026)).toBe("INV-2607-00009");
    });
  });

  describe("internal series", () => {
    it("journal-entry is hidden from the settings list and refuses edits, but still allocates", async () => {
      const keys = (await listSequences()).map((r) => r.key);
      expect(keys).not.toContain("journal-entry");
      expect(keys).toContain("product");

      await expect(
        updateSequence("journal-entry", { prefix: "JE", padding: 6, format: "{PREFIX}-{SEQ}", resetPeriod: "YEARLY" }),
      ).rejects.toThrow(/internal/);

      expect(await take("journal-entry")).toMatch(/^JE-\d{4}-000001$/);
    });
  });
});
