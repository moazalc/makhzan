import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import {
  deleteSavedView,
  listSavedViews,
  openSavedView,
  saveView,
  SavedViewError,
} from "@/modules/reports/saved-views";
import { ForbiddenError } from "@/lib/rbac/enforce";

// ---------------------------------------------------------------------------
// Saved views — a name and a query string.
//
// This is small on purpose, and it is in batch one on purpose. The catalogue
// beyond the first three reports is unknown, and this is the instrument by
// which it gets discovered: a view somebody saves and names is a requirement
// stated in their own words, at the moment they wanted it, without a meeting.
// `useCount` and `lastUsedAt` separate what was ASKED for from what is actually
// opened, and the gap between those two is the most useful thing this phase can
// learn.
//
// It is this cheap only because a report's entire state lives in the URL. There
// is no serialisation format of its own, so there is nothing to migrate when a
// report gains a parameter: an old view re-parses under the current schema and
// any dropped key falls back to its default.
// ---------------------------------------------------------------------------

describe("saving a view", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("stores a name and the query string, and nothing else", async () => {
    const view = await saveView({
      reportKey: "sales-margin",
      name: "Profit last month by customer",
      query: "period=last-month&by=party",
    });

    expect(view.name).toBe("Profit last month by customer");
    expect(view.query).toBe("period=last-month&by=party");
    expect(view.useCount).toBe(0);
    expect(view.lastUsedAt).toBeNull();
  });

  it("refuses a view pointing at a report that does not exist", async () => {
    // Otherwise a typo produces a card on the hub that 404s when pressed.
    await expect(
      saveView({ reportKey: "profit-and-loss", name: "P&L", query: "" }),
    ).rejects.toThrow(SavedViewError);
  });

  it("refuses an empty name", async () => {
    await expect(
      saveView({ reportKey: "sales-margin", name: "   ", query: "" }),
    ).rejects.toThrow(SavedViewError);
  });

  it("strips a leading ? so the stored query is always in one shape", async () => {
    // The address bar gives you "?a=b"; URLSearchParams gives you "a=b". Storing
    // both spellings makes two identical views look like different ones.
    const view = await saveView({
      reportKey: "sales-margin",
      name: "March",
      query: "?period=custom&from=2026-03-01",
    });
    expect(view.query).toBe("period=custom&from=2026-03-01");
  });

  it("writes an audit row, because saving a view is a write", async () => {
    // Reports themselves write nothing — an audit row per view would dwarf
    // every other row in the table. Creating a saved view is different: it is
    // a durable thing somebody else will see on the hub.
    await saveView({ reportKey: "sales-margin", name: "Mine", query: "" });
    const rows = await prisma.auditLog.findMany({ where: { entityType: "SavedReportView" } });
    expect(rows).toHaveLength(1);
    expect(rows[0].action).toBe("report-view.create");
  });
});

describe("listing views", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("returns the views for one report, most used first", async () => {
    await saveView({ reportKey: "sales-margin", name: "Rarely", query: "a=1" });
    const often = await saveView({ reportKey: "sales-margin", name: "Often", query: "a=2" });
    await openSavedView(often.id);
    await openSavedView(often.id);

    const views = await listSavedViews("sales-margin");
    expect(views.map((v) => v.name)).toEqual(["Often", "Rarely"]);
    expect(views[0].useCount).toBe(2);
  });

  it("returns nothing for a report with no saved views", async () => {
    expect(await listSavedViews("sales-margin")).toHaveLength(0);
  });
});

describe("opening a view", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("counts the open and stamps when it happened", async () => {
    // The whole point: what somebody asked for and what they actually open are
    // different lists, and only the second one is a roadmap.
    const view = await saveView({ reportKey: "sales-margin", name: "Mine", query: "a=1" });

    const opened = await openSavedView(view.id);
    expect(opened?.useCount).toBe(1);
    expect(opened?.lastUsedAt).toBeInstanceOf(Date);
    expect(opened?.query).toBe("a=1");
  });

  it("does not write an audit row for an open", async () => {
    // Opening a view is a READ. One audit row per view would dwarf every other
    // row in the table, which is the same reason reports write none.
    const view = await saveView({ reportKey: "sales-margin", name: "Mine", query: "a=1" });
    await openSavedView(view.id);

    const rows = await prisma.auditLog.findMany({ where: { entityType: "SavedReportView" } });
    expect(rows).toHaveLength(1); // the create, and only the create
  });

  it("returns null for a view that has been deleted", async () => {
    const view = await saveView({ reportKey: "sales-margin", name: "Mine", query: "a=1" });
    await deleteSavedView(view.id);
    expect(await openSavedView(view.id)).toBeNull();
  });
});

describe("saved views are gated by the report they belong to", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("refuses to save a view for a report the viewer cannot open", async () => {
    // A saved view must never be a way to reach numbers the reports themselves
    // would refuse. It inherits its report's permissions exactly.
    await asUser(["reports:read"]);
    await expect(
      saveView({ reportKey: "sales-margin", name: "Sneaky", query: "" }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("hides views for a report the viewer cannot open", async () => {
    await asSuperAdmin();
    await saveView({ reportKey: "sales-margin", name: "Mine", query: "" });

    await asUser(["reports:read"]);
    expect(await listSavedViews("sales-margin")).toHaveLength(0);
  });

  it("shows them to a viewer who holds every permission the report needs", async () => {
    await asSuperAdmin();
    await saveView({ reportKey: "sales-margin", name: "Mine", query: "" });

    await asUser(["reports:read", "reports:sales", "invoices:read"]);
    expect(await listSavedViews("sales-margin")).toHaveLength(1);
  });
});
