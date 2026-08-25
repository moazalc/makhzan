import { beforeEach, describe, expect, it, vi } from "vitest";

// Same reason as tests/attachments/files-route.test.ts: the route logs through
// `getLogger`, which reads request headers that do not exist outside an HTTP
// request. Nothing below that is stubbed.
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers({ "x-request-id": "test-request" }),
}));

const { prisma, resetDb } = await import("../helpers/db");
const { put } = await import("@/lib/storage");
const { GET } = await import("@/app/api/public/branding/logo/route");

// ---------------------------------------------------------------------------
// GET /api/public/branding/logo
//
// The one endpoint in the app that serves a file to a caller with NO session,
// because the sign-in page has to render before anybody has one. Everything
// that keeps that safe is a rule in this file:
//
//  1. It serves the logo and nothing else. There is no slot parameter, so the
//     stamp — which appears on documents and is closer to a signature — is not
//     reachable through here at all.
//  2. It obeys `useCompanyBranding`. Switching the shell back to Makhzan's own
//     identity has to take the company's mark off the PUBLIC page too, or the
//     switch would be advertising the company to exactly the audience it was
//     turned off for.
//  3. No session is set in any test below. That is the point: these run with a
//     null viewer, so a passing 200 proves the route works signed out.
// ---------------------------------------------------------------------------

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Store a real PNG in the `org` namespace and return its path. */
async function storeLogo(): Promise<string> {
  const bytes = new Uint8Array(PNG.length + 64);
  bytes.set(PNG, 0);
  const stored = await put("org", new File([bytes], "logo.png"));
  return stored.path;
}

async function org(data: { logoPath?: string | null }) {
  await prisma.organization.create({ data: { id: "org", name: "7BRO", ...data } });
}

async function branding(useCompanyBranding: boolean) {
  await prisma.appSettings.create({ data: { id: "app", useCompanyBranding } });
}

const call = () => GET();

describe("GET /api/public/branding/logo", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("serves the logo to a caller with no session", async () => {
    await org({ logoPath: await storeLogo() });
    await branding(true);

    const response = await call();

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("Content-Length")).toBe("72");
  });

  it("refuses when company branding is switched off", async () => {
    await org({ logoPath: await storeLogo() });
    await branding(false);

    expect((await call()).status).toBe(404);
  });

  it("refuses when no logo has been uploaded", async () => {
    await org({ logoPath: null });
    await branding(true);

    expect((await call()).status).toBe(404);
  });

  it("refuses when the row points at a file that is gone", async () => {
    await org({ logoPath: "org/vanished.png" });
    await branding(true);

    expect((await call()).status).toBe(410);
  });

  it("never caches the answer in a shared cache", async () => {
    await org({ logoPath: await storeLogo() });
    await branding(true);

    // The response is public bytes, but the URL is stable across replacements,
    // so a long-lived cache would keep serving a logo the company has changed.
    const cacheControl = (await call()).headers.get("Cache-Control") ?? "";
    expect(cacheControl).toContain("max-age=60");
  });
});
