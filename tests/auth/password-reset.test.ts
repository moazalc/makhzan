import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auth } from "@/lib/auth";
import { prisma, resetDb } from "@/tests/helpers/db";

// ---------------------------------------------------------------------------
// The self-service password reset (spec §7.1), end to end through Better Auth's
// real endpoints against the real database — the same integration-first choice
// the rest of the suite makes. A mocked auth library would prove the mock works.
//
// Mail is observed through the log driver's output rather than a fake transport,
// because that IS the production behaviour when mail is switched off, and it is
// how a developer gets the link on a machine with no relay.
//
// The load-bearing properties, in order of how badly they fail:
//   1. The token round-trips, is single-use, and actually changes the password.
//   2. An unknown address produces no mail and no distinguishable response —
//      otherwise the endpoint is an account-enumeration oracle.
//   3. The email arrives in the recipient's own language, which cannot come
//      from the request (Better Auth hands `sendResetPassword` no locale).
// ---------------------------------------------------------------------------

const lines: string[] = [];

beforeEach(async () => {
  await resetDb();
  lines.length = 0;
  vi.stubEnv("LOG_LEVEL", "debug");
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** Every message the log driver "sent" during this test. */
function outbox(): { to: string; subject: string; text: string }[] {
  return lines
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((entry) => entry.driver === "log")
    .map((entry) => ({
      to: String(entry.to),
      subject: String(entry.subject),
      text: String(entry.text ?? ""),
    }));
}

function tokenFrom(text: string): string {
  const match = text.match(/reset-password[/?][^\s]*/);
  if (!match) throw new Error(`no reset URL in message:\n${text}`);
  const token = match[0].match(/reset-password\/([^?\s]+)/)?.[1];
  if (!token) throw new Error(`no token in URL: ${match[0]}`);
  return token;
}

async function createUser(overrides: { email?: string; name?: string; locale?: string } = {}) {
  const user = await prisma.user.create({
    data: {
      // `User.id` carries no default — Better Auth mints it, so a test that
      // creates the row directly has to as well (tests/helpers/auth.ts likewise).
      id: randomUUID(),
      name: overrides.name ?? "Layla",
      email: overrides.email ?? "layla@example.test",
      emailVerified: true,
    },
  });
  if (overrides.locale) {
    await prisma.userPreference.create({
      data: { userId: user.id, locale: overrides.locale },
    });
  }
  return user;
}

async function requestReset(email: string) {
  return auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } });
}

async function resetTo(token: string, newPassword: string) {
  return auth.api.resetPassword({ body: { token, newPassword } });
}

/** Give a user a credential account by driving the reset flow once. */
async function setPassword(email: string, password: string) {
  await requestReset(email);
  const token = tokenFrom(outbox().at(-1)!.text);
  await resetTo(token, password);
  lines.length = 0;
}

async function signIn(email: string, password: string) {
  return auth.api
    .signInEmail({ body: { email, password } })
    .then(() => true)
    .catch(() => false);
}

describe("requesting a reset", () => {
  it("emails the account holder a link carrying a token", async () => {
    await createUser({ email: "layla@example.test" });

    await requestReset("layla@example.test");

    const sent = outbox();
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("layla@example.test");
    expect(tokenFrom(sent[0].text).length).toBeGreaterThan(10);
  });

  it("sends nothing for an address that has no account", async () => {
    await createUser({ email: "layla@example.test" });

    await requestReset("nobody@example.test");

    expect(outbox()).toHaveLength(0);
  });

  it("answers an unknown address exactly as it answers a known one", async () => {
    await createUser({ email: "layla@example.test" });

    const known = await requestReset("layla@example.test");
    const unknown = await requestReset("nobody@example.test");

    expect(unknown).toEqual(known);
  });

  it("sends nothing for a disabled account", async () => {
    // A disabled user cannot sign in, so letting them set a working password is
    // at best confusing and at worst a re-entry path for someone just offboarded.
    await createUser({ email: "gone@example.test" });
    await prisma.user.update({
      where: { email: "gone@example.test" },
      data: { disabled: true },
    });

    await requestReset("gone@example.test");

    expect(outbox()).toHaveLength(0);
  });
});

