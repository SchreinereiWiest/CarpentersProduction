import { randomUUID } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { s3Upload } from "../../infrastructure/storage/s3.js";
import { enqueueStorageDeletions } from "../../infrastructure/storage/storage-deletion.service.js";
import { checkedFormat } from "../purchasing/shop-attachments.js";
import { digest, UUID_PATTERN } from "./credentials.js";
import { invalidInput, missingResource, mutationConflict, ServiceError } from "./input.js";

export const MAX_ARTIFACT_BYTES = 5 * 1024 * 1024;
export const ARTIFACT_HEADER_BYTES = 37;
const TTL = 45 * 60_000;
const filenames = /\.(pdf|jpg|jpeg|png|gif|webp|step|stp|dxf|dwg|ifc|iges|igs|stl)$/i;
const mimeTypes = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif", "model/step",
  "application/dxf", "application/acad", "application/octet-stream", "model/iges", "model/stl"]);
const isName = name => filenames.test(name) && !/[\x00-\x1f\x7f/\\:]/.test(name) && !name.startsWith(".");
const ownership = context => ({
  actorId: context.actor.id, bindingId: context.bindingId, tokenId: context.token.id, runId: context.claims.run,
  serviceGrantVersion: context.service.grantVersion, tokenGrantVersion: context.token.grantVersion
});

const receipt = row => ({ id: row.id, status: row.status, expiresAt: row.expiresAt, ...(row.fileId && { fileId: row.fileId }) });
const validWindow = () => ({ expiresAt: { gt: new Date() } });

export function decodeArtifactBody(value) {
  if (!Buffer.isBuffer(value) || value.length <= ARTIFACT_HEADER_BYTES || value[36] !== 10) invalidInput();
  const id = value.subarray(0, 36).toString("utf8");
  if (!UUID_PATTERN.test(id)) invalidInput();
  return { id, bytes: value.subarray(ARTIFACT_HEADER_BYTES) };
}

async function artifactLock(db, tenant, id) {
  await db.$queryRaw`SELECT id FROM service_artifacts WHERE tenant_id = ${tenant}::uuid AND id = ${id}::uuid FOR UPDATE`;
}

export async function resolveArtifact(db, context, id, lock = false) {
  if (lock) await artifactLock(db, context.service.tenantId, id);
  const row = await db.serviceArtifact.findFirst({ where: { id, ...ownership(context), ...validWindow() } });
  if (!row) missingResource();
  return row;
}

export async function reserveArtifact(db, context, args) {
  const name = args.name.trim().normalize("NFC");
  if (!isName(name) || !mimeTypes.has(args.mimeType)) invalidInput();
  const bucketName = process.env.S3_BUCKET;
  if (!bucketName) throw new ServiceError(503, "ARTIFACT_STORAGE_UNAVAILABLE");
  if (!context.can("documents.artifacts.upload")) throw new ServiceError(403, "OPERATION_FORBIDDEN");
  const tenantId = context.service.tenantId;
  const lock = `artifact:${tenantId}:${args.id}`;
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
  const prior = await db.serviceArtifact.findFirst({ where: { id: args.id } });
  if (prior) {
    const row = await resolveArtifact(db, context, args.id);
    if (row.name !== name || row.sha256 !== args.sha256 || row.size !== args.size || row.mimeType !== args.mimeType) {
      mutationConflict("ARTIFACT_ID_CONFLICT");
    }
    return { artifact: receipt(row) };
  }
  const active = await db.serviceArtifact.count({ where: { tokenId: context.token.id, status: { in: ["reserved", "staged"] }, ...validWindow() } });
  if (active >= 12) throw new ServiceError(429, "RATE_LIMITED");
  const row = await db.serviceArtifact.create({
    data: { ...ownership(context), id: args.id, name, mimeType: args.mimeType, sha256: args.sha256, size: args.size,
      bucketName, objectKey: `tenants/${tenantId}/integration-artifacts/${randomUUID()}`, expiresAt: new Date(Date.now() + TTL) }
  });
  return { artifact: receipt(row) };
}

export async function uploadArtifact(db, context, body) {
  const { id, bytes } = decodeArtifactBody(body);
  const row = await resolveArtifact(db, context, id, true);
  if (bytes.length !== row.size || digest(bytes) !== row.sha256) mutationConflict("ARTIFACT_INTEGRITY");
  if (row.status !== "reserved") return { artifact: receipt(row) };
  let format;
  try {
    format = await checkedFormat({ buffer: bytes, mimetype: row.mimeType }, row.name);
  } catch (error) {
    if ([415, 413].includes(error.statusCode)) throw new ServiceError(error.statusCode, "ARTIFACT_TYPE_INVALID");
    throw error;
  }
  if (format.mimeType !== row.mimeType) throw new ServiceError(415, "ARTIFACT_TYPE_INVALID");
  try {
    await s3Upload.send(new PutObjectCommand({
      Bucket: row.bucketName, Key: row.objectKey, Body: bytes, ContentLength: bytes.length, ContentType: row.mimeType,
      ChecksumSHA256: Buffer.from(row.sha256, "hex").toString("base64")
    }), { abortSignal: AbortSignal.any([context.signal, AbortSignal.timeout(2400)]) });
  } catch {
    // The reserved row owns this exact key even on an unknown PUT outcome.
    // Retry with identical bytes or let the storage deletion queue reclaim it.
    throw new ServiceError(503, "ARTIFACT_STORAGE_UNAVAILABLE");
  }
  context.signal.throwIfAborted();
  const updated = await db.serviceArtifact.update({ where: { id }, data: { status: "staged" } });
  return { artifact: receipt(updated) };
}

export const artifactStatus = async (db, context, { id }) => ({ artifact: receipt(await resolveArtifact(db, context, id)) });

export async function adoptArtifact(db, context, row, fileAssignment) {
  const storage = await db.s3Object.create({
    data: { bucketName: row.bucketName, objectKey: row.objectKey, provider: "garage" }, select: { id: true }
  });
  const file = await db.file.create({
    data: {
      ...fileAssignment, storageObjectId: storage.id, fileName: row.name, mimeType: row.mimeType, fileSize: row.size,
      uploadedById: context.actor.id, status: "complete"
    }, select: { id: true }
  });
  await markArtifactConsumed(db, row, file.id);
  return file.id;
}

export async function markArtifactConsumed(db, row, fileId, reused = false) {
  if (row.status !== "staged") mutationConflict("ARTIFACT_NOT_STAGED");
  await db.serviceArtifact.update({ where: { id: row.id }, data: { status: reused ? "deduplicated" : "consumed", fileId } });
}

export async function pruneArtifacts(db, tenantId, now) {
  const candidates = await db.serviceArtifact.findMany({
    where: { expiresAt: { lte: now } }, select: { id: true }, orderBy: { expiresAt: "asc" }, take: 100
  });
  for (const { id } of candidates) {
    await artifactLock(db, tenantId, id);
    const row = await db.serviceArtifact.findFirst({ where: { id, expiresAt: { lte: now } } });
    if (!row) continue;
    if (row.status !== "consumed") await enqueueStorageDeletions(db, [row]);
    await db.serviceArtifact.delete({ where: { id } });
  }
  return candidates.length === 100;
}
