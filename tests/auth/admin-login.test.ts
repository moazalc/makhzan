import { randomUUID } from "node:crypto";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { setAdminLogin } from "@/lib/admin-login";
import { prisma, resetDb } from "../helpers/db";

// ---------------------------------------------------------------------------
// `setAdminLogin` gives a client trial its own admin login (deploy/trials).
// ---------------------------------------------------------------------------

async function user(email: string, password: string, isSuperAdmin = true) {
  const id = randomUUID();
  await prisma.user.create({
    data: {
      id,
      name: email,
      email,
      isSuperAdmin,
      accounts: {
        create: {
          id: randomUUID(),
          accountId: id,
          providerId: "credential",
          password: await hashPassword(password),
        },
      },
      sessions: {
        create: {
          id: randomUUID(),
          token: randomUUID(),
          expiresAt: new Date(Date.now() + 3_600_000),
        },
      },
    },
  });
  return id;
}

async function accepts(userId: string, password: string) {
  const account = await prisma.account.findFirstOrThrow({ where: { userId } });
  return verifyPassword({ hash: account.password!, password });
}

beforeEach(resetDb);

describe("setAdminLogin", () => {
  it("renames the seeded admin, replaces the password and signs out its sessions", async () => {
    const admin = await user("admin@makhzan.local", "admin");

    await setAdminLogin(prisma, { email: "ali@makhzan.local", password: "ali1234" });

    const row = await prisma.user.findUniqueOrThrow({ where: { id: admin } });
    expect(row.email).toBe("ali@makhzan.local");
    expect(await accepts(admin, "ali1234")).toBe(true);
    expect(await accepts(admin, "admin")).toBe(false);
    expect(await prisma.session.count({ where: { userId: admin } })).toBe(0);
  });

  it("resets the password again once the admin has been renamed", async () => {
    const admin = await user("admin@makhzan.local", "admin");
    await setAdminLogin(prisma, { email: "ali@makhzan.local", password: "ali1234" });

    await setAdminLogin(prisma, { email: "ali@makhzan.local", password: "another-one" });

    expect(await accepts(admin, "another-one")).toBe(true);
    expect(await prisma.user.count()).toBe(1);
  });

  it("leaves everyone else's login and sessions alone", async () => {
    await user("admin@makhzan.local", "admin");
    const clerk = await user("clerk@makhzan.local", "clerk-password", false);

    await setAdminLogin(prisma, { email: "ali@makhzan.local", password: "ali1234" });

    expect(await accepts(clerk, "clerk-password")).toBe(true);
    expect(await prisma.session.count({ where: { userId: clerk } })).toBe(1);
  });

  it("refuses when there is no admin, or the email belongs to someone who is not one", async () => {
    await expect(
      setAdminLogin(prisma, { email: "ali@makhzan.local", password: "ali1234" }),
    ).rejects.toThrow(/no admin/i);

    const clerk = await user("ali@makhzan.local", "clerk-password", false);
    await expect(
      setAdminLogin(prisma, { email: "ali@makhzan.local", password: "ali1234" }),
    ).rejects.toThrow(/not a super admin/i);
    expect(await accepts(clerk, "clerk-password")).toBe(true);
  });

  it("refuses an empty email or password", async () => {
    await user("admin@makhzan.local", "admin");
    await expect(setAdminLogin(prisma, { email: "", password: "x" })).rejects.toThrow();
    await expect(setAdminLogin(prisma, { email: "a@b.c", password: "" })).rejects.toThrow();
  });
});
