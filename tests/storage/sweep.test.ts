import { describe, expect, it } from "vitest";
import { expired, reconcile } from "../../prisma/storage-sweep";

// ---------------------------------------------------------------------------
// The orphan sweep decides which files on disk nothing points at, and
// `--delete` acts on that answer. One rule carries all the risk: an attachment
// row can reference TWO files, and a sweep that only knew about `path` would
// classify every thumbnail as unreferenced and delete them all on the next run.
// ---------------------------------------------------------------------------

describe("storage sweep reconciliation", () => {
  it("treats a thumbnail as referenced by its row", () => {
    const { filesWithoutRow } = reconcile(
      ["attachment/2026/08/a.jpg", "thumb/2026/08/a-small.jpg"],
      [{ path: "attachment/2026/08/a.jpg", thumbPath: "thumb/2026/08/a-small.jpg" }],
    );

    expect(filesWithoutRow).toEqual([]);
  });

  it("still collects a thumbnail nothing points at", () => {
    // A rollback that lost its cleanup leaves exactly this.
    const { filesWithoutRow } = reconcile(
      ["attachment/2026/08/a.jpg", "thumb/2026/08/stray.jpg"],
      [{ path: "attachment/2026/08/a.jpg", thumbPath: null }],
    );

    expect(filesWithoutRow).toEqual(["thumb/2026/08/stray.jpg"]);
  });

  it("does not call a row broken just because its thumbnail is gone", () => {
    // Readers fall back to the full-size file, so this is not a broken
    // download and must not be reported as one needing a restore.
    const { rowsWithoutFile } = reconcile(
      ["attachment/2026/08/a.jpg"],
      [{ path: "attachment/2026/08/a.jpg", thumbPath: "thumb/2026/08/gone.jpg" }],
    );

    expect(rowsWithoutFile).toEqual([]);
  });

  it("reports a row whose original is missing", () => {
    const row = { path: "attachment/2026/08/gone.jpg", thumbPath: null };
    const { rowsWithoutFile } = reconcile([], [row]);

    expect(rowsWithoutFile).toEqual([row]);
  });
});

// ---------------------------------------------------------------------------
// Import uploads are swept on a different rule, and they have to be: nothing in
// the database points at one (the wizard is stateless and re-reads the file by
// path at every step), so by reachability every one of them is an orphan —
// including the file somebody is halfway through mapping in another tab. Age is
// the only thing that separates those two.
// ---------------------------------------------------------------------------

describe("import uploads, swept by age", () => {
  const now = new Date("2026-08-27T12:00:00Z");
  const ago = (hours: number) =>
    new Date(now.getTime() - hours * 60 * 60 * 1000);

  it("leaves a file somebody could still be working on", () => {
    const files = [
      { path: "import/2026/08/fresh.xlsx", modified: ago(0.5) },
      { path: "import/2026/08/lunch.xlsx", modified: ago(6) },
    ];
    expect(expired(files, now)).toEqual([]);
  });

  it("collects one past its day", () => {
    const stale = { path: "import/2026/08/yesterday.xlsx", modified: ago(25) };
    const files = [{ path: "import/2026/08/fresh.csv", modified: ago(1) }, stale];

    expect(expired(files, now)).toEqual([stale]);
  });

  it("expires exactly at the boundary rather than a millisecond later", () => {
    const files = [{ path: "import/2026/08/edge.xlsx", modified: ago(24) }];
    expect(expired(files, now)).toHaveLength(1);
  });
});
