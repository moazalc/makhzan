import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { prisma } from "@/lib/prisma";

export const auth = betterAuth({
  database: prismaAdapter(prisma, {
    provider: "postgresql",
  }),
  // Email + password credentials only. No sign-up UI is exposed; the single
  // admin account is provisioned via the seed script (prisma/seed.ts).
  emailAndPassword: {
    enabled: true,
    // We manage accounts manually, so keep public registration closed.
    disableSignUp: true,
  },
});
