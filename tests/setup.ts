import { afterAll, beforeEach, vi } from "vitest";
import { loadTestEnv } from "./env";

// Must be the first thing that happens in the worker: `@/lib/prisma` reads
// DATABASE_URL at module load (Prisma 7 driver adapter).
loadTestEnv();

// ---------------------------------------------------------------------------
// The session is the one thing that cannot be real in a test: `getCurrentUser`
// reads request headers and a Better Auth session, neither of which exists
// outside an HTTP request. It is mocked here — once, globally — so every test
// file inherits it; tests choose their viewer with the helpers in ./helpers/auth.
//
// Everything BELOW the session (enforce, can, the services, Prisma, Postgres) is
// the real thing. That's deliberate: mocking the service layer would test the
// mocks, not the invariants.
//
// tests/rbac/session.test.ts opts out via `vi.importActual` to exercise the real
// getCurrentUser against the database.
// ---------------------------------------------------------------------------
vi.mock("@/lib/rbac/session", async () => {
  const state = await import("./helpers/viewer-state");
  return {
    getCurrentUser: async () => state.currentViewer(),
  };
});

// A leftover viewer from a previous test is a subtle source of false passes —
// a write that should have been denied succeeds because the last test left a
// super admin in place. Reset before every test; tests set their own viewer.
beforeEach(async () => {
  const { setViewer } = await import("./helpers/viewer-state");
  setViewer(null);
});

afterAll(async () => {
  const { prisma } = await import("@/lib/prisma");
  await prisma.$disconnect();
});
