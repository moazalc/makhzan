import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";
import { ensureChart } from "../lib/ledger/accounts";

// Creates the chart of accounts: the fixed system accounts plus one account per
// existing bank account and expense category. Idempotent — a second run
// creates nothing.

async function main() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter });
  const { created } = await ensureChart(prisma);
  console.log(`ledger accounts: ${created} created`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
