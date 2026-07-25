import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "better-auth/crypto";
import { prisma, resetDb } from "../helpers/db";
import { auth } from "@/lib/auth";
import { POST } from "@/app/api/auth/[...all]/route";

// ---------------------------------------------------------------------------
// The auth lifecycle in the audit trail (spec §3.8). These run the real Better
// Auth endpoints against the real database, because the whole question is
// whether the hooks fire where we think they do — a mocked auth would only
// prove the mock.
//
// The failed sign-in is the one that matters most: it is the brute-force
// signal, it is the only auth event no hook can observe (the endpoint throws
// first), and it is caught by the route wrapper instead.
// ---------------------------------------------------------------------------

const EMAIL = "auth-probe@example.test";
const PASSWORD = "correct-horse-battery";
const BASE = "http://localhost:3000";

async function seedAccount() {
  const id = randomUUID();
  await prisma.user.create({
    data: {
      id,
      name: "Auth Probe",
      email: EMAIL,
      emailVerified: true,
      accounts: {
        create: {
          id: randomUUID(),
          accountId: id,
          providerId: "credential",
          password: await hashPassword(PASSWORD),
        },
      },
    },
  });
  return id;
}

function signInRequest(password: string) {
  return new Request(`${BASE}/api/auth/sign-in/email`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "user-agent": "vitest/1.0",
      "x-forwarded-for": "203.0.113.7, 10.0.0.1",
    },
    body: JSON.stringify({ email: EMAIL, password }),
  });
}

describe("auth events", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("records a successful sign-in with the actor and the client", async () => {
    const userId = await seedAccount();

    const response = await POST(signInRequest(PASSWORD));
    expect(response.status).toBe(200);

    const rows = await prisma.auditLog.findMany({ where: { action: "auth.login" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "auth.login",
      result: "OK",
      userId,
      userEmail: EMAIL,
      userName: "Auth Probe",
    });
  });

  it("records a failed sign-in with the attempted email — and never the password", async () => {
    await seedAccount();

    const response = await POST(signInRequest("wrong-password"));
    expect(response.status).toBeGreaterThanOrEqual(400);

    const rows = await prisma.auditLog.findMany({ where: { action: "auth.login.failed" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      result: "FORBIDDEN",
      userEmail: EMAIL,
      ip: "203.0.113.7", // left-most x-forwarded-for entry, not the proxy
      userAgent: "vitest/1.0",
    });

    // The row must not contain the attempted password anywhere.
    expect(JSON.stringify(rows[0])).not.toContain("wrong-password");
    // No session was created, so no login row either.
    expect(await prisma.auditLog.count({ where: { action: "auth.login" } })).toBe(0);
  });

  it("records a sign-out against the user who was signed in", async () => {
    const userId = await seedAccount();

    const signIn = await POST(signInRequest(PASSWORD));
    const cookie = (signIn.headers.get("set-cookie") ?? "").split(";")[0];
    expect(cookie).toBeTruthy();

    await auth.api.signOut({ headers: new Headers({ cookie }) });

    const rows = await prisma.auditLog.findMany({ where: { action: "auth.logout" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId, userEmail: EMAIL });
  });
});
