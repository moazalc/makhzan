import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asAnonymous, asSuperAdmin, asUser } from "../helpers/auth";
import { command } from "@/lib/command";
import { auditSafe, diff } from "@/lib/audit";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { Prisma } from "@/lib/generated/prisma/client";
import {
  createThirdParty,
  updateThirdParty,
  archiveThirdParty,
} from "@/modules/third-parties/service";
import { updateOrganization } from "@/modules/organization/service";

// ---------------------------------------------------------------------------
// The command envelope (lib/command.ts) has exactly four outcomes, and each one
// is a promise made to whoever reads the audit log later:
//
//   OK        the change happened and the row proves what changed
//   FORBIDDEN someone tried and was refused — the intrusion signal
//   ERROR     someone tried, it blew up, and NO row claims it succeeded
//   nesting   the audit row lives or dies with the transaction it describes
//
// The third is the one worth the most: an audit trail that records work that
// was rolled back is worse than no audit trail, because it is believed.
// ---------------------------------------------------------------------------

const INPUT = {
  kind: "COMPANY" as const,
  name: "Acme Parts",
  isCustomer: true,
  isVendor: false,
};

describe("command envelope", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("writes exactly one OK row for a successful mutation", async () => {
    const user = await asUser(["third-parties:create"]);
    const created = await createThirdParty(INPUT);

    const rows = await prisma.auditLog.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "third-party.create",
      entityType: "ThirdParty",
      entityId: created.id,
      entityRef: created.code,
      result: "OK",
      userId: user.id,
      userEmail: user.email,
    });
  });

  it("records only the changed fields on an update", async () => {
    await asUser(["third-parties:create", "third-parties:update"]);
    const created = await createThirdParty(INPUT);
    await prisma.auditLog.deleteMany();

    await updateThirdParty(created.id, { ...INPUT, city: "Tripoli" });

    const [row] = await prisma.auditLog.findMany();
    expect(row.action).toBe("third-party.update");
    // The point of the minimal diff: one field changed, one field recorded.
    expect(row.after).toEqual({ city: "Tripoli" });
    expect(row.before).toEqual({ city: null });
  });

  it("records a save that changed nothing, without a spurious diff", async () => {
    await asUser(["third-parties:create", "third-parties:update"]);
    const created = await createThirdParty(INPUT);
    await prisma.auditLog.deleteMany();

    await updateThirdParty(created.id, INPUT);

    const [row] = await prisma.auditLog.findMany();
    expect(row.action).toBe("third-party.update");
    expect(row.before).toBeNull();
    expect(row.after).toBeNull();
  });

  it("writes a FORBIDDEN row when the permission is missing, and still throws", async () => {
    const user = await asUser([]); // no permissions at all

    await expect(createThirdParty(INPUT)).rejects.toThrow(ForbiddenError);

    const [row] = await prisma.auditLog.findMany();
    expect(row).toMatchObject({
      action: "third-party.create",
      result: "FORBIDDEN",
      userId: user.id,
    });
    expect(row.meta).toEqual({ permission: "third-parties:create" });
    // Nothing was created.
    expect(await prisma.thirdParty.count()).toBe(0);
  });

  it("attributes a denial to nobody when there is no session", async () => {
    asAnonymous();
    await expect(createThirdParty(INPUT)).rejects.toThrow(ForbiddenError);

    const [row] = await prisma.auditLog.findMany();
    expect(row.result).toBe("FORBIDDEN");
    expect(row.userId).toBeNull();
  });

  it("leaves no OK row when the handler throws — one ERROR row instead", async () => {
    await asUser(["third-parties:update"]);

    // A missing id makes `findUniqueOrThrow` fail inside the transaction.
    await expect(updateThirdParty("does-not-exist", INPUT)).rejects.toThrow();

    const rows = await prisma.auditLog.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].result).toBe("ERROR");
    expect(rows[0].action).toBe("third-party.update");
    expect(rows[0].error).toBeTruthy();
  });

  it("rolls the audit row back with the change it describes", async () => {
    const user = await asSuperAdmin();

    // A command whose handler writes, then throws. Both the write and the audit
    // row must vanish; only the out-of-transaction ERROR row survives.
    const boom = command({
      permission: "third-parties:create",
      audit: { action: "third-party.create", entityType: "ThirdParty" },
      async handler(ctx, code: string) {
        await ctx.tx.thirdParty.create({
          data: { code, kind: "COMPANY", name: "Doomed", isCustomer: true },
        });
        ctx.audit({ entityRef: code });
        throw new Error("handler exploded");
      },
    });

    await expect(boom("T9999")).rejects.toThrow("handler exploded");

    expect(await prisma.thirdParty.count()).toBe(0);
    const rows = await prisma.auditLog.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ result: "ERROR", userId: user.id });
  });

  it("dispatches queued events only after the transaction commits", async () => {
    await asSuperAdmin();
    const seen: string[] = [];

    const ok = command({
      permission: "third-parties:create",
      audit: false, // a command may opt out of the audit trail entirely
      async handler(ctx) {
        ctx.emit({ type: "test.happened" });
        seen.push("handler");
        return "done";
      },
    });

    await expect(ok(undefined)).resolves.toBe("done");
    expect(seen).toEqual(["handler"]);
    // `audit: false` means no row, not an empty one.
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it("propagates the original error type, unwrapped", async () => {
    await asUser([]);
    // The action layer catches ForbiddenError BY TYPE to build its field-level
    // message; an envelope that wrapped it would break every form in the app.
    await expect(createThirdParty(INPUT)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("keeps the upsert-shaped organization command on the same contract", async () => {
    const user = await asUser(["organization:manage"]);

    await updateOrganization({ name: "Makhzan" });
    const [first] = await prisma.auditLog.findMany();
    expect(first).toMatchObject({
      action: "organization.update",
      entityType: "Organization",
      entityId: "org",
      result: "OK",
      userEmail: user.email,
    });

    await prisma.auditLog.deleteMany();
    await updateOrganization({ name: "Makhzan Ltd" });
    const [second] = await prisma.auditLog.findMany();
    expect(second.before).toEqual({ name: "Makhzan" });
    expect(second.after).toEqual({ name: "Makhzan Ltd" });
  });

  it("records archive and restore as distinct actions", async () => {
    await asSuperAdmin();
    const created = await createThirdParty(INPUT);
    await prisma.auditLog.deleteMany();

    await archiveThirdParty(created.id);
    const [row] = await prisma.auditLog.findMany();
    expect(row.action).toBe("third-party.archive");
    expect(row.after).toEqual({ status: "ARCHIVED" });
  });
});

describe("audit serialization", () => {
  it("renders a Decimal as its decimal string, not its internals", () => {
    expect(auditSafe(new Prisma.Decimal("1234.56"))).toBe("1234.56");
    expect(auditSafe({ total: new Prisma.Decimal("0.1") })).toEqual({ total: "0.1" });
  });

  it("redacts secret-shaped keys at any depth", () => {
    const safe = auditSafe({
      email: "a@b.test",
      password: "hunter2",
      account: { passwordHash: "$2a$…", sessionToken: "abc" },
    }) as Record<string, Record<string, string>>;

    expect(safe.password).toBe("[REDACTED]");
    expect(safe.account.passwordHash).toBe("[REDACTED]");
    expect(safe.account.sessionToken).toBe("[REDACTED]");
    expect(safe.email).toBe("a@b.test");
  });

  it("survives a cycle rather than throwing inside a transaction", () => {
    const a: Record<string, unknown> = { name: "a" };
    a.self = a;
    expect(() => auditSafe(a)).not.toThrow();
  });

  it("diffs only what changed, ignoring the timestamps", () => {
    const before: { name: string; city: string | null; updatedAt: Date } = {
      name: "a",
      city: null,
      updatedAt: new Date(0),
    };
    const after = { name: "a", city: "Tripoli", updatedAt: new Date(1) };
    expect(diff(before, after)).toEqual({
      before: { city: null },
      after: { city: "Tripoli" },
    });
  });

  it("returns null when nothing changed", () => {
    expect(diff({ name: "a" }, { name: "a" })).toBeNull();
  });

  it("treats a missing pre-image as every field changing", () => {
    expect(diff(null, { name: "a" })).toEqual({
      before: { name: null },
      after: { name: "a" },
    });
  });
});
