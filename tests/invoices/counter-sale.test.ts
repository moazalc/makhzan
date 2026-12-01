import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec, makeProduct, makeThirdParty } from "../helpers/fixtures";
import { setupSale } from "../helpers/invoice-flow";
import {
  InvoiceError,
  confirmOrder,
  createCreditNote,
  createInvoiceFromOrder,
  createOrder,
  getOpenInvoiceSummary,
  listCustomerOptions,
  listInvoices,
  refundAtCounter,
  sellAtCounter,
  validateCreditNote,
  validateInvoice,
} from "@/modules/invoices/service";
import { ensureWalkInParty } from "@/modules/third-parties/service";
import { applyMovement } from "@/modules/warehouses/service";

// ---------------------------------------------------------------------------
// The counter sale (بيع نقدي) — selling to somebody who will never be an
// account.
//
// One invariant carries the whole feature: THE WALK-IN PARTY MAY NEVER END A
// TRANSACTION HOLDING A BALANCE. Everything else follows from it. A paid
// invoice leaves `status: PAID`, and aging, the chase list and the outstanding
// totals all read only VALIDATED/PARTIALLY_PAID — so an always-paid walk-in
// drops out of every receivables report by construction, rather than by a
// growing pile of `where` clauses that the next report forgets to copy.
//
// The tests below are therefore mostly about the ways that invariant could be
// got around, not about the happy path.
// ---------------------------------------------------------------------------

/** Put stock on a shelf so a sale has something to deliver. */
async function stock(productId: string, warehouseId: string, quantity: number) {
  await applyMovement(prisma, {
    productId,
    warehouseId,
    type: "ADJUSTMENT",
    qtyDelta: dec(quantity),
    unitCost: dec(10),
    sourceType: "ADJUSTMENT",
    sourceId: null,
    userId: null,
  });
}

