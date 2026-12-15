import { hashPassword } from "better-auth/crypto";
import type { PrismaClient } from "@/lib/generated/prisma/client";

/** The account prisma/seed.ts creates. */
export const SEEDED_ADMIN_EMAIL = "admin@makhzan.local";

/**
 * Gives an installation its own admin login: the seeded admin takes `email` and
 * `password`, and every open session of theirs ends. Once renamed, calling it
 * again with the same email just resets the password.
 *
 * Takes the client as an argument because it runs from a script
 * (prisma/set-admin.ts), against whichever database that script was pointed at.
 *
 * The password is not length-checked: it is an operator's choice made on the
 * server, the same as the seed's own.
 */
export async function setAdminLogin(
  prisma: PrismaClient,
  { email, password }: { email: string; password: string },
): Promise<void> {
  const address = email.trim().toLowerCase();
  if (!address || !password) throw new Error("An email and a password are both required.");

  const passwordHash = await hashPassword(password);

  await prisma.$transaction(async (tx) => {
    const select = { id: true, isSuperAdmin: true } as const;
    const user =
      (await tx.user.findUnique({ where: { email: address }, select })) ??
      (await tx.user.findUnique({ where: { email: SEEDED_ADMIN_EMAIL }, select }));

    if (!user) throw new Error(`No admin found: neither ${address} nor ${SEEDED_ADMIN_EMAIL} exists.`);
    if (!user.isSuperAdmin) throw new Error("That account is not a super admin; nothing was changed.");

    const updated = await tx.account.updateMany({
      where: { userId: user.id, providerId: "credential" },
      data: { password: passwordHash },
    });
    if (updated.count !== 1) throw new Error("That account has no password login; nothing was changed.");

    await tx.user.update({ where: { id: user.id }, data: { email: address } });
    await tx.session.deleteMany({ where: { userId: user.id } });
  });
}
