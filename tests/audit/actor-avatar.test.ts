import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { listAuditLogs, getEntityAudit } from "@/modules/audit/service";

// ---------------------------------------------------------------------------
// The audit trail's actor: a FROZEN name beside a LIVE face.
//
// The name is denormalized because it is evidence — "who did this, as they were
// known at the time" is part of the record. The avatar is joined live because a
// face is not evidence, it is a lookup aid for a human scanning a list, and
// snapshotting a storage path into a history row would dangle it the moment the
// user replaced their picture (nothing sweeps column-held files).
//
// The degradation path is the thing most likely to be broken by a later
// refactor, so it is the thing this file mostly tests: `userId` is SetNull, so
// a deleted actor's rows must still render their snapshot name and must not
// throw on the missing join.
// ---------------------------------------------------------------------------

const PARAMS = { page: 1, pageSize: 25, q: "", sort: null } as const;

async function writeRow(actor: { id: string; name: string; email: string } | null) {
  await prisma.auditLog.create({
    data: {
      action: "user.update",
      entityType: "User",
      entityId: "some-entity",
      userId: actor?.id ?? null,
      userName: actor?.name ?? null,
      userEmail: actor?.email ?? null,
    },
  });
}

describe("audit actor avatar", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("joins the actor's current picture beside the frozen name", async () => {
    const actor = await asSuperAdmin({
      name: "Salem",
      imagePath: "avatar/2026/08/salem.png",
    });
    await writeRow(actor);

    const { rows } = await listAuditLogs({ ...PARAMS });

    expect(rows[0]).toMatchObject({
      userName: "Salem",
      userImagePath: "avatar/2026/08/salem.png",
    });
  });

  it("shows today's picture next to the name recorded back then", async () => {
    const actor = await asSuperAdmin({ name: "Salem", imagePath: "avatar/old.png" });
    await writeRow(actor);

    // The user is renamed and re-photographed after the row was written.
    await prisma.user.update({
      where: { id: actor.id },
      data: { name: "Salem Ali", imagePath: "avatar/new.png" },
    });

    const { rows } = await listAuditLogs({ ...PARAMS });

    // The name the record asserts is untouched; only the face moved on.
    expect(rows[0].userName).toBe("Salem");
    expect(rows[0].userImagePath).toBe("avatar/new.png");
  });

  it("still renders a row whose user has been deleted", async () => {
    const actor = await asSuperAdmin({ name: "Salem", imagePath: "avatar/salem.png" });
    await writeRow(actor);
    // Somebody else has to be reading, since the actor is about to be gone.
    await asSuperAdmin();

    // SetNull: deleting the account never deletes the history it produced.
    await prisma.user.delete({ where: { id: actor.id } });

    const { rows } = await listAuditLogs({ ...PARAMS });

    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBeNull();
    // The snapshot survives and carries the initials fallback.
    expect(rows[0].userName).toBe("Salem");
    expect(rows[0].userImagePath).toBeNull();
  });

  it("handles a row with no actor at all", async () => {
    await asSuperAdmin();
    // A failed sign-in against an address that is not a user.
    await writeRow(null);

    const { rows } = await listAuditLogs({ ...PARAMS });

    expect(rows[0].userId).toBeNull();
    expect(rows[0].userName).toBeNull();
    expect(rows[0].userImagePath).toBeNull();
  });

  it("joins the same way on the per-entity Activity card", async () => {
    const actor = await asSuperAdmin({ imagePath: "avatar/salem.png" });
    await writeRow(actor);

    const rows = await getEntityAudit("User", "some-entity");

    expect(rows[0].userImagePath).toBe("avatar/salem.png");
  });

  it("is readable by anyone holding audit:read, avatar or not", async () => {
    const actor = await asSuperAdmin({ imagePath: "avatar/salem.png" });
    await writeRow(actor);
    await asUser(["audit:read"]);

    const { rows } = await listAuditLogs({ ...PARAMS });
    expect(rows[0].userImagePath).toBe("avatar/salem.png");
  });
});
