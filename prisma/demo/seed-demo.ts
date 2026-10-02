import "dotenv/config";
import { prisma } from "@/lib/prisma";
import { productInputSchema, categoryInputSchema, manufacturerInputSchema } from "@/modules/products/schema";
import { createProduct, createCategory, createManufacturer } from "@/modules/products/service";
import { thirdPartyInputSchema } from "@/modules/third-parties/schema";
import { createThirdParty } from "@/modules/third-parties/service";
import { warehouseInputSchema, transferInputSchema } from "@/modules/warehouses/schema";
import { createWarehouse, createTransfer } from "@/modules/warehouses/service";
import {
  bankAccountInputSchema,
  expenseCategoryInputSchema,
  expenseInputSchema,
  expensePaymentInputSchema,
} from "@/modules/banking/schema";
import {
  createAccount,
  createExpenseCategory,
  createExpense,
  payExpense,
} from "@/modules/banking/service";
import {
  orderInputSchema,
  counterSaleSchema,
  paymentInputSchema,
  receiptInputSchema,
  deliveryInputSchema,
} from "@/modules/invoices/schema";
import {
  createOrder,
  createPurchaseOrder,
  confirmOrder,
  createInvoiceFromOrder,
  createInvoiceFromPO,
  validateInvoice,
  validateVendorInvoice,
  deliverInvoice,
  receivePurchaseOrder,
  registerPayment,
  payVendor,
  sellAtCounter,
  setInvoiceDueDate,
} from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// Client demo: a laptop / PC / PC-parts shop ("Demo Tech Store").
//
// Everything below goes through the REAL services — purchase orders are
// received into stock, sales are invoiced, delivered and paid — so the stock
// ledger, the cash and credit ledgers and the dashboard all agree, exactly as
// they would after a few weeks of someone using the app. See register.mjs for
// how a script gets to call them.
//
// Expects a FRESH database that has had `pnpm db:seed` (admin, RBAC, sequences)
// and nothing else; it refuses to run over existing products. To rebuild the
// demo, drop the database and run both again (deploy/staging/reset-demo.sh).
//
//   pnpm db:seed && pnpm db:seed:demo
// ---------------------------------------------------------------------------

const USD_RATE = "5.45"; // LYD per USD for the demo's imports

const daysAgo = (n: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};
// Up to `n` days ago, but never before the 1st of this month. The dashboard's
// widgets are "this month", and the nightly reset runs on the 1st and 2nd too:
// without this, a reset early in the month leaves them nearly empty.
const thisMonth = (n: number) => daysAgo(Math.min(n, new Date().getUTCDate() - 1));

type Spec = {
  key: string;
  ar: string;
  en: string;
  category: string;
  brand: string;
  mpn: string;
  fits?: string;
  costUsd: number; // what the supplier charges, per unit
  retail: number; // LYD, per piece
  bulk: number; // LYD, wholesale
  min: number;
  box?: string;
  description?: string;
};

const CATEGORIES = {
  laptops: { ar: "لابتوبات", en: "Laptops" },
  desktops: { ar: "أجهزة مكتبية وشاشات", en: "Desktops & monitors" },
  parts: { ar: "قطع غيار", en: "PC parts" },
  accessories: { ar: "إكسسوارات", en: "Accessories" },
} as const;

const BRANDS = ["Dell", "HP", "Lenovo", "ASUS", "Acer", "Apple", "Samsung", "Kingston", "Crucial", "WD", "Logitech", "TP-Link", "Generic"];
const BRAND_COUNTRY: Record<string, string> = {
  Dell: "US", HP: "US", Lenovo: "CN", ASUS: "TW", Acer: "TW", Apple: "US", Samsung: "KR",
  Kingston: "US", Crucial: "US", WD: "US", Logitech: "CH", "TP-Link": "CN",
};

