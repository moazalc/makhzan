import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { setAdminLogin } from "../lib/admin-login";
import { PrismaClient } from "../lib/generated/prisma/client";

// Sets the admin's email and password and signs them out everywhere. Used by
// deploy/trials to give each client trial its own login.
//
//   ADMIN_EMAIL=ali@makhzan.local ADMIN_PASSWORD=... pnpm db:set-admin
//
// Do NOT run `db:seed` on that database afterwards: prisma/seed.ts recreates
// admin@makhzan.local with its default password whenever that user is missing.

async function main() {
  const email = process.env.ADMIN_EMAIL ?? "";
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    await setAdminLogin(prisma, { email, password: process.env.ADMIN_PASSWORD ?? "" });
    console.log(`Admin login set: ${email}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
