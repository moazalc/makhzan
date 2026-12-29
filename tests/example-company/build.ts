import { vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { invertRate } from "@/lib/measure";
import { Prisma } from "@/lib/generated/prisma/client";
import {
  confirmOrder, createInvoiceFromOrder, createInvoiceFromPO, createLandedCost, createOrder, createPurchaseOrder,
  createReturn, deliverInvoice, getInvoiceCreditables, giveDiscount, payLandedCost, payVendor, receivePurchaseOrder,
  refundAtCounter, registerPayment, sellAtCounter, validateInvoice, validateVendorInvoice,
} from "@/modules/invoices/service";
import {
  archiveAccount, createAccount, createAdvance, createEmployee, createExpense, createExpenseCategory, createLoan,
  createPayslip, createTransfer, payExpense, paySalary, repayLoan, reverseTransfer,
} from "@/modules/banking/service";
import { postManualTransaction, postPartyOpeningBalance } from "@/modules/banking/manual";
import { createPartySettlement } from "@/modules/banking/settlements";
import { adjustStock, createTransfer as moveStock } from "@/modules/warehouses/service";
import { resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { makeProduct, makeThirdParty, makeWarehouse } from "../helpers/fixtures";
import { setJournalMode } from "../helpers/ledger";

// ---------------------------------------------------------------------------
// The example company of docs/audit/example-company.md, step by step, through
// the same services the screens call. The numbers in brackets are the sheet's.
// The clock is moved to each step's moment in Tripoli and no date is typed, the
// way a clerk works. The right answers live in ./sheet.ts, never here.
// ---------------------------------------------------------------------------

/** Stands the clock at a moment in Tripoli (UTC+2, no summer time). */
export function at(day: string, time = "10:00") {
  if (!vi.isFakeTimers()) vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`2026-${day}T${time}:00+02:00`));
}

type Line = [productId: string, label: string, quantity: string, unitPrice: string];
const lines = (rows: Line[]) =>
  rows.map(([productId, description, quantity, unitPrice]) => ({ productId, description, quantity, unitPrice, discountPct: "0", taxRate: "0" }));

export type Company = Awaited<ReturnType<typeof buildExampleCompany>>;

