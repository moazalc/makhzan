import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";

// Dev-only sample data so the Products list has something to page/sort/search/
// filter. Idempotent: upserts manufacturers by `name`, categories by `name`,
// products by `ref`. Run: npx tsx prisma/seed-products.ts

const MANUFACTURERS = [
  { name: "بوش", nameEn: "Bosch", country: "DE" },
  { name: "دينسو", nameEn: "Denso", country: "JP" },
  { name: "فاليو", nameEn: "Valeo", country: "FR" },
  { name: "مان فلتر", nameEn: "Mann Filter", country: "DE" },
  { name: "إن جي كيه", nameEn: "NGK", country: "JP" },
  { name: "صدفة", nameEn: "Sadfa", country: "EG" },
];

const CATEGORIES = [
  { name: "فرامل", nameEn: "Brakes" },
  { name: "فلاتر", nameEn: "Filters" },
  { name: "كهرباء", nameEn: "Electrical" },
  { name: "تعليق", nameEn: "Suspension" },
  { name: "محرك", nameEn: "Engine" },
];

const CARS = ["Toyota Corolla", "Hyundai Elantra", "Kia Sportage", "Nissan Sunny", "Chevrolet Optra"];

type Row = {
  label: string;
  labelEn: string;
  manufacturer: string;
  category: string;
  nature: "OIL" | "GAS" | "RAW_MATERIAL" | "MANUFACTURED";
  sellPrice: number;
  retailPrice: number;
  car: string;
};

const ROWS: Row[] = [
  { label: "تيل فرامل أمامي", labelEn: "Front Brake Pads", manufacturer: "بوش", category: "فرامل", nature: "MANUFACTURED", sellPrice: 45, retailPrice: 60, car: "Toyota Corolla" },
  { label: "تيل فرامل خلفي", labelEn: "Rear Brake Pads", manufacturer: "بوش", category: "فرامل", nature: "MANUFACTURED", sellPrice: 38, retailPrice: 50, car: "Hyundai Elantra" },
  { label: "دسك فرامل أمامي", labelEn: "Front Brake Disc", manufacturer: "فاليو", category: "فرامل", nature: "MANUFACTURED", sellPrice: 70, retailPrice: 95, car: "Kia Sportage" },
  { label: "فلتر زيت", labelEn: "Oil Filter", manufacturer: "مان فلتر", category: "فلاتر", nature: "MANUFACTURED", sellPrice: 8, retailPrice: 12, car: "Nissan Sunny" },
  { label: "فلتر هواء", labelEn: "Air Filter", manufacturer: "مان فلتر", category: "فلاتر", nature: "MANUFACTURED", sellPrice: 12, retailPrice: 18, car: "Chevrolet Optra" },
  { label: "فلتر بنزين", labelEn: "Fuel Filter", manufacturer: "مان فلتر", category: "فلاتر", nature: "MANUFACTURED", sellPrice: 10, retailPrice: 15, car: "Toyota Corolla" },
  { label: "فلتر تكييف", labelEn: "Cabin Filter", manufacturer: "دينسو", category: "فلاتر", nature: "MANUFACTURED", sellPrice: 14, retailPrice: 20, car: "Hyundai Elantra" },
  { label: "بوجيه إشعال", labelEn: "Spark Plug", manufacturer: "إن جي كيه", category: "كهرباء", nature: "MANUFACTURED", sellPrice: 6, retailPrice: 9, car: "Kia Sportage" },
  { label: "دينامو", labelEn: "Alternator", manufacturer: "بوش", category: "كهرباء", nature: "MANUFACTURED", sellPrice: 210, retailPrice: 280, car: "Nissan Sunny" },
  { label: "مارش", labelEn: "Starter Motor", manufacturer: "دينسو", category: "كهرباء", nature: "MANUFACTURED", sellPrice: 190, retailPrice: 250, car: "Chevrolet Optra" },
  { label: "طرمبة بنزين", labelEn: "Fuel Pump", manufacturer: "فاليو", category: "محرك", nature: "MANUFACTURED", sellPrice: 95, retailPrice: 130, car: "Toyota Corolla" },
  { label: "طرمبة مياه", labelEn: "Water Pump", manufacturer: "بوش", category: "محرك", nature: "MANUFACTURED", sellPrice: 55, retailPrice: 75, car: "Hyundai Elantra" },
  { label: "طقم كاوتش", labelEn: "Timing Belt Kit", manufacturer: "دينسو", category: "محرك", nature: "MANUFACTURED", sellPrice: 65, retailPrice: 90, car: "Kia Sportage" },
  { label: "مساعد أمامي", labelEn: "Front Shock Absorber", manufacturer: "فاليو", category: "تعليق", nature: "MANUFACTURED", sellPrice: 80, retailPrice: 110, car: "Nissan Sunny" },
  { label: "مساعد خلفي", labelEn: "Rear Shock Absorber", manufacturer: "فاليو", category: "تعليق", nature: "MANUFACTURED", sellPrice: 72, retailPrice: 98, car: "Chevrolet Optra" },
  { label: "رمان دركسيون", labelEn: "Tie Rod End", manufacturer: "صدفة", category: "تعليق", nature: "MANUFACTURED", sellPrice: 15, retailPrice: 22, car: "Toyota Corolla" },
  { label: "زيت محرك 5W-30", labelEn: "Engine Oil 5W-30", manufacturer: "بوش", category: "محرك", nature: "OIL", sellPrice: 25, retailPrice: 35, car: "Hyundai Elantra" },
  { label: "زيت جير أوتوماتيك", labelEn: "ATF Transmission Oil", manufacturer: "بوش", category: "محرك", nature: "OIL", sellPrice: 22, retailPrice: 30, car: "Kia Sportage" },
  { label: "فحمات دينامو", labelEn: "Alternator Brushes", manufacturer: "صدفة", category: "كهرباء", nature: "RAW_MATERIAL", sellPrice: 4, retailPrice: 6, car: "Nissan Sunny" },
  { label: "طقم بواجي وكويلات", labelEn: "Spark Plug & Coil Set", manufacturer: "إن جي كيه", category: "كهرباء", nature: "MANUFACTURED", sellPrice: 48, retailPrice: 65, car: "Chevrolet Optra" },
];

