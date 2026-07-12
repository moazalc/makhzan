import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";

// Dev-only sample data so the Third Parties list has something to page/sort/
// search. Idempotent: upserts by `code`. Run: npx tsx prisma/seed-third-parties.ts

const COMPANIES = [
  "Nile Trading Co.", "Cairo Steel Works", "Delta Foods", "Alexandria Textiles",
  "Giza Electronics", "Red Sea Logistics", "Luxor Tours", "Aswan Mills",
  "Sinai Petroleum", "Mansoura Pharma", "Tanta Motors", "Port Said Shipping",
  "Fayoum Agriculture", "Suez Cement", "Damietta Furniture", "Minya Sugar",
  "Sohag Ceramics", "Qena Paper", "Beni Suef Glass", "Ismailia Plastics",
];

const INDIVIDUALS: [string, string][] = [
  ["Ahmed", "Hassan"], ["Sara", "Ibrahim"], ["Omar", "Khaled"],
  ["Layla", "Mostafa"], ["Youssef", "Nabil"], ["Mona", "Fathy"],
  ["Karim", "Adel"], ["Nour", "Samir"],
];

const CITIES = [
  "Cairo", "Alexandria", "Giza", "Luxor", "Aswan", "Mansoura", "Tanta",
  "Port Said", "Suez", "Ismailia",
];

async function main() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter });

  let seq = 0;
  const records = [
    ...COMPANIES.map((name, i) => {
      seq++;
      return {
        code: `T${String(seq).padStart(4, "0")}`,
        kind: "COMPANY" as const,
        name,
        isCustomer: i % 3 !== 0,
        isVendor: i % 2 === 0,
        email: `info@${name.toLowerCase().replace(/[^a-z]+/g, "")}.example`,
        city: CITIES[i % CITIES.length],
        country: "EG",
      };
    }),
    ...INDIVIDUALS.map(([firstName, lastName], i) => {
      seq++;
      return {
        code: `T${String(seq).padStart(4, "0")}`,
        kind: "INDIVIDUAL" as const,
        name: `${firstName} ${lastName}`,
        firstName,
        lastName,
        isCustomer: true,
        isVendor: i % 4 === 0,
        email: `${firstName.toLowerCase()}@example.com`,
        city: CITIES[(i + 3) % CITIES.length],
        country: "EG",
      };
    }),
  ];

  for (const data of records) {
    await prisma.thirdParty.upsert({
      where: { code: data.code },
      update: data,
      create: data,
    });
  }

  const total = await prisma.thirdParty.count();
  console.log(`Seeded/updated ${records.length} third parties. Total now: ${total}`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