export async function buildExampleCompany({ books = true } = {}) {
  at("11-01", "08:00");
  await resetDb();
  await prisma.currencyRate.deleteMany();
  await prisma.appSettings.upsert({
    where: { id: "app" },
    create: { id: "app", mainCurrency: "USD", otherCurrencies: ["LYD"], timezone: "Africa/Tripoli", setupCompletedAt: new Date() },
    update: { mainCurrency: "USD", otherCurrencies: ["LYD"], timezone: "Africa/Tripoli", setupCompletedAt: new Date() },
  });
  await setJournalMode(books ? "SHADOW" : "OFF");
  const viewer = await asSuperAdmin({ name: "Clerk" });
  const rate = (perOne: string) =>
    prisma.currencyRate.create({ data: { currency: "LYD", effectiveFrom: new Date(), rateToMain: invertRate(new Prisma.Decimal(perOne)) } });
  await rate("7");

  const filter = await makeProduct({ ref: "FILTER", label: "Filter", labelEn: "Filter", currency: "USD", sellPrice: "15", retailPrice: "15" });
  const pad = await makeProduct({ ref: "PAD", label: "Brake pad", labelEn: "Brake pad", currency: "USD", sellPrice: "30", retailPrice: "30" });
  const shelf = await makeWarehouse({ ref: "MAIN", name: "Main", nameEn: "Main" });
  const shop = await makeWarehouse({ ref: "SHOP", name: "Shop", nameEn: "Shop" });
  const party = (name: string, over = {}) => makeThirdParty({ name, code: name.toUpperCase(), ...over });
  const [salem, omar] = [await party("Salem", { isVendor: false }), await party("Omar", { isVendor: false })];
  const [alpha, lender] = [await party("Alpha"), await party("Lender")];

  // 1
  const account = (name: string, currency: "USD" | "LYD", type: "CASH" | "CURRENT", openingBalance?: string) =>
    createAccount({ name, nameEn: name, currency, type, isDefault: false, openingBalance });
  const safe = await account("Dollar safe", "USD", "CASH", "10000");
  const drawer = await account("Dinar drawer", "LYD", "CASH", "7000");
  const bank = await account("Dinar bank", "LYD", "CURRENT");
  const till = await account("Old till", "USD", "CASH");
  await postPartyOpeningBalance({ counterpartyId: salem.id, currency: "LYD", direction: "RECEIVABLE", amount: "1400" });

  const F = (q: string, price = "15"): Line => [filter.id, "Filter", q, price];
  const P = (q: string, price = "30"): Line => [pad.id, "Brake pad", q, price];
  const buy = async (rows: Line[], vendorRef: string) => {
    const order = await createPurchaseOrder({ customerId: alpha.id, currency: "USD", discountPct: "0", lines: lines(rows) });
    await confirmOrder(order.id);
    const bill = await createInvoiceFromPO(order.id);
    await validateVendorInvoice(bill.id, vendorRef);
    const receive = () =>
      receivePurchaseOrder({ orderId: order.id, lines: rows.map(([productId, , quantity]) => ({ productId, warehouseId: shelf.id, quantity })) });
    return { order, bill, receive };
  };
  const shipping = await createExpenseCategory({ name: "شحن", nameEn: "Shipping" });
  const landed = async (invoiceId: string, label: string, amount: string) => {
    const cost = await createLandedCost({ invoiceId, lines: [{ label, categoryId: shipping.id, amount, currency: "USD" }] });
    const line = await prisma.landedCostLine.findFirstOrThrow({ where: { landedCostId: cost.id } });
    await payLandedCost({ landedCostId: cost.id, settlements: [{ landedCostLineId: line.id, amount, method: "CASH", accountId: safe.id }] });
    return cost;
  };
  const counter = (rows: Line[], accountId: string, over: { rate?: string; collected?: string } = {}) =>
    sellAtCounter({ warehouseId: shelf.id, accountId, discountPct: "0", lines: lines(rows), ...over });
  const credit = async (customerId: string, rows: Line[]) => {
    const order = await createOrder({ customerId, currency: "USD", discountPct: "0", lines: lines(rows) });
    await confirmOrder(order.id);
    const draft = await createInvoiceFromOrder(order.id);
    await validateInvoice(draft.id);
    const delivery = await deliverInvoice({
      invoiceId: draft.id,
      lines: rows.map(([productId, , quantity]) => ({ productId, warehouseId: shelf.id, quantity })),
    });
    return { order, id: draft.id, delivery };
  };

  at("11-02"); // 2, 3
  const buy1 = await buy([F("100", "10"), P("50", "20")], "A-1");
  const freight = await landed(buy1.bill.id, "Freight", "200");
  at("11-03"); // 4
  await buy1.receive();
  at("11-04"); // 5
  await payVendor({ customerId: alpha.id, accountId: safe.id, allocations: [{ invoiceId: buy1.bill.id, amount: "1500" }] });
  at("11-05"); // 6
  const dollarSale = await counter([F("10")], safe.id);
  at("11-06"); // 7
  const dinarSale = await counter([P("4")], drawer.id, { rate: "7" });
  at("11-08"); // 8
  const bankSale = await counter([P("10")], bank.id, { rate: "7.5" });
  at("11-10"); // 9
  const roundedSale = await counter([F("5")], drawer.id, { rate: "7", collected: "520" });
  at("11-12"); // 10
  const omarSale = await credit(omar.id, [F("20"), P("10")]);
  at("11-15"); // 11
  await registerPayment({ customerId: omar.id, accountId: drawer.id, rate: "7", allocations: [{ invoiceId: omarSale.id, amount: "200" }] });
  at("11-20"); // 12
  await giveDiscount({ invoiceId: omarSale.id, amount: "30" });
  at("11-25"); // 13
  const rentCategory = await createExpenseCategory({ name: "إيجار", nameEn: "Rent" });
  const rent = await createExpense({ categoryId: rentCategory.id, accountId: drawer.id, amount: "2100" });
  at("11-28"); // 14
  const lossExchange = await createTransfer({ fromAccountId: drawer.id, toAccountId: safe.id, fromAmount: "3500", toAmount: "480" });
  at("11-30", "23:30"); // 15
  await counter([F("2")], safe.id);

  const november = await snapshot();

  at("12-01", "08:00");
  await rate("7.3");
  at("12-01"); // 16
  const buy2 = await buy([F("37", "13")], "A-2");
  at("12-02"); // 17, 18
  await buy2.receive();
  const loan = await createLoan({ counterpartyId: lender.id, direction: "PAYABLE", currency: "USD", principal: "1000", accountId: safe.id });
  at("12-03"); // 19
  await payVendor({
    customerId: alpha.id, accountId: safe.id,
    allocations: [{ invoiceId: buy1.bill.id, amount: "500" }, { invoiceId: buy2.bill.id, amount: "200" }],
  });
  at("12-04"); // 20
  const customs = await landed(buy2.bill.id, "Customs", "37");
  at("12-05"); // 21
  await payExpense(rent.id, { amount: "2100", accountId: drawer.id });
  at("12-08"); // 22
  await registerPayment({ customerId: omar.id, accountId: drawer.id, rate: "7.3", allocations: [{ invoiceId: omarSale.id, amount: "200" }] });
  at("12-09"); // 23
  await counter([F("1")], till.id);
  at("12-10"); // 24
  await createTransfer({ fromAccountId: till.id, toAccountId: safe.id, fromAmount: "15" });
  await archiveAccount(till.id);
  at("12-11"); // 25
  const padLine = (await getInvoiceCreditables(omarSale.id)).find((l) => l.productId === pad.id)!;
  const omarReturn = await createReturn({
    invoiceId: omarSale.id, returnToStock: true, lines: [{ invoiceLineId: padLine.lineId, quantity: "2", warehouseId: shelf.id }],
  });
  at("12-12"); // 26
  const [soldPads] = await getInvoiceCreditables(dinarSale.id);
  await refundAtCounter({
    invoiceId: dinarSale.id, accountId: drawer.id, returnToStock: true,
    lines: [{ invoiceLineId: soldPads!.lineId, quantity: "4", warehouseId: shelf.id }],
  });
  at("12-15"); // 27
  const alphaSale = await credit(alpha.id, [P("5")]);
  at("12-18"); // 28
  await adjustStock({ productId: filter.id, warehouseId: shelf.id, direction: "DECREASE", quantity: "1", reasonCode: "DAMAGE", reason: "Broken" });
  at("12-19"); // 29
  const stockMove = await moveStock({ fromWarehouseId: shelf.id, toWarehouseId: shop.id, lines: [{ productId: pad.id, quantity: "10" }] });
  at("12-20", "08:00");
  await rate("6.9");
  at("12-21"); // 30, 31
  const gainExchange = await createTransfer({ fromAccountId: drawer.id, toAccountId: safe.id, fromAmount: "1380", toAmount: "200" });
  const khaled = await createEmployee({ name: "Khaled", nameEn: "Khaled", baseSalary: "3450", currency: "LYD", status: "ACTIVE" });
  await createAdvance({ employeeId: khaled.id, accountId: drawer.id, amount: "690" });
  at("12-22");
  // 32. $113 is owed; the other $87 stays as his credit.
  await registerPayment({
    customerId: omar.id, accountId: bank.id, rate: "7.4", keepRest: true, allocations: [{ invoiceId: omarSale.id, amount: "200" }],
  });
  at("12-23"); // 33, 34
  await createTransfer({ fromAccountId: safe.id, toAccountId: drawer.id, fromAmount: "100", toAmount: "690" });
  const mistake = await createTransfer({ fromAccountId: safe.id, toAccountId: drawer.id, fromAmount: "50", toAmount: "345" });
  await reverseTransfer(mistake.id);
  at("12-24"); // 35
  await createTransfer({ fromAccountId: bank.id, toAccountId: drawer.id, fromAmount: "750" });
  at("12-26"); // 36
  const settlement = await createPartySettlement({
    fromPartyId: alpha.id, fromCurrency: "USD", fromDirection: "RECEIVABLE", fromAmount: "150",
    toPartyId: alpha.id, toCurrency: "USD", toDirection: "PAYABLE",
  });
  at("12-27"); // 37
  await repayLoan(loan.id, { amount: "400", accountId: safe.id });
  at("12-28"); // 38
  await postManualTransaction({ kind: "RECEIVE", accountId: drawer.id, counterpartyId: salem.id, amount: "700" });
  at("12-31"); // 39
  const payslip = await createPayslip({ employeeId: khaled.id, period: "2026-12" });
  await paySalary(payslip.id, { amount: "2760", advanceDeduction: "690", accountId: drawer.id });
  at("12-31", "18:00");

  return {
    viewer, november,
    accounts: { safe, drawer, bank, till }, parties: { salem, omar, alpha, lender }, products: { filter, pad },
    warehouses: { shelf, shop }, sales: { dollarSale, dinarSale, bankSale, roundedSale, omarSale, alphaSale },
    omarReturn, buy1, buy2, costs: { freight, customs }, rent, loan, khaled, payslip, settlement, stockMove,
    exchanges: { lossExchange, gainExchange, mistake },
  };
}

/** Each account's balance and cost, and each product's stock, as the database holds them now. */
export async function snapshot() {
  const accounts = await prisma.bankAccount.findMany({ orderBy: { createdAt: "asc" } });
  const products = await prisma.product.findMany({ include: { stockLevels: true }, orderBy: { ref: "asc" } });
  return {
    accounts: Object.fromEntries(accounts.map((a) => [a.name, { balance: a.balance.toFixed(2), cost: a.bookWorthMain?.toFixed(2) ?? null }])),
    stock: Object.fromEntries(
      products.map((p) => [
        p.ref,
        { quantity: p.stockLevels.reduce((s, l) => s.plus(l.quantity), new Prisma.Decimal(0)).toFixed(0), cost: p.costPriceMain?.toFixed(2) ?? null },
      ]),
    ),
  };
}