describe("counter sale", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  describe("the ordinary invoice flow is closed to the walk-in party", () => {
    it("refuses to validate an invoice raised against it", async () => {
      const walkIn = await ensureWalkInParty();
      const product = await makeProduct();
      const order = await createOrder({
        customerId: walkIn.id,
        currency: "LYD",
        discountPct: "0",
        lines: [
          {
            productId: product.id,
            description: "part",
            quantity: "1",
            unitPrice: "100",
            discountPct: "0",
            taxRate: "0",
          },
        ],
      });
      await confirmOrder(order.id);
      const draft = await createInvoiceFromOrder(order.id);

      // Validating posts a receivable. For this party that is precisely the
      // thing that must never happen — a debt against a name nobody can chase.
      await expect(validateInvoice(draft.id)).rejects.toThrow(InvoiceError);
      expect(await prisma.creditEntry.count()).toBe(0);
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe(
        "DRAFT",
      );
    });

    it("still validates an invoice for a real customer", async () => {
      // The guard must be about the party, not about sales in general.
      const setup = await setupSale();
      const order = await createOrder({
        customerId: setup.customerId,
        currency: "LYD",
        discountPct: "0",
        lines: [
          {
            productId: setup.productId,
            description: "part",
            quantity: "1",
            unitPrice: "100",
            discountPct: "0",
            taxRate: "0",
          },
        ],
      });
      await confirmOrder(order.id);
      const draft = await createInvoiceFromOrder(order.id);

      expect((await validateInvoice(draft.id)).status).toBe("VALIDATED");
    });
  });

  describe("selling over the counter", () => {
    it("leaves a PAID invoice, stock gone and the cash in the drawer", async () => {
      const setup = await setupSale();
      await stock(setup.productId, setup.warehouseId, 10);

      const invoice = await sellAtCounter({
        warehouseId: setup.warehouseId,
        accountId: setup.accountId,
        currency: "LYD",
        rateType: "CASH",
        discountPct: "0",
        lines: [
          {
            productId: setup.productId,
            description: "فلتر",
            quantity: "2",
            unitPrice: "150",
            discountPct: "0",
            taxRate: "0",
          },
        ],
      });

      expect(invoice.status).toBe("PAID");
      expect(invoice.number).toBeTruthy();
      expect(invoice.total.equals(dec(300))).toBe(true);
      expect(invoice.paidAmount.equals(dec(300))).toBe(true);

      // The goods left the shelf.
      const level = await prisma.stockLevel.findFirstOrThrow({
        where: { productId: setup.productId, warehouseId: setup.warehouseId },
      });
      expect(level.quantity.equals(dec(8))).toBe(true);

      // The cash arrived.
      const account = await prisma.bankAccount.findUniqueOrThrow({
        where: { id: setup.accountId },
      });
      expect(account.balance.equals(dec(300))).toBe(true);
    });

    it("leaves the walk-in party owing nothing", async () => {
      // The invariant the whole feature rests on. A receivable is posted and
      // settled inside one transaction, so the net position is zero — and an
      // invoice that is PAID is invisible to every receivables report.
      const setup = await setupSale();
      await stock(setup.productId, setup.warehouseId, 5);
      const walkIn = await ensureWalkInParty();

      await sellAtCounter({
        warehouseId: setup.warehouseId,
        accountId: setup.accountId,
        currency: "LYD",
        rateType: "CASH",
        discountPct: "0",
        lines: [
          {
            productId: setup.productId,
            description: "فلتر",
            quantity: "1",
            unitPrice: "80",
            discountPct: "0",
            taxRate: "0",
          },
        ],
      });

      const balance = await prisma.creditBalance.findUnique({
        where: {
          counterpartyId_currency_direction: {
            counterpartyId: walkIn.id,
            currency: "LYD",
            direction: "RECEIVABLE",
          },
        },
      });
      expect(balance?.balance.equals(dec(0)) ?? true).toBe(true);

      const { sale } = await getOpenInvoiceSummary();
      expect(sale).toEqual([]);
    });

    it("records the person on the document without creating an account", async () => {
      const setup = await setupSale();
      await stock(setup.productId, setup.warehouseId, 5);

      const invoice = await sellAtCounter({
        warehouseId: setup.warehouseId,
        accountId: setup.accountId,
        currency: "LYD",
        rateType: "CASH",
        discountPct: "0",
        walkInName: "أحمد",
        walkInPhone: "0912345678",
        lines: [
          {
            productId: setup.productId,
            description: "فلتر",
            quantity: "1",
            unitPrice: "80",
            discountPct: "0",
            taxRate: "0",
          },
        ],
      });

      expect(invoice.walkInName).toBe("أحمد");
      expect(invoice.walkInPhone).toBe("0912345678");
      // Two parties exist: the customer from setupSale, and the walk-in bucket.
      // The person who just bought a filter is not one of them.
      expect(await prisma.thirdParty.count({ where: { name: "أحمد" } })).toBe(0);
    });

    it("writes nothing at all when the stock is not there", async () => {
      // The atomicity claim. A counter sale is five writes across four tables;
      // if the shelf is empty on the last of them, the first four must not
      // survive — an invoice numbered and paid for goods that never left.
      const setup = await setupSale();
      await stock(setup.productId, setup.warehouseId, 1);

      await expect(
        sellAtCounter({
          warehouseId: setup.warehouseId,
          accountId: setup.accountId,
          currency: "LYD",
          rateType: "CASH",
          discountPct: "0",
          lines: [
            {
              productId: setup.productId,
              description: "فلتر",
              quantity: "5",
              unitPrice: "80",
              discountPct: "0",
              taxRate: "0",
            },
          ],
        }),
      ).rejects.toThrow();

      expect(await prisma.invoice.count()).toBe(0);
      expect(await prisma.creditEntry.count()).toBe(0);
      expect(await prisma.accountTransaction.count()).toBe(0);
      expect(await prisma.delivery.count()).toBe(0);
      const level = await prisma.stockLevel.findFirstOrThrow({
        where: { productId: setup.productId },
      });
      expect(level.quantity.equals(dec(1))).toBe(true);
    });

    it("raises no order — there was never one to raise", async () => {
      const setup = await setupSale();
      await stock(setup.productId, setup.warehouseId, 5);

      const invoice = await sellAtCounter({
        warehouseId: setup.warehouseId,
        accountId: setup.accountId,
        currency: "LYD",
        rateType: "CASH",
        discountPct: "0",
        lines: [
          {
            productId: setup.productId,
            description: "فلتر",
            quantity: "1",
            unitPrice: "80",
            discountPct: "0",
            taxRate: "0",
          },
        ],
      });

      expect(invoice.orderId).toBeNull();
      expect(await prisma.order.count()).toBe(0);
    });
  });

  describe("in a currency that is not the books'", () => {
    it("freezes the rate and settles the receivable in full", async () => {
      // An importer's counter does take dollars. The invoice is raised in USD,
      // the drawer holds dinars, and the sale must still leave nothing owing —
      // the invariant does not get an exemption for a second currency.
      const setup = await setupSale();
      await stock(setup.productId, setup.warehouseId, 5);
      const walkIn = await ensureWalkInParty();

      const invoice = await sellAtCounter({
        warehouseId: setup.warehouseId,
        accountId: setup.accountId, // a LYD account
        currency: "USD",
        rateType: "CASH",
        exchangeRate: "5",
        discountPct: "0",
        lines: [
          {
            productId: setup.productId,
            description: "فلتر",
            quantity: "2",
            unitPrice: "20",
            discountPct: "0",
            taxRate: "0",
          },
        ],
      });

      expect(invoice.status).toBe("PAID");
      expect(invoice.currency).toBe("USD");
      expect(invoice.total.equals(dec(40))).toBe(true);
      expect(invoice.paidAmount.equals(dec(40))).toBe(true);
      // The rate the document was struck at, frozen onto it.
      expect(invoice.exchangeRate.equals(dec(5))).toBe(true);
      expect(invoice.totalBase.equals(dec(200))).toBe(true);

      // The drawer took dinars — $40 at 5.
      const account = await prisma.bankAccount.findUniqueOrThrow({
        where: { id: setup.accountId },
      });
      expect(account.balance.equals(dec(200))).toBe(true);

      // And nothing is left standing against the party, in either currency.
      const balances = await prisma.creditBalance.findMany({
        where: { counterpartyId: walkIn.id },
      });
      expect(balances.every((b) => b.balance.equals(dec(0)))).toBe(true);
    });
  });

  describe("finding it again afterwards", () => {
    it("finds the sale by the name or number written on the receipt", async () => {
      // The reason capturing a name is worth anything: six months later he is
      // back with a warranty claim and a crumpled receipt, or no receipt.
      const setup = await setupSale();
      await stock(setup.productId, setup.warehouseId, 5);
      await sellAtCounter({
        warehouseId: setup.warehouseId,
        accountId: setup.accountId,
        currency: "LYD",
        rateType: "CASH",
        discountPct: "0",
        walkInName: "أحمد",
        walkInPhone: "091-234 5678",
        lines: [
          {
            productId: setup.productId,
            description: "فلتر",
            quantity: "1",
            unitPrice: "80",
            discountPct: "0",
            taxRate: "0",
          },
        ],
      });

      const params = { page: 1, pageSize: 20, sort: null };
      expect((await listInvoices({ ...params, q: "أحمد" })).total).toBe(1);
      // Punctuated the way he says it, not the way the counter typed it.
      expect((await listInvoices({ ...params, q: "0912345678" })).total).toBe(1);
      expect((await listInvoices({ ...params, q: "0999999999" })).total).toBe(0);
    });

    it("finds the sale when the number was written in Arabic-Indic numerals", async () => {
      // The counter runs an Arabic keyboard, so ٠-٩ is what the phone box gets
      // when nobody switches layouts. Stripped rather than converted, the
      // stored number normalised to '' and the sale could never be found by
      // number again — the exact case the receipt is kept for.
      const setup = await setupSale();
      await stock(setup.productId, setup.warehouseId, 5);
      await sellAtCounter({
        warehouseId: setup.warehouseId,
        accountId: setup.accountId,
        currency: "LYD",
        rateType: "CASH",
        discountPct: "0",
        walkInName: "سالم",
        walkInPhone: "٠٩١٢٣٤٥٦٧٨",
        lines: [
          {
            productId: setup.productId,
            description: "فلتر",
            quantity: "1",
            unitPrice: "80",
            discountPct: "0",
            taxRate: "0",
          },
        ],
      });

      const params = { page: 1, pageSize: 20, sort: null };
      expect((await listInvoices({ ...params, q: "0912345678" })).total).toBe(1);
      expect((await listInvoices({ ...params, q: "٠٩١٢٣٤٥٦٧٨" })).total).toBe(1);
      expect((await listInvoices({ ...params, q: "0912345679" })).total).toBe(0);
    });

    it("keeps the walk-in party out of the ordinary customer picker", async () => {
      // Picking it on a normal order is a dead end — validation refuses it —
      // so it must not be offerable there in the first place.
      const walkIn = await ensureWalkInParty();
      const real = await makeThirdParty({ isCustomer: true });

      const options = await listCustomerOptions();
      expect(options.map((o) => o.id)).toContain(real.id);
      expect(options.map((o) => o.id)).not.toContain(walkIn.id);
    });
  });

  describe("taking a counter sale back", () => {
    it("refuses a credit note that does not hand the cash back", async () => {
      // The mirror of the sale. A validated credit note leaves the CUSTOMER in
      // credit until it is refunded — and a store credit sitting on the party
      // that every stranger shares is money the next stranger can spend.
      const setup = await setupSale();
      await stock(setup.productId, setup.warehouseId, 5);
      const sale = await sellAtCounter({
        warehouseId: setup.warehouseId,
        accountId: setup.accountId,
        currency: "LYD",
        rateType: "CASH",
        discountPct: "0",
        lines: [
          {
            productId: setup.productId,
            description: "فلتر",
            quantity: "1",
            unitPrice: "80",
            discountPct: "0",
            taxRate: "0",
          },
        ],
      });

      const line = await prisma.invoiceLine.findFirstOrThrow({ where: { invoiceId: sale.id } });
      const note = await createCreditNote({
        invoiceId: sale.id,
        returnToStock: true,
        lines: [{ invoiceLineId: line.id, quantity: "1", warehouseId: setup.warehouseId }],
      });

      // Validating without naming an account leaves the credit sitting on the
      // party every stranger shares — spendable by the next one through
      // the door.
      await expect(
        validateCreditNote(note.id, { returnToStock: true, warehouseId: setup.warehouseId }),
      ).rejects.toThrow(InvoiceError);
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: note.id } })).status).toBe(
        "DRAFT",
      );
    });

    it("takes the part back and hands the cash over, in one go", async () => {
      const setup = await setupSale();
      await stock(setup.productId, setup.warehouseId, 5);
      const sale = await sellAtCounter({
        warehouseId: setup.warehouseId,
        accountId: setup.accountId,
        currency: "LYD",
        rateType: "CASH",
        discountPct: "0",
        lines: [
          {
            productId: setup.productId,
            description: "فلتر",
            quantity: "1",
            unitPrice: "80",
            discountPct: "0",
            taxRate: "0",
          },
        ],
      });

      const line = await prisma.invoiceLine.findFirstOrThrow({ where: { invoiceId: sale.id } });
      const note = await refundAtCounter({
        invoiceId: sale.id,
        accountId: setup.accountId,
        returnToStock: true,
        lines: [{ invoiceLineId: line.id, quantity: "1", warehouseId: setup.warehouseId }],
      });

      expect(note.status).toBe("VALIDATED");
      expect(note.refundedAmount.equals(dec(80))).toBe(true);

      // The part is back on the shelf and the drawer is square again.
      const level = await prisma.stockLevel.findFirstOrThrow({
        where: { productId: setup.productId, warehouseId: setup.warehouseId },
      });
      expect(level.quantity.equals(dec(5))).toBe(true);
      const account = await prisma.bankAccount.findUniqueOrThrow({
        where: { id: setup.accountId },
      });
      expect(account.balance.equals(dec(0))).toBe(true);

      // And the walk-in party is left holding nothing, in either direction.
      const balances = await prisma.creditBalance.findMany({
        where: { counterparty: { isWalkIn: true } },
      });
      expect(balances.every((b) => b.balance.equals(dec(0)))).toBe(true);
    });
  });
});