const PRODUCTS: Spec[] = [
  // --- laptops -------------------------------------------------------------
  { key: "lat5440", ar: "لابتوب ديل لاتيتيود 5440", en: "Dell Latitude 5440", category: "laptops", brand: "Dell", mpn: "LAT5440-I5-16-512", costUsd: 720, retail: 4950, bulk: 4700, min: 3, box: "A", description: "Core i5-1335U · 16GB DDR5 · 512GB NVMe · 14\" FHD · Windows 11 Pro" },
  { key: "lat7440", ar: "لابتوب ديل لاتيتيود 7440", en: "Dell Latitude 7440", category: "laptops", brand: "Dell", mpn: "LAT7440-I7-16-512", costUsd: 1050, retail: 7200, bulk: 6900, min: 2, box: "A", description: "Core i7-1365U · 16GB · 512GB NVMe · 14\" FHD+ · Windows 11 Pro" },
  { key: "pb450", ar: "لابتوب اتش بي بروبوك 450 G10", en: "HP ProBook 450 G10", category: "laptops", brand: "HP", mpn: "85B71EA", costUsd: 640, retail: 4350, bulk: 4150, min: 3, box: "B", description: "Core i5-1335U · 8GB · 512GB NVMe · 15.6\" FHD" },
  { key: "eb840", ar: "لابتوب اتش بي إليت بوك 840 G10", en: "HP EliteBook 840 G10", category: "laptops", brand: "HP", mpn: "81A18EA", costUsd: 1120, retail: 7600, bulk: 7300, min: 2, box: "B", description: "Core i7-1355U · 16GB · 512GB NVMe · 14\" WUXGA" },
  { key: "t14", ar: "لابتوب لينوفو ثينك باد T14 الجيل 4", en: "Lenovo ThinkPad T14 Gen 4", category: "laptops", brand: "Lenovo", mpn: "21HD0042AD", costUsd: 890, retail: 6050, bulk: 5800, min: 2, box: "C", description: "Core i5-1335U · 16GB · 512GB NVMe · 14\" WUXGA" },
  { key: "ideapad", ar: "لابتوب لينوفو آيديا باد سليم 3", en: "Lenovo IdeaPad Slim 3", category: "laptops", brand: "Lenovo", mpn: "82XM00A3AX", costUsd: 430, retail: 2950, bulk: 2800, min: 4, box: "C", description: "Ryzen 5 7520U · 8GB · 512GB NVMe · 15.6\" FHD" },
  { key: "vivobook", ar: "لابتوب أسوس فيفوبوك 15", en: "ASUS Vivobook 15", category: "laptops", brand: "ASUS", mpn: "X1504VA-NJ816W", costUsd: 470, retail: 3200, bulk: 3050, min: 3, box: "D", description: "Core i5-1335U · 8GB · 512GB NVMe · 15.6\" FHD" },
  { key: "rog", ar: "لابتوب ألعاب أسوس ROG ستريكس G16", en: "ASUS ROG Strix G16", category: "laptops", brand: "ASUS", mpn: "G614JV-N3110W", costUsd: 1350, retail: 9200, bulk: 8850, min: 1, box: "D", description: "Core i7-13650HX · RTX 4060 · 16GB · 1TB NVMe · 16\" 165Hz" },
  { key: "aspire", ar: "لابتوب أيسر أسباير 5", en: "Acer Aspire 5", category: "laptops", brand: "Acer", mpn: "NX.KHJEM.005", costUsd: 450, retail: 3050, bulk: 2900, min: 3, box: "D", description: "Core i5-1335U · 8GB · 512GB NVMe · 15.6\" FHD" },
  { key: "mba", ar: "ماك بوك إير 13 بوصة M2", en: "Apple MacBook Air 13\" M2", category: "laptops", brand: "Apple", mpn: "MLY33AB/A", costUsd: 930, retail: 6400, bulk: 6150, min: 2, box: "E", description: "Apple M2 · 8GB · 256GB SSD · 13.6\" Liquid Retina" },
  { key: "mbp", ar: "ماك بوك برو 14 بوصة M3 Pro", en: "Apple MacBook Pro 14\" M3 Pro", category: "laptops", brand: "Apple", mpn: "MRX33AB/A", costUsd: 1850, retail: 12500, bulk: 12000, min: 1, box: "E", description: "Apple M3 Pro · 18GB · 512GB SSD · 14.2\" Liquid Retina XDR" },
  // --- desktops & monitors -------------------------------------------------
  { key: "optiplex", ar: "كمبيوتر مكتبي ديل أوبتي بليكس 7010", en: "Dell OptiPlex 7010 SFF", category: "desktops", brand: "Dell", mpn: "OPT7010-SFF-I5", costUsd: 560, retail: 3800, bulk: 3600, min: 2, box: "F", description: "Core i5-13500 · 8GB · 256GB NVMe · Windows 11 Pro" },
  { key: "prodesk", ar: "كمبيوتر مكتبي اتش بي برو ديسك 400 G9", en: "HP ProDesk 400 G9 SFF", category: "desktops", brand: "HP", mpn: "6A7T6EA", costUsd: 520, retail: 3550, bulk: 3400, min: 2, box: "F", description: "Core i5-12500 · 8GB · 256GB NVMe" },
  { key: "p2423", ar: "شاشة ديل 24 بوصة P2423H", en: "Dell 24\" Monitor P2423H", category: "desktops", brand: "Dell", mpn: "P2423H", costUsd: 150, retail: 1050, bulk: 980, min: 4, box: "G", description: "23.8\" IPS FHD · HDMI / DP / VGA · height-adjustable" },
  { key: "odyssey", ar: "شاشة سامسونج أوديسي G5 27 بوصة", en: "Samsung Odyssey G5 27\"", category: "desktops", brand: "Samsung", mpn: "LS27CG510EMXUE", costUsd: 260, retail: 1800, bulk: 1700, min: 2, box: "G", description: "27\" QHD · 165Hz · 1ms · curved" },
  // --- parts (where "Compatible with" earns its keep) ------------------------
  { key: "ram8", ar: "رام كينغستون 8 جيجا DDR4 3200 للابتوب", en: "Kingston 8GB DDR4-3200 SODIMM", category: "parts", brand: "Kingston", mpn: "KVR32S22S8/8", fits: "Dell Latitude 5420 / 5520, HP ProBook 450 G8, Lenovo ThinkPad E14 Gen 2", costUsd: 18, retail: 140, bulk: 125, min: 10, box: "H" },
  { key: "ram16", ar: "رام كينغستون 16 جيجا DDR4 3200 للابتوب", en: "Kingston 16GB DDR4-3200 SODIMM", category: "parts", brand: "Kingston", mpn: "KVR32S22D8/16", fits: "Dell Latitude 5420 / 5520, HP ProBook 450 G8, Lenovo ThinkPad E14 Gen 2", costUsd: 34, retail: 260, bulk: 240, min: 8, box: "H" },
  { key: "ram16d5", ar: "رام كروشال 16 جيجا DDR5 4800 للابتوب", en: "Crucial 16GB DDR5-4800 SODIMM", category: "parts", brand: "Crucial", mpn: "CT16G48C40S5", fits: "Dell Latitude 5440, HP ProBook 450 G10, Lenovo ThinkPad T14 Gen 4", costUsd: 42, retail: 320, bulk: 295, min: 6, box: "H" },
  { key: "ssd980", ar: "هارد سامسونج 980 NVMe سعة 500 جيجا", en: "Samsung 980 500GB NVMe SSD", category: "parts", brand: "Samsung", mpn: "MZ-V8V500BW", fits: "Any laptop or desktop with an M.2 2280 NVMe slot", costUsd: 45, retail: 330, bulk: 305, min: 8, box: "I" },
  { key: "ssd870", ar: "هارد سامسونج 870 EVO SATA سعة 1 تيرا", en: "Samsung 870 EVO 1TB SATA SSD", category: "parts", brand: "Samsung", mpn: "MZ-77E1T0BW", fits: "Any laptop or desktop with a 2.5\" SATA bay", costUsd: 78, retail: 560, bulk: 520, min: 5, box: "I" },
  { key: "sn580", ar: "هارد WD بلو SN580 NVMe سعة 1 تيرا", en: "WD Blue SN580 1TB NVMe SSD", category: "parts", brand: "WD", mpn: "WDS100T3B0E", fits: "Any laptop or desktop with an M.2 2280 NVMe slot", costUsd: 62, retail: 450, bulk: 420, min: 6, box: "I" },
  { key: "chgdell", ar: "شاحن ديل 65 واط USB-C", en: "Dell 65W USB-C charger", category: "parts", brand: "Dell", mpn: "DA65NM190", fits: "Dell Latitude 5420 / 5440 / 7440, Dell XPS 13", costUsd: 22, retail: 180, bulk: 160, min: 8, box: "J" },
  { key: "chghp", ar: "شاحن اتش بي 65 واط رأس أزرق 4.5 مم", en: "HP 65W Smart charger (4.5mm)", category: "parts", brand: "HP", mpn: "710412-001", fits: "HP ProBook 440 / 450 G6–G9, HP EliteBook 840 G5", costUsd: 16, retail: 130, bulk: 115, min: 8, box: "J" },
  { key: "chglen", ar: "شاحن لينوفو 65 واط USB-C", en: "Lenovo 65W USB-C charger", category: "parts", brand: "Lenovo", mpn: "4X20V24678", fits: "Lenovo ThinkPad T14, E14, X1 Carbon", costUsd: 20, retail: 165, bulk: 150, min: 6, box: "J" },
  { key: "batdell", ar: "بطارية ديل لاتيتيود 4 خلايا 63 واط", en: "Dell Latitude battery 4-cell 63Wh", category: "parts", brand: "Dell", mpn: "RJ40G", fits: "Dell Latitude 5420, 5520, 5430", costUsd: 38, retail: 300, bulk: 275, min: 4, box: "K" },
  { key: "kbhp", ar: "كيبورد اتش بي بروبوك 450 G8 عربي/إنجليزي", en: "HP ProBook 450 G8 keyboard (AR/EN)", category: "parts", brand: "HP", mpn: "M21740-171", fits: "HP ProBook 450 G8, 455 G8", costUsd: 24, retail: 190, bulk: 170, min: 4, box: "K" },
  { key: "screen156", ar: "شاشة لابتوب 15.6 بوصة FHD IPS (30 بن)", en: "Laptop screen 15.6\" FHD IPS (30-pin)", category: "parts", brand: "Generic", mpn: "NV156FHM-N48", fits: "Most 15.6\" slim laptops with a 30-pin eDP connector", costUsd: 55, retail: 420, bulk: 390, min: 3, box: "K" },
  // --- accessories ---------------------------------------------------------
  { key: "m185", ar: "ماوس لاسلكي لوجيتك M185", en: "Logitech M185 wireless mouse", category: "accessories", brand: "Logitech", mpn: "910-002238", costUsd: 9, retail: 75, bulk: 65, min: 15, box: "L" },
  { key: "mk270", ar: "طقم كيبورد وماوس لاسلكي لوجيتك MK270", en: "Logitech MK270 keyboard + mouse", category: "accessories", brand: "Logitech", mpn: "920-004525", costUsd: 22, retail: 170, bulk: 155, min: 8, box: "L" },
  { key: "bag", ar: "حقيبة لابتوب 15.6 بوصة", en: "Laptop bag 15.6\"", category: "accessories", brand: "Generic", mpn: "BAG-156-BLK", costUsd: 11, retail: 95, bulk: 85, min: 10, box: "M" },
  { key: "h390", ar: "سماعة لوجيتك H390 USB", en: "Logitech H390 USB headset", category: "accessories", brand: "Logitech", mpn: "981-000406", costUsd: 24, retail: 185, bulk: 170, min: 5, box: "M" },
  { key: "hub", ar: "موزع تي بي لينك USB-C سبعة منافذ", en: "TP-Link USB-C 7-in-1 hub", category: "accessories", brand: "TP-Link", mpn: "UH7020C", costUsd: 18, retail: 145, bulk: 130, min: 6, box: "M" },
  { key: "cooler", ar: "قاعدة تبريد لابتوب", en: "Laptop cooling pad", category: "accessories", brand: "Generic", mpn: "CP-156-2F", costUsd: 12, retail: 99, bulk: 90, min: 6, box: "M" },
];

