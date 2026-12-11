import { getTenantId } from "../../infrastructure/database/tenant-context.js";
import { enqueueStorageDeletions } from "../../infrastructure/storage/storage-deletion.service.js";

export function lockProjectFiles(db, projectId) {
  const key = `project-files:${getTenantId()}:${projectId}`;
  return db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

export const unusedProjectObject = {
  files: { none: {} },
  projectStorage: { none: {} },
  preflightFiles: { none: {} }
};

export async function collectUnusedProjectObjects(db, ids) {
  if (!ids.length) return [];
  const objects = await db.s3Object.findMany({
    where: { id: { in: ids }, ...unusedProjectObject },
    select: { id: true, bucketName: true, objectKey: true }
  });
  if (!objects.length) return [];
  const removed = [];
  for (const object of objects) {
    const { count } = await db.s3Object.deleteMany({ where: { id: object.id, ...unusedProjectObject } });
    if (count) removed.push(object);
  }
  await enqueueStorageDeletions(db, removed);
  return removed;
}

export function rememberDeletedFileVersion(db, file) {
  return db.projectPreflightFile.updateMany({
    where: { fileId: file.id, lastFileVersion: { lt: file.serverVersion } },
    data: { lastFileVersion: file.serverVersion }
  });
}