describe("the email's language", () => {
  it("follows the recipient's own preference, not the request", async () => {
    await createUser({ email: "layla@example.test", locale: "ar" });

    await requestReset("layla@example.test");

    expect(outbox()[0].subject).toContain("إعادة تعيين كلمة المرور");
  });

  it("falls back to the organization default when the user has no preference", async () => {
    await prisma.appSettings.create({ data: { id: "app", defaultLocale: "en" } });
    await createUser({ email: "sam@example.test" });

    await requestReset("sam@example.test");

    expect(outbox()[0].subject).toContain("Reset your");
  });

  it("names the company in the subject", async () => {
    await prisma.organization.create({
      data: { id: "org", name: "Makhzan Trading", nameAr: "مخزن للتجارة" },
    });
    await prisma.appSettings.create({ data: { id: "app", defaultLocale: "en" } });
    await createUser({ email: "sam@example.test" });

    await requestReset("sam@example.test");

    expect(outbox()[0].subject).toContain("Makhzan Trading");
  });
});

describe("using the link", () => {
  it("sets a password the user can then sign in with", async () => {
    await createUser({ email: "layla@example.test" });
    await setPassword("layla@example.test", "first-password-1");

    await requestReset("layla@example.test");
    await resetTo(tokenFrom(outbox()[0].text), "second-password-2");

    expect(await signIn("layla@example.test", "second-password-2")).toBe(true);
  });

  it("stops the old password working", async () => {
    await createUser({ email: "layla@example.test" });
    await setPassword("layla@example.test", "first-password-1");

    await requestReset("layla@example.test");
    await resetTo(tokenFrom(outbox()[0].text), "second-password-2");

    expect(await signIn("layla@example.test", "first-password-1")).toBe(false);
  });

  it("refuses to spend the same token twice", async () => {
    await createUser({ email: "layla@example.test" });
    await requestReset("layla@example.test");
    const token = tokenFrom(outbox()[0].text);

    await resetTo(token, "first-password-1");

    await expect(resetTo(token, "attacker-password-3")).rejects.toThrow();
    expect(await signIn("layla@example.test", "first-password-1")).toBe(true);
  });

  it("refuses an expired token", async () => {
    await createUser({ email: "layla@example.test" });
    await requestReset("layla@example.test");
    const token = tokenFrom(outbox()[0].text);

    await prisma.verification.updateMany({
      where: { identifier: `reset-password:${token}` },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    await expect(resetTo(token, "too-late-password")).rejects.toThrow();
  });

  it("refuses a token that was never issued", async () => {
    await createUser({ email: "layla@example.test" });

    await expect(resetTo("not-a-real-token", "attacker-password-3")).rejects.toThrow();
  });

  it("revokes existing sessions, so a stolen one dies with the password", async () => {
    const user = await createUser({ email: "layla@example.test" });
    await setPassword("layla@example.test", "first-password-1");
    await prisma.session.create({
      data: {
        id: randomUUID(),
        userId: user.id,
        token: "an-old-session",
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });

    await requestReset("layla@example.test");
    await resetTo(tokenFrom(outbox()[0].text), "second-password-2");

    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
  });
});

describe("the audit trail", () => {
  it("records the request against the account it was made for", async () => {
    const user = await createUser({ email: "layla@example.test" });

    await requestReset("layla@example.test");

    const row = await prisma.auditLog.findFirst({
      where: { action: "auth.password.reset.request" },
    });
    expect(row).not.toBeNull();
    expect(row?.entityId).toBe(user.id);
    expect(row?.userEmail).toBe("layla@example.test");
  });

  it("records a request for an unknown address, with the address attempted", async () => {
    // The same reasoning as auth.login.failed: a burst of these against one
    // address, or one address against many, is the signal worth keeping.
    await requestReset("nobody@example.test");

    const row = await prisma.auditLog.findFirst({
      where: { action: "auth.password.reset.request" },
    });
    expect(row).not.toBeNull();
    expect(row?.userEmail).toBe("nobody@example.test");
    expect(row?.userId).toBeNull();
  });

  it("records the completed reset against the user whose password changed", async () => {
    const user = await createUser({ email: "layla@example.test" });
    await requestReset("layla@example.test");

    await resetTo(tokenFrom(outbox()[0].text), "first-password-1");

    const row = await prisma.auditLog.findFirst({ where: { action: "auth.password.reset" } });
    expect(row).not.toBeNull();
    expect(row?.entityId).toBe(user.id);
    expect(row?.userId).toBe(user.id);
  });

  it("never writes the new password anywhere in the trail", async () => {
    await createUser({ email: "layla@example.test" });
    await requestReset("layla@example.test");

    await resetTo(tokenFrom(outbox()[0].text), "hunter2-is-the-password");

    const rows = await prisma.auditLog.findMany();
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain("hunter2");
  });
});
