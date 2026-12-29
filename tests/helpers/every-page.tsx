import fs from "node:fs";
import path from "node:path";
import type { ReactElement } from "react";
import { renderToReadableStream } from "react-dom/server.edge";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { DirectionProvider } from "@/components/ui/direction";
import { Toaster } from "@/components/ui/toast";
import type { CurrencyCode } from "@/lib/currencies";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getMainCurrency } from "@/lib/fx";
import { prisma } from "@/lib/prisma";
import { createAdvance, createLoan, createTransfer } from "@/modules/banking/service";
import { confirmOrder, createInvoiceFromPO, createOrder, createPurchaseOrder } from "@/modules/invoices/service";
import { createTransfer as moveStock } from "@/modules/warehouses/service";
import { allRunnableReports } from "@/modules/reports/registry";
import { asSuperAdmin } from "./auth";
import { resetDb } from "./db";
import { makeWarehouse } from "./fixtures";
import { makeDraftInvoice } from "./invoice-flow";
import { usdFlow } from "./reconcile-flow";
import { setViewer } from "./viewer-state";

// ---------------------------------------------------------------------------
// Opens every page of the app on a company with one of everything. Pages are
// found on disk, so a page added later is checked without anybody remembering
// to list it. A test using this mocks next/headers and next/navigation itself.
// ---------------------------------------------------------------------------

export type Route = { name: string; file: string };

const APP = path.resolve(import.meta.dirname, "../../app");
export const routes: Route[] = ["(app)", "(print)"].flatMap((group) =>
  (fs.readdirSync(path.join(APP, group), { recursive: true }) as string[])
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => f.endsWith("page.tsx"))
    .map((f) => ({ name: `/${f.replace(/\/?page\.tsx$/, "")}`, file: path.join(APP, group, f) })),
);

const ids: Record<string, string[]> = {};

/** The tabs and views of a page that show money of their own. */
export const VIEWS: Record<string, Record<string, string>[]> = {
  "/banking/[id]": [{ tab: "credit" }],
  "/invoices/[id]": [{ tab: "payments" }],
  "/invoices/purchases/[id]": [{ tab: "payments" }],
  "/products/[id]": [{ tab: "trading" }, { tab: "stock" }, { tab: "movements" }],
  "/products/warehouses/[id]": [{ tab: "movements" }],
  "/third-parties/[id]": [{ tab: "invoices" }, { tab: "invoices", dir: "purchase" }, { tab: "statement" }],
  "/banking/credit": [{ view: "entries" }],
};

/** Every row's id: an old dinar document and a dollar one fail in different places. */
async function all(rows: Promise<{ id: string }[]>, what: string) {
  const found = (await rows).map((r) => r.id);
  if (found.length === 0) throw new Error(`No ${what} in the sample data`);
  return found;
}

/** One of everything. `only` keeps the whole company in that one currency. */
export async function sampleCompany(only?: CurrencyCode) {
  await resetDb();
  if (only) {
    const settings = { mainCurrency: only, otherCurrencies: [] };
    await prisma.appSettings.upsert({ where: { id: "app" }, create: { id: "app", ...settings }, update: settings });
  }
  const viewer = await asSuperAdmin();
  const flow = await usdFlow({ partyOpenings: true, only });
  const main = only ?? "USD";
  const currency = only ?? "LYD";
  const usd = await prisma.bankAccount.findFirstOrThrow({ where: { currency: main, id: { not: flow.accountId } } });
  const employee = await prisma.employee.findFirstOrThrow();
  const transfer = await createTransfer({ fromAccountId: flow.accountId, toAccountId: usd.id, fromAmount: "500", ...(!only && { rate: "0.2" }) });
  await createAdvance({ employeeId: employee.id, accountId: flow.accountId, amount: "100" });
  const loan = await createLoan({
    counterpartyId: flow.customerId,
    direction: "RECEIVABLE",
    currency,
    principal: "300",
    accountId: flow.accountId,
  });
  // Drafts, so the edit pages have something to open.
  const line = { productId: flow.productId, description: "Part", quantity: "1", unitPrice: "30", discountPct: "0", taxRate: "0" };
  const draft = { customerId: flow.customerId, currency, discountPct: "0", lines: [line] };
  await createOrder(draft);
  await createPurchaseOrder(draft);
  await makeDraftInvoice(flow, undefined, currency);
  const po = await createPurchaseOrder({ ...draft, currency: main });
  await confirmOrder(po.id);
  await createInvoiceFromPO(po.id);
  const second = await makeWarehouse();
  const moved = await moveStock({
    fromWarehouseId: flow.warehouseId,
    toWarehouseId: second.id,
    lines: [{ productId: flow.productId, quantity: "1" }],
  });

  const landed = await prisma.landedCost.findFirstOrThrow();
  Object.assign(ids, {
    "/banking/[id]": [flow.accountId, usd.id],
    "/banking/employees/[id]": [employee.id],
    "/banking/expenses/[id]": [flow.expenseId],
    "/banking/loans/[id]": [loan.id],
    "/banking/transfers/[id]": [transfer.id],
    "/banking/payslips/[id]": await all(prisma.payslip.findMany(), "payslip"),
    "/banking/settlements/[id]": await all(prisma.partySettlement.findMany(), "settlement"),
    "/banking/transactions/[id]": await all(prisma.accountTransaction.findMany({ where: { type: "EXPENSE" } }), "transaction"),
    "/invoices/[id]": await all(prisma.invoice.findMany({ where: { direction: "SALE" } }), "invoice"),
    "/invoices/orders/[id]": await all(prisma.order.findMany({ where: { direction: "SALE" } }), "order"),
    "/invoices/deliveries/[id]": await all(prisma.delivery.findMany(), "delivery"),
    "/invoices/purchases/[id]": await all(prisma.invoice.findMany({ where: { direction: "PURCHASE" } }), "bill"),
    "/invoices/purchases/landed-costs/[id]": [landed.id],
    "/invoices/purchases/orders/[id]": await all(prisma.order.findMany({ where: { direction: "PURCHASE" } }), "purchase order"),
    "/invoices/purchases/receipts/[id]": await all(prisma.receipt.findMany(), "receipt"),
    "/products/[id]": [flow.productId],
    "/products/warehouses/[id]": [flow.warehouseId],
    "/products/warehouses/transfers/[id]": [moved.id],
    "/third-parties/[id]": [flow.customerId],
  });
  costId = landed.id;
  billId = landed.invoiceId!;
  savedViewer = viewer;
}
/** Opens the pages on another company than the sample one: its viewer and its rows. */
export function visitCompany(company: {
  viewer: Awaited<ReturnType<typeof asSuperAdmin>>;
  ids: Record<string, string[]>;
  costId: string;
  billId: string;
}) {
  savedViewer = company.viewer;
  for (const key of Object.keys(ids)) delete ids[key];
  Object.assign(ids, company.ids);
  ({ costId, billId } = company);
}
let costId = "";
let billId = "";
let savedViewer: Awaited<ReturnType<typeof asSuperAdmin>>;

