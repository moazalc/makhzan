import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { prisma } from "@/lib/prisma";
import { PASSWORD_RESET_TTL_SECONDS } from "@/lib/auth-config";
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
};

// `/request-password-reset` and `/reset-password` are audited separately, below:
// neither carries a session, so the generic `after` hook would resolve no actor
// and write a row that records that SOMETHING happened to SOMEONE. The identity
// is available at both points, just not from a session — from the submitted
// address in one case and from the reset callback in the other.

/**
 * Audit one reset request, for a real account or not.
 *
 * The endpoint answers identically either way — deliberately, so it can't be
 * used to find out who has an account here — which means the audit log is the
 * only place the difference is recorded. The ATTEMPTED address is kept for the
 * same reason `auth.login.failed` keeps it (app/api/auth/[...all]/route.ts): a
 * run of these against one address, or one address against many, is the signal.
 *
 * `userId` stays null even for a known address: nothing about this request is
 * authenticated, and naming the account holder as the actor would put a claim
 * in the trail that the request never made. `entityId` says whose account was
 * targeted; that much is true.
 */
async function recordResetRequest(body: unknown, headers: Headers): Promise<void> {
  const email = (body as { email?: unknown } | null)?.email;
  if (typeof email !== "string") return;

  const user = await prisma.user
    .findUnique({ where: { email }, select: { id: true, name: true } })
    .catch(() => null);

  await recordAuthEvent({
    action: "auth.password.reset.request",
    entityType: "User",
    entityId: user?.id ?? null,
    userId: null,
    userEmail: email,
    userName: user?.name ?? null,
    ...clientFromHeaders(headers),
  });
}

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

    // An internal ERP where an admin creates the accounts: there is nobody to
    // verify an address TO, and a user locked out until they click a link an
    // admin typed for them is a support call, not a security control.
    requireEmailVerification: false,

    resetPasswordTokenExpiresIn: PASSWORD_RESET_TTL_SECONDS,

    // A password change ends every other session. Someone resetting a password
    // is either locked out or worried they have been compromised, and in the
    // second case leaving the attacker's session alive defeats the exercise.
    revokeSessionsOnPasswordReset: true,

    /**
     * Imported at CALL time, not at module load. lib/mail reads AppSettings via
     * modules/settings/service → lib/command → lib/rbac/session → back to this
     * file. A static import would close that cycle and leave one of the modules
     * half-initialized depending on who was imported first; a dynamic import
     * runs after everything is loaded, and this path is a mail send anyway.
     */
    sendResetPassword: async ({ user, url }) => {
      const { sendPasswordResetEmail } = await import("@/lib/mail/password-reset");
      await sendPasswordResetEmail({ user, url });
    },

    /**
     * Fires after the password is actually written, with the user in hand — the
     * only point in the reset flow where the subject is known, since the caller
     * has no session yet.
     */
    onPasswordReset: async ({ user }, request) => {
      await recordAuthEvent({
        action: "auth.password.reset",
        entityType: "User",
        entityId: user.id,
        userId: user.id,
        userEmail: user.email,
        userName: user.name,
        ...clientFromHeaders(request?.headers ?? new Headers()),
      });
    },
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
      if (ctx.path === "/request-password-reset") {
        await recordResetRequest(ctx.body, ctx.headers ?? new Headers());
        return;
      }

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
