import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "@/tests/helpers/db";
import { resolveDriverName, sendMail } from "@/lib/mail";

// ---------------------------------------------------------------------------
// The properties that make mail safe to wire into the auth flow:
//
//   • It never throws. Better Auth calls sendResetPassword through
//     `runInBackgroundOrAwait`; a throw there either 500s the request or
//     vanishes, and either way it would tell an anonymous caller whether an
//     address exists in the system.
//   • A half-configured install degrades to the log driver instead of crashing
//     — but NOT in production, where a logged reset link is a reset link anyone
//     with log access can use.
// ---------------------------------------------------------------------------

const lines: string[] = [];

beforeEach(async () => {
  await resetDb();
  lines.length = 0;
  // The suite runs with LOG_LEVEL=silent; this file needs to read the output.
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

const parsed = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);

const MESSAGE = {
  to: "layla@example.test",
  subject: "Reset your password",
  html: "<p>hello</p>",
  text: "Open https://erp.example.test/reset-password?token=secret-token",
};

async function settings(overrides: Record<string, unknown> = {}) {
  await prisma.appSettings.create({
    data: { id: "app", mailEnabled: true, mailFromEmail: "erp@example.test", ...overrides },
  });
}

describe("resolveDriverName", () => {
  const CONFIGURED = {
    enabled: true,
    fromEmail: "erp@example.test",
    smtpHost: "smtp.example.test",
    production: false,
  };

  it("chooses SMTP when mail is enabled, a sender is set and a host is configured", () => {
    expect(resolveDriverName(CONFIGURED)).toBe("smtp");
  });

  it("falls back to the log driver when the admin has switched mail off", () => {
    expect(resolveDriverName({ ...CONFIGURED, enabled: false })).toBe("log");
  });

  it("falls back to the log driver when SMTP_HOST is unset", () => {
    expect(resolveDriverName({ ...CONFIGURED, smtpHost: undefined })).toBe("log");
  });

  it("falls back to the log driver when no from-address is configured", () => {
    // Without a sender there is nothing to put in the From header, and most
    // relays reject the message rather than guess.
    expect(resolveDriverName({ ...CONFIGURED, fromEmail: null })).toBe("log");
  });

  it("still chooses SMTP in production when everything is configured", () => {
    expect(resolveDriverName({ ...CONFIGURED, production: true })).toBe("smtp");
  });
});

describe("sendMail — log driver", () => {
  it("reports that the message was not delivered", async () => {
    await settings({ mailEnabled: false });

    expect(await sendMail(MESSAGE)).toBe(false);
  });

  it("logs the recipient, the subject and the body so a dev can follow the link", async () => {
    await settings({ mailEnabled: false });

    await sendMail(MESSAGE);

    const line = parsed().find((entry) => entry.driver === "log");
    expect(line).toBeDefined();
    expect(line?.to).toBe(MESSAGE.to);
    expect(line?.subject).toBe(MESSAGE.subject);
    expect(line?.text).toContain("secret-token");
  });

  it("withholds the body in production — a logged reset link is a live reset link", async () => {
    await settings({ mailEnabled: false });
    vi.stubEnv("NODE_ENV", "production");

    await sendMail(MESSAGE);

    const line = parsed().find((entry) => entry.driver === "log");
    expect(line).toBeDefined();
    expect(line?.to).toBe(MESSAGE.to);
    expect(line?.text).toBeUndefined();
    expect(JSON.stringify(line)).not.toContain("secret-token");
    // And it must be loud: mail silently not going out is the failure mode that
    // takes weeks to notice.
    expect(line?.level).toBe("warn");
  });
});

describe("sendMail — failure handling", () => {
  it("never throws when the transport fails", async () => {
    await settings({ mailEnabled: true });
    vi.stubEnv("SMTP_HOST", "smtp.invalid.test");
    vi.stubEnv("SMTP_PORT", "1");

    await expect(sendMail(MESSAGE)).resolves.toBe(false);
  });

  it("logs the failure at error level with the recipient, and never the body", async () => {
    await settings({ mailEnabled: true });
    vi.stubEnv("SMTP_HOST", "smtp.invalid.test");
    vi.stubEnv("SMTP_PORT", "1");

    await sendMail(MESSAGE);

    const line = parsed().find((entry) => entry.level === "error");
    expect(line).toBeDefined();
    expect(line?.to).toBe(MESSAGE.to);
    expect(JSON.stringify(line)).not.toContain("secret-token");
  });
});