/** The id for a route: the longest known prefix wins. */
export function idsFor(route: string): string[] {
  const known = Object.keys(ids)
    .filter((k) => route === k || route.startsWith(`${k}/`))
    .sort((a, b) => b.length - a.length)[0];
  return known ? ids[known] : [];
}

export async function open(
  route: Route,
  params: Record<string, string>,
  search: Record<string, string> = {},
  currencies?: CurrencyCode[],
) {
  setViewer(savedViewer);
  const { default: Page } = (await import(/* @vite-ignore */ route.file)) as {
    default: (p: unknown) => Promise<ReactElement> | ReactElement;
  };
  const page = await Page({ params: Promise.resolve(params), searchParams: Promise.resolve(search) });
  const dict = await getDictionary("en");
  const errors: unknown[] = [];
  const stream = await renderToReadableStream(
    <DirectionProvider direction="ltr">
      <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: await getMainCurrency(), currencies }}>
        <Toaster>{page}</Toaster>
      </I18nProvider>
    </DirectionProvider>,
    { onError: (e) => void errors.push(e) },
  );
  await stream.allReady;
  const html = await new Response(stream).text();
  if (errors.length) throw errors[0];
  return html;
}

/** Nothing of its own to show. */
export const REDIRECTS = new Set(["/books"]);

/** Opened by their own tests, on rows this company does not have. */
export const skip = new Set(["/settings/roles/[id]", "/settings/users/[id]", "/books/accounts/[id]", "/books/journal/[id]", "/books/periods/[period]"]);

export const REPORT_KEYS = allRunnableReports().map((r) => r.key);

/** Every way to open a route: per row, per tab, per report. Calls `check` for each page that opened. */
export async function openAll(
  route: Route,
  report: Record<string, string> | null,
  check: (html: string, id: string, search: Record<string, string>) => void,
  currencies?: CurrencyCode[],
): Promise<number> {
  const many = route.name.includes("[id]");
  const rows = route.name.includes("[costId]") ? [billId] : many ? idsFor(route.name) : [undefined];
  if (rows.length === 0) throw new Error(`No sample row for ${route.name}`);
  let opened = 0;
  for (const id of rows) {
    for (const search of [{}, ...(VIEWS[route.name] ?? [])]) {
      let html: string;
      try {
        html = await open(route, { ...(id && { id }), costId, ...(report ?? {}) }, search, currencies);
      } catch (e) {
        // Not for this row: a delivered invoice has no delivery form.
        if (/^(NOT_FOUND|REDIRECT)/.test((e as Error).message)) continue;
        throw e;
      }
      opened++;
      check(html, id ?? "", search);
    }
  }
  return opened;
}

/** The routes to open, a report page once per report. */
export const visits = routes
  .filter((r) => !skip.has(r.name))
  .flatMap((route) =>
    (route.name.includes("[key]") ? REPORT_KEYS.map((key) => ({ key })) : [null]).map((report) => ({
      route,
      report,
      name: `${route.name}${report ? ` ${report.key}` : ""}`,
    })),
  );
