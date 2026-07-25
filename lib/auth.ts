import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { prisma } from "@/lib/prisma";
import { actorById, clientFromHeaders, recordAuthEvent } from "@/lib/auth-events";
import type { AuditAction } from "@/lib/audit-actions";

// Better Auth endpoint path → audit action, split by WHEN the actor can still
// be resolved. Anything not listed is ignored, so these stay small allowlists
// rather than a filter over every endpoint the library exposes.
//
// `BEFORE_ACTIONS` are recorded as intent: each of them destroys the session
// that identifies the actor, so after the endpoint runs there is nobody left to
// name. None of them fails in normal operation.
const BEFORE_ACTIONS: Record<string, AuditAction> = {
  "/sign-out": "auth.logout",
  "/revoke-session": "auth.session.revoke",
  "/revoke-sessions": "auth.session.revoke",
  "/revoke-other-sessions": "auth.session.revoke",
};

// `AFTER_ACTIONS` are recorded as outcome: an `after` hook does not run when
// the endpoint throws, so the row means it actually happened.
const AFTER_ACTIONS: Record<string, AuditAction> = {
  "/change-password": "profile.password.change",
  "/request-password-reset": "auth.password.reset.request",
  "/reset-password": "auth.password.reset",
};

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

  // -------------------------------------------------------------------------
  // Audit trail for the auth lifecycle (spec §3.8). A successful sign-in is
  // caught at the DATABASE layer rather than by endpoint path, because a
  // `session` row is created exactly when a sign-in succeeds — there is no path
  // string to keep in step with a Better Auth upgrade.
  //
  // A FAILED sign-in cannot be observed from here at all: the endpoint throws
  // before any hook runs. It is recorded in app/api/auth/[...all]/route.ts.
  // -------------------------------------------------------------------------
  databaseHooks: {
    session: {
      create: {
        after: async (session) => {
          await recordAuthEvent({
            action: "auth.login",
            entityType: "User",
            entityId: session.userId,
            ...(await actorById(session.userId)),
            ip: session.ipAddress || null,
            userAgent: session.userAgent || null,
          });
        },
      },
    },
  },

  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      const action = BEFORE_ACTIONS[ctx.path];
      if (!action) return;

      const session = await getSessionFromCtx(ctx).catch(() => null);
      const userId = session?.user?.id ?? null;
      if (!userId) return; // signing out without a session is a no-op

      await recordAuthEvent({
        action,
        entityType: "User",
        entityId: userId,
        userId,
        userEmail: session?.user?.email ?? null,
        userName: session?.user?.name ?? null,
        ...clientFromHeaders(ctx.headers ?? new Headers()),
      });
    }),

    after: createAuthMiddleware(async (ctx) => {
      const action = AFTER_ACTIONS[ctx.path];
      if (!action) return;

      const session = await getSessionFromCtx(ctx).catch(() => null);
      const userId = session?.user?.id ?? null;

      await recordAuthEvent({
        action,
        entityType: "User",
        entityId: userId,
        ...(await actorById(userId)),
        ...clientFromHeaders(ctx.headers ?? new Headers()),
      });
    }),
  },
});
