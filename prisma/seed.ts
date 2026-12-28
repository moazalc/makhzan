import "dotenv/config";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { hashPassword } from "better-auth/crypto";
import { PrismaClient } from "../lib/generated/prisma/client";

// Static admin credentials. There is no public registration flow, so the
// single admin account is provisioned here.
const ADMIN_EMAIL = "admin@makhzan.local";
const ADMIN_PASSWORD = "admin";
const ADMIN_NAME = "Administrator";

async function main() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter });

  // Application policy singleton. Created empty so every column takes its
  // schema default — the defaults ARE the intended starting policy, and
  // DEFAULT_SETTINGS in modules/settings/service.ts mirrors them for the case
  // where this seed hasn't run.
  await prisma.appSettings.upsert({
    where: { id: "app" },
    update: {},
    create: { id: "app" },
  });
  console.log("Seeded application settings.");

  // The counter's customer — the one party every walk-in sale is booked
  // against. `ensureWalkInParty` in the service creates it on first use too, so
  // this is a convenience rather than a prerequisite; seeding it means a fresh
  // install shows the right name on the first receipt instead of creating the
  // row mid-sale. Idempotent: the partial unique index allows only one.
  const existingWalkIn = await prisma.thirdParty.findFirst({ where: { isWalkIn: true } });
  if (!existingWalkIn) {
    await prisma.thirdParty.create({
      data: {
        code: "C0000",
        kind: "COMPANY",
        name: "زبون نقدي",
        displayName: "Cash customer",
        isCustomer: true,
        isWalkIn: true,
      },
    });
    console.log("Seeded the walk-in (counter) customer.");
  }

  // A starting exchange rate per foreign currency, effective from the epoch.
  // Without one, `rateOn` refuses to guess (by design) and a fresh database
  // cannot take a dinar payment at all — the first thing anyone tries.
  // These are placeholders: the real rate is entered at /settings/exchange-rates.
  // They are dollar rates, so a company in another main currency starts with none.
  const main = (await prisma.appSettings.findUnique({ where: { id: "app" }, select: { mainCurrency: true } }))?.mainCurrency ?? "USD";
  const OPENING_RATES = main !== "USD" ? [] : [
    { currency: "LYD" as const, rateToMain: "0.2" },
    { currency: "AED" as const, rateToMain: "0.272" },
  ];
  const epoch = new Date("1970-01-01T00:00:00.000Z");
  for (const rate of OPENING_RATES) {
    const seeded = await prisma.currencyRate.findFirst({
      where: { currency: rate.currency, effectiveFrom: epoch },
      select: { id: true },
    });
    if (seeded) continue;
    await prisma.currencyRate.create({
      data: {
        currency: rate.currency,
        effectiveFrom: epoch,
        rateToMain: rate.rateToMain,
        note: "Opening placeholder — replace with the agreed rate.",
      },
    });
  }
  console.log(`Seeded opening exchange rates: ${OPENING_RATES.map((r) => r.currency).join(", ")}`);

  const existing = await prisma.user.findUnique({
    where: { email: ADMIN_EMAIL },
  });

  if (existing) {
    console.log(`Admin user already exists: ${ADMIN_EMAIL}`);
    await prisma.$disconnect();
    return;
  }

  const userId = randomUUID();
  // Better Auth's default credential hasher (scrypt) — matches what the
  // email/password sign-in flow verifies against.
  const passwordHash = await hashPassword(ADMIN_PASSWORD);

  await prisma.user.create({
    data: {
      id: userId,
      name: ADMIN_NAME,
      email: ADMIN_EMAIL,
      emailVerified: true,
      accounts: {
        create: {
          id: randomUUID(),
          accountId: userId,
          providerId: "credential",
          password: passwordHash,
        },
      },
    },
  });

  console.log(`Seeded admin user:`);
  console.log(`  email:    ${ADMIN_EMAIL}`);
  console.log(`  password: ${ADMIN_PASSWORD}`);

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
