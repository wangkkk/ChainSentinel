export const EXPORT_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Only remove old XLSX files that are not owned by an active or unexpired job.
 * The grace period protects files being written and files left behind by a
 * worker that has not yet committed its final database status.
 */
export function shouldRemoveOrphanExport(
  fileName: string,
  modifiedAtMs: number,
  nowMs: number,
  retainedFiles: ReadonlySet<string>
): boolean {
  return fileName.endsWith(".xlsx") &&
    !retainedFiles.has(fileName) &&
    nowMs - modifiedAtMs >= EXPORT_ORPHAN_GRACE_MS;
}
