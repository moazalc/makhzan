import { describe, expect, it } from "vitest";
import { reconcile } from "../../prisma/storage-sweep";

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
