import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { RELEASES, unseenReleases, visibleReleases, type Release } from "@/lib/releases";
import { getWhatsNew, markWhatsNewSeen } from "@/modules/whats-new/service";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";

// ---------------------------------------------------------------------------
// What's new: who is told about an update, and what they are shown.
// ---------------------------------------------------------------------------

const label = (en: string) => ({ en, ar: en });
const release = (id: string, date: string, items: Release["items"] = [{ kind: "new", text: label(id) }]): Release => ({
  id,
  version: id,
  date,
  title: label(id),
  items,
});
// Newest first, as in lib/releases.ts.
const LIST = [release("c", "2026-09-20"), release("b", "2026-09-10"), release("a", "2026-09-01")];
const everything = () => true;
const oldUser = { lastSeenReleaseId: null, createdAt: new Date("2026-01-01") };

describe("unseenReleases", () => {
  it("is everything newer than the last one seen", () => {
    expect(unseenReleases({ ...oldUser, lastSeenReleaseId: "b" }, everything, LIST).map((r) => r.id)).toEqual(["c"]);
    expect(unseenReleases({ ...oldUser, lastSeenReleaseId: "c" }, everything, LIST)).toEqual([]);
  });

  it("is everything for someone who has never looked", () => {
    expect(unseenReleases(oldUser, everything, LIST).map((r) => r.id)).toEqual(["c", "b", "a"]);
  });

  it("never announces an update from before the account existed", () => {
    const newcomer = { lastSeenReleaseId: null, createdAt: new Date("2026-09-15T09:00:00Z") };
    expect(unseenReleases(newcomer, everything, LIST).map((r) => r.id)).toEqual(["c"]);
  });

  it("skips an update with nothing in it for this reader", () => {
    const list = [
      release("pay", "2026-09-20", [{ kind: "new", text: label("payroll"), permission: "salaries:manage" }]),
      release("mixed", "2026-09-10", [
        { kind: "new", text: label("payroll"), permission: "salaries:manage" },
        { kind: "fixed", text: label("for all") },
      ]),
    ];
    const counter = (key: string) => key === "invoices:read";
    const seen = unseenReleases(oldUser, counter, list);
    expect(seen.map((r) => r.id)).toEqual(["mixed"]);
    expect(seen[0].items.map((i) => i.text.en)).toEqual(["for all"]);
    expect(visibleReleases(everything, list)[0].items).toHaveLength(1);
  });
});

describe("the real list", () => {
  it("is newest first, with unique ids and both languages filled in", () => {
    const ids = RELEASES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    const dates = RELEASES.map((r) => r.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    for (const r of RELEASES) {
      expect(r.title.en && r.title.ar).toBeTruthy();
      for (const item of r.items) expect(item.text.en && item.text.ar).toBeTruthy();
    }
  });

  it("numbers each update once, and the newest is the version in package.json", async () => {
    const versions = RELEASES.map((r) => r.version);
    expect(new Set(versions).size).toBe(versions.length);
    const pkg = (await import("../../package.json")).default as { version: string };
    expect(RELEASES[0].version).toBe(pkg.version);
  });

  it("has the page's words in both languages", () => {
    expect(Object.keys(ar.whatsNew).sort()).toEqual(Object.keys(en.whatsNew).sort());
  });
});

describe("getWhatsNew / markWhatsNewSeen", () => {
  beforeEach(async () => {
    await resetDb();
  });

  async function backdate(id: string) {
    await prisma.user.update({ where: { id }, data: { createdAt: new Date("2025-01-01") } });
  }

  it("tells an existing user once, then not again after they have seen it", async () => {
    const me = await asSuperAdmin();
    await backdate(me.id);
    expect((await getWhatsNew()).unseen.length).toBeGreaterThan(0);

    await markWhatsNewSeen();
    expect((await getWhatsNew()).unseen).toEqual([]);
    // The page still lists everything.
    expect((await getWhatsNew()).releases.length).toBe(RELEASES.length);
  });

  it("shows a reader only the items they can open", async () => {
    const me = await asUser(["invoices:read"]);
    await backdate(me.id);
    const items = (await getWhatsNew()).releases.flatMap((r) => r.items);
    expect(items.every((i) => !i.permission || i.permission === "invoices:read")).toBe(true);
    expect(items.some((i) => i.permission === "banking:read")).toBe(false);
  });
});