// What each supplier ships. Quantities are chosen so that, after the sales
// below, a couple of items sit under their minimum and one is sold out.
const PURCHASES = {
  // Imported laptops & desktops, billed in USD by a Dubai distributor.
  gulf: { lat5440: 8, lat7440: 4, pb450: 10, eb840: 3, t14: 6, ideapad: 12, vivobook: 8, rog: 1, aspire: 6, mba: 4, mbp: 2, optiplex: 6, prodesk: 4, p2423: 10, odyssey: 4 },
  // Parts from a local wholesaler, billed in LYD.
  madar: { ram8: 40, ram16: 25, ram16d5: 12, ssd980: 20, ssd870: 10, sn580: 12, chgdell: 10, chghp: 12, chglen: 8, batdell: 4, kbhp: 3, screen156: 5 },
  // Accessories from a second local supplier, billed in LYD.
  nukhba: { m185: 30, mk270: 15, bag: 20, h390: 8, hub: 12, cooler: 10 },
} as const;

async function main() {
  if ((await prisma.product.count()) > 0) {
    throw new Error("The database already has products. The demo seed only runs on a fresh install (see deploy/staging/reset-demo.sh).");
  }

  // --- identity & settings ---------------------------------------------------
  await prisma.organization.upsert({
    where: { id: "org" },
    update: {},
    create: {
      id: "org",
      name: "Demo Tech Store",
      nameAr: "متجر التقنية التجريبي",
      phone: "+218 91 000 0000",
      email: "info@demo-tech.example",
      addressLine1: "شارع الجمهورية",
      city: "طرابلس",
      country: "LY",
    },
  });
  await prisma.appSettings.upsert({
    where: { id: "app" },
    update: { catalogProfile: "GENERAL", defaultLocale: "ar" },
    create: { id: "app", catalogProfile: "GENERAL", defaultLocale: "ar" },
  });
  await prisma.exchangeRate.create({
    data: { currency: "USD", effectiveFrom: new Date(daysAgo(60)), rateToBase: USD_RATE, note: "Demo rate" },
  });
  console.log("Organization, settings (GENERAL catalogue) and USD rate.");

  // --- catalogue -------------------------------------------------------------
  const categoryId: Record<string, string> = {};
  for (const [key, c] of Object.entries(CATEGORIES)) {
    const row = await createCategory(categoryInputSchema.parse({ name: c.ar, nameEn: c.en }));
    categoryId[key] = row.id;
  }
  const brandId: Record<string, string> = {};
  for (const name of BRANDS) {
    const row = await createManufacturer(manufacturerInputSchema.parse({ name, country: BRAND_COUNTRY[name] }));
    brandId[name] = row.id;
  }
  const product: Record<string, { id: string; spec: Spec }> = {};
  for (const p of PRODUCTS) {
    const row = await createProduct(
      productInputSchema.parse({
        label: p.ar,
        labelEn: p.en,
        description: p.description,
        oemNumber: p.mpn,
        carName: p.fits,
        forSale: true,
        forPurchase: true,
        manufacturerId: brandId[p.brand],
        country: BRAND_COUNTRY[p.brand],
        currency: "LYD",
        sellPrice: String(p.bulk),
        retailPrice: String(p.retail),
        bulkMarginPct: "",
        retailMarginPct: "",
        priceLocked: false,
        unit: "PIECE",
        minStock: String(p.min),
        boxType: p.box,
        categoryIds: [categoryId[p.category]],
      }),
    );
    product[p.key] = { id: row.id, spec: p };
  }
  console.log(`${PRODUCTS.length} products in ${Object.keys(CATEGORIES).length} categories.`);

  // --- places & money --------------------------------------------------------
  const showroom = await createWarehouse(warehouseInputSchema.parse({ name: "المعرض", nameEn: "Showroom", isDefault: true, city: "طرابلس" }));
  const store = await createWarehouse(warehouseInputSchema.parse({ name: "المخزن الرئيسي", nameEn: "Main store", city: "طرابلس" }));

  const drawer = await createAccount(bankAccountInputSchema.parse({ name: "خزينة المحل", nameEn: "Shop till", type: "CASH", currency: "LYD", isDefault: true, openingBalance: "40000", color: "GREEN" }));
  const bank = await createAccount(bankAccountInputSchema.parse({ name: "مصرف الجمهورية - جاري", nameEn: "Jumhouria Bank - current", type: "CURRENT", currency: "LYD", openingBalance: "350000", bankName: "مصرف الجمهورية", minThreshold: "50000", color: "BLUE" }));
  const usd = await createAccount(bankAccountInputSchema.parse({ name: "حساب الدولار", nameEn: "USD account", type: "CASH", currency: "USD", openingBalance: "60000", color: "YELLOW" }));
  console.log("2 warehouses, 3 accounts.");

  // --- people ----------------------------------------------------------------
  const company = (ar: string, en: string, extra: Record<string, unknown>) =>
    createThirdParty(thirdPartyInputSchema.parse({ kind: "COMPANY", name: ar, displayName: en, isCustomer: false, isVendor: false, ...extra }));
  const person = (first: string, last: string, extra: Record<string, unknown>) =>
    createThirdParty(thirdPartyInputSchema.parse({ kind: "INDIVIDUAL", firstName: first, lastName: last, isCustomer: true, isVendor: false, ...extra }));

  const gulf = await company("شركة الخليج لتوزيع التقنية", "Gulf Tech Distribution FZE", { isVendor: true, currency: "USD", city: "Dubai", country: "AE", phone: "+971 4 000 0000", email: "sales@gulftech.example" });
  const madar = await company("المدار لمستلزمات الحاسوب", "Al-Madar Computer Supplies", { isVendor: true, currency: "LYD", city: "طرابلس", country: "LY", phone: "+218 21 000 0001" });
  const nukhba = await company("النخبة للإلكترونيات", "Al-Nukhba Electronics", { isVendor: true, currency: "LYD", city: "مصراتة", country: "LY", phone: "+218 51 000 0002" });

  const school = await company("مدرسة الريادة الخاصة", "Al-Riyada Private School", { isCustomer: true, currency: "LYD", city: "طرابلس", country: "LY", phone: "+218 92 000 0003", paymentTermsDays: "30" });
  const oil = await company("شركة الأفق للخدمات النفطية", "Al-Ofuq Oil Services", { isCustomer: true, currency: "LYD", city: "بنغازي", country: "LY", phone: "+218 61 000 0004", paymentTermsDays: "45" });
  const accounting = await company("مكتب السلام للمحاسبة", "Al-Salam Accounting Office", { isCustomer: true, currency: "LYD", city: "طرابلس", country: "LY", phone: "+218 91 000 0005", paymentTermsDays: "15" });
  const clinic = await company("مركز الشفاء الطبي", "Al-Shifa Medical Center", { isCustomer: true, currency: "LYD", city: "الزاوية", country: "LY", phone: "+218 23 000 0006" });
  const khaled = await person("خالد", "المبروك", { phone: "+218 94 000 0007" });
  const sara = await person("سارة", "الزوي", { phone: "+218 92 000 0008" });
  await person("محمد", "السنوسي", { phone: "+218 91 000 0009" });
  await person("أحمد", "بن علي", { phone: "+218 93 000 0010" });
  console.log("3 suppliers, 8 customers.");

  // --- purchases ---------------------------------------------------------------
  const lines = (items: Record<string, number>, price: (s: Spec) => string) =>
    Object.entries(items).map(([key, quantity]) => ({
      productId: product[key].id,
      description: product[key].spec.ar,
      quantity: String(quantity),
      unitPrice: price(product[key].spec),
    }));
  const usdCost = (s: Spec) => String(s.costUsd);
  const lydCost = (s: Spec) => (s.costUsd * Number(USD_RATE)).toFixed(2);

  async function buy(opts: {
    vendorId: string;
    items: Record<string, number>;
    currency: "USD" | "LYD";
    date: string;
    into: string;
    vendorRef: string;
    pay?: { accountId: string; share: number };
  }) {
    const order = await createPurchaseOrder(
      orderInputSchema.parse({
        customerId: opts.vendorId,
        currency: opts.currency,
        exchangeRate: opts.currency === "USD" ? USD_RATE : undefined,
        date: opts.date,
        lines: lines(opts.items, opts.currency === "USD" ? usdCost : lydCost),
      }),
    );
    await confirmOrder(order.id);
    // The vendor's bill is booked first; goods are received against it.
    const bill = await createInvoiceFromPO(order.id);
    const validated = await validateVendorInvoice(bill.id, opts.vendorRef);
    await receivePurchaseOrder(
      receiptInputSchema.parse({
        orderId: order.id,
        lines: Object.entries(opts.items).map(([key, quantity]) => ({
          productId: product[key].id,
          warehouseId: opts.into,
          quantity: String(quantity),
        })),
      }),
    );
    if (opts.pay) {
      const total = Number(validated.total);
      await payVendor(
        paymentInputSchema.parse({
          customerId: opts.vendorId,
          accountId: opts.pay.accountId,
          date: opts.date,
          allocations: [{ invoiceId: bill.id, amount: (total * opts.pay.share).toFixed(2) }],
        }),
      );
    }
    return order;
  }

  await buy({ vendorId: gulf.id, items: PURCHASES.gulf, currency: "USD", date: daysAgo(40), into: store.id, vendorRef: "GT-INV-2291", pay: { accountId: usd.id, share: 1 } });
  await buy({ vendorId: madar.id, items: PURCHASES.madar, currency: "LYD", date: daysAgo(35), into: showroom.id, vendorRef: "MD-1187", pay: { accountId: bank.id, share: 0.6 } });
  await buy({ vendorId: nukhba.id, items: PURCHASES.nukhba, currency: "LYD", date: daysAgo(30), into: showroom.id, vendorRef: "NK-0452" });

  // A restock that is ordered but not here yet — shows up as awaiting receipt.
  const pending = await createPurchaseOrder(
    orderInputSchema.parse({
      customerId: gulf.id,
      currency: "USD",
      exchangeRate: USD_RATE,
      date: daysAgo(3),
      note: "Restock — ships from Dubai next week",
      lines: lines({ rog: 3, mbp: 2, lat5440: 5 }, usdCost),
    }),
  );
  await confirmOrder(pending.id);
  console.log("3 purchases received (USD paid, LYD part-paid, LYD unpaid) + 1 on the way.");

  // Put some of the laptops on the showroom floor.
  await createTransfer(
    transferInputSchema.parse({
      fromWarehouseId: store.id,
      toWarehouseId: showroom.id,
      note: "Display stock for the showroom",
      lines: [
        { productId: product.ideapad.id, quantity: "6" },
        { productId: product.vivobook.id, quantity: "4" },
        { productId: product.mba.id, quantity: "2" },
        { productId: product.aspire.id, quantity: "3" },
        { productId: product.rog.id, quantity: "1" },
      ],
    }),
  );
  console.log("Transferred display stock to the showroom.");

  // --- sales -------------------------------------------------------------------
  type Pick = { key: string; qty: number; from: string };
  async function sell(opts: {
    customerId: string;
    date: string;
    picks: Pick[];
    price?: "bulk" | "retail";
    discountPct?: string;
    deliver?: boolean;
    paid?: { accountId: string; share: number };
    overdueDays?: number;
    invoice?: boolean;
  }) {
    const price = opts.price ?? "bulk";
    const order = await createOrder(
      orderInputSchema.parse({
        customerId: opts.customerId,
        currency: "LYD",
        date: opts.date,
        discountPct: opts.discountPct ?? "0",
        lines: opts.picks.map((p) => ({
          productId: product[p.key].id,
          description: product[p.key].spec.ar,
          quantity: String(p.qty),
          unitPrice: String(product[p.key].spec[price]),
        })),
      }),
    );
    await confirmOrder(order.id);
    if (opts.invoice === false) return order;

    const draft = await createInvoiceFromOrder(order.id);
    const invoice = await validateInvoice(draft.id);
    if (opts.deliver !== false) {
      await deliverInvoice(
        deliveryInputSchema.parse({
          invoiceId: invoice.id,
          lines: opts.picks.map((p) => ({ productId: product[p.key].id, warehouseId: p.from, quantity: String(p.qty) })),
        }),
      );
    }
    if (opts.paid) {
      await registerPayment(
        paymentInputSchema.parse({
          customerId: opts.customerId,
          accountId: opts.paid.accountId,
          date: opts.date,
          allocations: [{ invoiceId: invoice.id, amount: (Number(invoice.total) * opts.paid.share).toFixed(2) }],
        }),
      );
    }
    if (opts.overdueDays) {
      const due = new Date();
      due.setUTCDate(due.getUTCDate() - opts.overdueDays);
      await setInvoiceDueDate(invoice.id, due);
    }
    return order;
  }

  const S = showroom.id;
  const M = store.id;
  // A school kitting out a computer lab — paid in full by bank transfer.
  await sell({ customerId: school.id, date: daysAgo(25), discountPct: "3", paid: { accountId: bank.id, share: 1 }, picks: [
    { key: "pb450", qty: 6, from: M }, { key: "mk270", qty: 6, from: S }, { key: "bag", qty: 6, from: S },
  ] });
  // An oil-services company — delivered, half paid so far.
  await sell({ customerId: oil.id, date: thisMonth(18), paid: { accountId: bank.id, share: 0.5 }, picks: [
    { key: "t14", qty: 3, from: M }, { key: "lat7440", qty: 2, from: M }, { key: "hub", qty: 5, from: S }, { key: "chgdell", qty: 4, from: S },
  ] });
  // An accounting office — delivered, nothing paid, and now overdue.
  await sell({ customerId: accounting.id, date: daysAgo(28), overdueDays: 9, picks: [
    { key: "optiplex", qty: 4, from: M }, { key: "p2423", qty: 4, from: M }, { key: "m185", qty: 4, from: S },
  ] });
  // A clinic — order confirmed, waiting to be invoiced (reserves the stock).
  await sell({ customerId: clinic.id, date: thisMonth(2), invoice: false, picks: [
    { key: "eb840", qty: 2, from: M }, { key: "chghp", qty: 2, from: S },
  ] });
  // Individuals on account.
  await sell({ customerId: khaled.id, date: thisMonth(12), price: "retail", paid: { accountId: drawer.id, share: 1 }, picks: [
    { key: "rog", qty: 1, from: S }, { key: "cooler", qty: 1, from: S },
  ] });
  await sell({ customerId: sara.id, date: thisMonth(6), price: "retail", paid: { accountId: drawer.id, share: 0.4 }, picks: [
    { key: "mba", qty: 1, from: S }, { key: "ssd980", qty: 1, from: S },
  ] });

  // Walk-ins at the counter over the last few weeks.
  const counter = async (date: string, picks: [string, number][], walkInName?: string) =>
    sellAtCounter(
      counterSaleSchema.parse({
        warehouseId: S,
        accountId: drawer.id,
        currency: "LYD",
        date,
        walkInName,
        lines: picks.map(([key, qty]) => ({
          productId: product[key].id,
          description: product[key].spec.ar,
          quantity: String(qty),
          unitPrice: String(product[key].spec.retail),
        })),
      }),
    );
  await counter(daysAgo(21), [["ram8", 2], ["m185", 1]]);
  await counter(daysAgo(19), [["ideapad", 1], ["bag", 1]], "عبد الله");
  await counter(daysAgo(16), [["ssd980", 2]]);
  await counter(daysAgo(14), [["chgdell", 3]]);
  await counter(thisMonth(11), [["vivobook", 1], ["m185", 1]]);
  await counter(thisMonth(9), [["ram16", 2], ["sn580", 1]]);
  await counter(thisMonth(8), [["chghp", 4], ["batdell", 1]]);
  await counter(thisMonth(5), [["ideapad", 2]], "يوسف");
  await counter(thisMonth(4), [["kbhp", 1], ["screen156", 1]]);
  await counter(thisMonth(3), [["aspire", 1], ["h390", 1]]);
  await counter(thisMonth(1), [["ram8", 4], ["ssd870", 1], ["m185", 2]]);
  await counter(thisMonth(0), [["chglen", 2], ["hub", 1]]);
  console.log("6 account sales (paid / part-paid / overdue / open order) + 12 counter sales.");

  // --- running costs ---------------------------------------------------------
  const rent = await createExpenseCategory(expenseCategoryInputSchema.parse({ name: "إيجار المحل", nameEn: "Shop rent" }));
  const power = await createExpenseCategory(expenseCategoryInputSchema.parse({ name: "كهرباء", nameEn: "Electricity" }));
  const net = await createExpenseCategory(expenseCategoryInputSchema.parse({ name: "إنترنت واتصالات", nameEn: "Internet & phone" }));
  const expense = async (categoryId: string, accountId: string, amount: string, date: string, paid: boolean, note?: string) => {
    const row = await createExpense(expenseInputSchema.parse({ categoryId, accountId, amount, date, note }));
    if (paid) await payExpense(row.id, expensePaymentInputSchema.parse({ amount, date }));
  };
  await expense(rent.id, bank.id, "4500", daysAgo(30), true, "Rent — last month");
  await expense(power.id, drawer.id, "650", thisMonth(15), true);
  await expense(net.id, drawer.id, "300", thisMonth(2), false, "Due end of month");
  console.log("3 expenses (2 paid, 1 open).");

  console.log("\nDemo data ready. Sign in as admin@makhzan.local.");
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
