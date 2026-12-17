import assert from "node:assert/strict";
import test from "node:test";
import { EXPORT_ORPHAN_GRACE_MS, shouldRemoveOrphanExport } from "./export-retention.js";

test("keeps recent orphan files during the worker write/commit window", () => {
  const now = 2_000_000_000_000;
  assert.equal(shouldRemoveOrphanExport("job.xlsx", now - EXPORT_ORPHAN_GRACE_MS + 1, now, new Set()), false);
});

test("keeps files owned by active or unexpired export jobs", () => {
  const now = 2_000_000_000_000;
  assert.equal(shouldRemoveOrphanExport("job.xlsx", now - EXPORT_ORPHAN_GRACE_MS * 2, now, new Set(["job.xlsx"])), false);
});

test("removes only old untracked XLSX files", () => {
  const now = 2_000_000_000_000;
  assert.equal(shouldRemoveOrphanExport("orphan.xlsx", now - EXPORT_ORPHAN_GRACE_MS, now, new Set()), true);
  assert.equal(shouldRemoveOrphanExport("notes.txt", now - EXPORT_ORPHAN_GRACE_MS * 2, now, new Set()), false);
  assert.equal(shouldRemoveOrphanExport("future.xlsx", now + 1000, now, new Set()), false);
});