function pad(n: number) {
  return `P${String(n).padStart(4, "0")}`;
}

async function main() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter });

  const manufacturerIds = new Map<string, string>();
  for (const m of MANUFACTURERS) {
    const row = await prisma.manufacturer.upsert({
      where: { name: m.name },
      update: { nameEn: m.nameEn, country: m.country },
      create: m,
    });
    manufacturerIds.set(m.name, row.id);
  }

  const categoryIds = new Map<string, string>();
  for (const c of CATEGORIES) {
    const existing = await prisma.productCategory.findFirst({ where: { name: c.name } });
    const row = existing
      ? await prisma.productCategory.update({ where: { id: existing.id }, data: { nameEn: c.nameEn } })
      : await prisma.productCategory.create({ data: c });
    categoryIds.set(c.name, row.id);
  }

  let seq = 0;
  for (const r of ROWS) {
    seq++;
    const ref = pad(seq);
    const manufacturerId = manufacturerIds.get(r.manufacturer)!;
    const categoryId = categoryIds.get(r.category)!;

    await prisma.product.upsert({
      where: { ref },
      update: {
        label: r.label,
        labelEn: r.labelEn,
        manufacturerId,
        nature: r.nature,
        sellPrice: r.sellPrice,
        retailPrice: r.retailPrice,
        carName: r.car,
      },
      create: {
        ref,
        label: r.label,
        labelEn: r.labelEn,
        alternativeNumber: `ALT-${ref}`,
        oemNumber: `OEM-${ref}`,
        barcode: `62900000${String(seq).padStart(4, "0")}`,
        manufacturerId,
        nature: r.nature,
        forSale: true,
        forPurchase: seq % 3 === 0,
        currency: "LYD",
        sellPrice: r.sellPrice,
        retailPrice: r.retailPrice,
        costPriceBase: r.sellPrice * 0.7,
        carName: r.car,
        categories: { create: [{ categoryId }] },
      },
    });
  }

  const total = await prisma.product.count();
  console.log(`Seeded/updated ${ROWS.length} products across ${MANUFACTURERS.length} manufacturers and ${CATEGORIES.length} categories. Total now: ${total}`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
