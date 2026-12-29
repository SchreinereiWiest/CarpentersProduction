import { GetObjectCommand } from "@aws-sdk/client-s3";
import { projectAccessWhere } from "../../middleware/resourceAuthorization.middleware.js";
import { s3Upload } from "../../infrastructure/storage/s3.js";
import { paperlessFetch } from "../paperless/paperless.service.js";
import { assignDocument, resolveAssignment } from "../paperless/paperless-assignment.service.js";
import { lockProjectFiles } from "../projects/project-file-versions.js";
import { checkVersion, target } from "./crm.js";
import { adoptArtifact, artifactStatus, markArtifactConsumed, reserveArtifact, resolveArtifact, uploadArtifact } from "./artifacts.js";
import { hasFeature, invalidInput, missingResource, mutationConflict, pageRows, ServiceError } from "./input.js";

const contentLimit = 64 * 1024;
const plainOrBinary = new Set(["text/plain", "application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif",
  "model/step", "model/iges", "model/stl", "application/dxf", "application/acad", "application/octet-stream"]);
const managed = context => context.actor.role !== "user" && hasFeature(context, "business-management");
const crm = context => context.actor.role !== "user" && hasFeature(context, "crm");
const shop = context => hasFeature(context, "shop") && context.actor.role !== "user";
const projectFilter = context => ({ is: { deletedAt: null, ...projectAccessWhere(context.actor) } });

function documentWhere(context, source) {
  const project = hasFeature(context, "work-preparation") ? [{ project: projectFilter(context) }] : [];
  const customer = crm(context) ? [{ projectId: null, customer: { is: { deletedAt: null } } }] : [];
  if (source === "paperless") {
    const management = managed(context) ? [{ projectId: null, customerId: null }] : [];
    return { status: { in: managed(context) ? ["linked", "inbox"] : ["linked"] }, OR: [...project, ...customer, ...management] };
  }
  const shopFile = shop(context) ? [{ category: "shop", shopAttachment: { isNot: null } }] : [];
  const management = managed(context) ? [{ category: "management-document" }] : [];
  return {
    deletedAt: null, mimeType: { in: [...plainOrBinary] },
    OR: [
      ...[...project, ...customer].map(item => ({ ...item, OR: [{ category: null }, { category: { notIn: ["shop", "management-document"] } }] })),
      ...shopFile, ...management
    ]
  };
}

const selectGarage = { id: true, fileName: true, originalName: true, mimeType: true, fileSize: true,
  uploadedAt: true, updatedAt: true, serverVersion: true, projectId: true, customerId: true, category: true };
const selectPaperless = { id: true, title: true, mimeType: true, documentType: true, receivedAt: true,
  updatedAt: true, status: true, projectId: true, customerId: true };

const model = (db, source) => source === "garage" ? db.file : db.paperlessDocument;
const metadata = (context, row, source) => ({
  id: row.id, source, title: (row.title || row.originalName || row.fileName).slice(0, 200),
  mimeType: row.mimeType, createdAt: row.uploadedAt ?? row.receivedAt, updatedAt: row.updatedAt,
  version: source === "garage" ? row.serverVersion : row.updatedAt, untrusted: true,
  ...(row.projectId && { projectId: row.projectId }),
  ...(row.customerId && context.can("customers.read.basic") && { customerId: row.customerId }),
  ...(source === "garage" ? { size: row.fileSize } : { type: row.documentType })
});

async function lookup(db, context, args, extra = {}) {
  const source = args.source;
  const row = await model(db, source).findFirst({
    where: { AND: [documentWhere(context, source), { id: args.id }] },
    select: { ...(source === "garage" ? selectGarage : selectPaperless), ...extra }
  });
  if (!row) missingResource();
  return row;
}

const timeWindow = (args, days) => {
  const from = new Date(args.from), to = new Date(args.to);
  if (!Number.isFinite(to - from) || to <= from || to - from > days * 86_400_000) invalidInput();
  return { gte: from, lt: to };
};

async function readMetadata(db, context, args) {
  if (args.id) {
    if (!args.source || Object.keys(args).length !== 2) invalidInput();
    return { document: metadata(context, await lookup(db, context, args), args.source) };
  }
  if ([args.projectId, args.customerId, args.articleId].filter(Boolean).length > 1 || (args.after && !args.source)) invalidInput();
  if (!args.projectId && !args.customerId && !args.articleId && !/[\p{L}\p{N}]{2}/u.test(args.search ?? "")) invalidInput();
  const window = timeWindow(args, 90);
  const items = [];
  for (const source of args.source ? [args.source] : ["garage", "paperless"]) {
    if (args.articleId && source !== "garage") continue;
    const dateField = source === "garage" ? "uploadedAt" : "receivedAt";
    const textFields = source === "garage" ? ["fileName", "originalName"] : ["title"];
    const where = { AND: [
      documentWhere(context, source), { [dateField]: window },
      ...(args.projectId ? [{ projectId: args.projectId }] : []),
      ...(args.customerId && crm(context) ? [{ customerId: args.customerId }] : args.customerId ? [{ id: { in: [] } }] : []),
      ...(args.articleId && shop(context) ? [{ shopAttachment: { is: { shopArticleId: args.articleId } } }]
        : args.articleId ? [{ id: { in: [] } }] : []),
      ...(args.search ? [{ OR: textFields.map(name => ({ [name]: { contains: args.search.trim(), mode: "insensitive" } })) }] : [])
    ] };
    const { rows, nextCursor } = await pageRows(model(db, source), where, source === "garage" ? selectGarage : selectPaperless,
      args, [{ [dateField]: "desc" }, { id: "desc" }]);
    items.push({ source, items: rows.map(row => metadata(context, row, source)), nextCursor });
  }
  return { sources: items };
}

export async function readBoundedStream(body, limit, signal) {
  if (!body?.[Symbol.asyncIterator]) throw new ServiceError(424, "DOCUMENT_SOURCE_UNAVAILABLE");
  const chunks = [];
  let size = 0;
  for await (const chunk of body) {
    signal?.throwIfAborted();
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) throw new ServiceError(413, "DOCUMENT_CONTENT_TOO_LARGE");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, size);
}

async function remoteDocument(db, context, row, suffix) {
  if (!Number.isSafeInteger(row.remoteDocumentId) || row.remoteDocumentId < 1) missingResource();
  return paperlessFetch(`documents/${row.remoteDocumentId}/${suffix}`, {
    database: db, timeoutMs: 1800, signal: context.signal, allowRedirect: false, redactError: true
  });
}

async function discardBody(body) {
  if (typeof body?.destroy === "function") body.destroy();
  else if (typeof body?.cancel === "function") await body.cancel().catch(() => {});
}

async function readContent(db, context, args) {
  const object = args.source === "garage" ? { storageObject: { select: { bucketName: true, objectKey: true } } } : { remoteDocumentId: true };
  const row = await lookup(db, context, args, object);
  if (row.fileSize > contentLimit) throw new ServiceError(413, "DOCUMENT_CONTENT_TOO_LARGE");
  try {
    let mimeType, body, length;
    if (args.source === "garage") {
      const response = await s3Upload.send(new GetObjectCommand({
        Bucket: row.storageObject.bucketName, Key: row.storageObject.objectKey
      }), { abortSignal: context.signal });
      ({ Body: body, ContentLength: length } = response);
      mimeType = row.mimeType;
    } else {
      const response = await remoteDocument(db, context, row, "preview/");
      body = response.body;
      mimeType = response.headers.get("content-type")?.split(";")[0];
      length = Number(response.headers.get("content-length"));
    }
    if (!plainOrBinary.has(mimeType) || length > contentLimit) {
      await discardBody(body);
      if (length > contentLimit) throw new ServiceError(413, "DOCUMENT_CONTENT_TOO_LARGE");
      throw new ServiceError(415, "DOCUMENT_TYPE_NOT_ALLOWED");
    }
    const bytes = await readBoundedStream(body, contentLimit, context.signal);
    const isText = mimeType === "text/plain";
    return { id: row.id, source: args.source, version: row.serverVersion ?? row.updatedAt, mimeType,
      encoding: isText ? "utf8" : "base64", content: bytes.toString(isText ? "utf8" : "base64"), untrusted: true };
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    throw new ServiceError(424, "DOCUMENT_SOURCE_UNAVAILABLE");
  }
}

async function readOcr(db, context, args) {
  if (args.source === "paperless") {
    const row = await lookup(db, context, args, { remoteDocumentId: true });
    try {
      const response = await remoteDocument(db, context, row, "");
      const { content } = JSON.parse((await readBoundedStream(response.body, 1024 * 1024, context.signal)).toString("utf8"));
      const offset = args.offset ?? 0;
      const limit = args.limit ?? 2500;
      const text = typeof content === "string" ? content.slice(offset, offset + limit) : null;
      return { id: row.id, version: row.updatedAt, text, nextOffset: text && content.length > offset + limit ? offset + limit : null, untrusted: true };
    } catch (error) {
      if (error instanceof ServiceError) throw error;
      throw new ServiceError(424, "DOCUMENT_SOURCE_UNAVAILABLE");
    }
  }
  const file = await lookup(db, context, args);
  if (!file.projectId || !hasFeature(context, "work-preparation")) missingResource();
  const scan = await db.measurementScan.findFirst({ where: { fileId: file.id, projectId: file.projectId },
    select: { id: true, status: true, updatedAt: true } });
  if (!scan) missingResource();
  const offset = args.offset ?? 0;
  if (offset > 1000) invalidInput();
  const items = await db.measurementScanItem.findMany({
    where: { scanId: scan.id }, orderBy: { id: "asc" }, skip: offset, take: 16,
    select: { id: true, label: true, rawText: true, predictedValue: true, acceptedValue: true, status: true, confidence: true, unit: true }
  });
  return { id: file.id, scanId: scan.id, status: scan.status, version: scan.updatedAt, untrusted: true,
    nextOffset: items.length > 15 ? offset + 15 : null,
    items: items.slice(0, 15).map(row => ({ ...row, label: row.label?.slice(0, 150), rawText: row.rawText?.slice(0, 240) })) };
}

async function mailExcerpt(db, context, { customerId, id, offset = 0 }) {
  const row = await db.communication.findFirst({
    where: { id, customerId, source: "imap", type: "email", deletedAt: null, customer: { is: { deletedAt: null } } },
    select: { id: true, subject: true, updatedAt: true }
  });
  if (!row) missingResource();
  const [excerpt] = await db.$queryRaw`
    SELECT substring(content from ${offset + 1} for 2001) AS text FROM communications
    WHERE tenant_id = ${context.service.tenantId}::uuid AND id = ${id}::uuid AND customer_id = ${customerId}::uuid
      AND source = 'imap' AND type = 'email' AND deleted_at IS NULL
  `;
  if (!excerpt) missingResource();
  return { id, title: row.subject?.slice(0, 150), version: row.updatedAt, text: excerpt.text.slice(0, 2000),
    nextOffset: excerpt.text.length > 2000 ? offset + 2000 : null, untrusted: true };
}

async function phoneHistory(db, _context, args) {
  const startedAt = timeWindow(args, 90);
  if (!await db.customer.findFirst({ where: { id: args.customerId, deletedAt: null }, select: { id: true } })) missingResource();
  const { rows, nextCursor } = await pageRows(db.phoneCall, { customerId: args.customerId, startedAt }, {
    id: true, communicationId: true, direction: true, status: true, startedAt: true, durationSeconds: true
  }, args, [{ startedAt: "desc" }, { id: "desc" }]);
  return { items: rows, nextCursor };
}

async function targetAssignment(db, context, args) {
  if (args.targetType === "customer" && !crm(context)) missingResource();
  if (args.targetType === "project" && !hasFeature(context, "work-preparation")) missingResource();
  const table = args.targetType === "project" ? db.project : db.customer;
  const row = await table.findFirst({
    where: { id: args.targetId, deletedAt: null, ...(args.targetType === "project" && projectAccessWhere(context.actor)) },
    select: { id: true, updatedAt: true }
  });
  if (!row) missingResource();
  return { data: await resolveAssignment(args, db), row: target(args.targetType, row) };
}

export async function planDocument(db, context, operation, args, { executing }) {
  if (operation === "documents.update") {
    const current = await lookup(db, context, { source: "paperless", id: args.id }, { remoteDocumentId: true });
    checkVersion(current, args.expectedVersion);
    const assignment = await targetAssignment(db, context, args);
    return {
      targets: [target("paperlessDocument", current), assignment.row],
      before: { projectId: current.projectId, customerId: current.customerId }, after: assignment.data,
      apply: async () => ({ id: (await assignDocument(current, assignment.data, context.actor, {
        database: db, where: { updatedAt: current.updatedAt }
      })).id, href: `/Documents?document=${current.id}` })
    };
  }
  const artifact = await resolveArtifact(db, context, args.artifactId, executing);
  if (artifact.status !== "staged") mutationConflict("ARTIFACT_NOT_STAGED");
  const targets = [target("artifact", artifact)];
  const after = { artifact: { name: artifact.name, mimeType: artifact.mimeType, size: artifact.size, sha256: artifact.sha256 } };
  if (operation === "shop.attachments.create") {
    const article = await db.shopArticle.findFirst({ where: { id: args.articleId }, select: { id: true, updatedAt: true, supplierId: true } });
    checkVersion(article, args.expectedVersion);
    targets.push(target("shopArticle", article));
    const key = `file:${artifact.sha256}`;
    return { targets, before: {}, after: { ...after, articleId: article.id }, apply: async () => {
      const lock = `attachment:${context.service.tenantId}:${article.id}:${key}`;
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
      const prior = await db.shopArticleAttachment.findFirst({ where: { shopArticleId: article.id, dedupeKey: key } });
      if (prior?.fileId) {
        await markArtifactConsumed(db, artifact, prior.fileId, true);
        return { id: prior.id };
      }
      const fileId = await adoptArtifact(db, context, artifact, { category: "shop" });
      const type = artifact.mimeType === "application/pdf" ? "pdf" : artifact.mimeType.startsWith("image/") ? "image" : "cad";
      const link = await db.shopArticleAttachment.create({ data: {
        shopArticleId: article.id, supplierId: article.supplierId, fileId, displayName: artifact.name, checksum: artifact.sha256, type, dedupeKey: key
      }, select: { id: true } });
      return { id: link.id };
    } };
  }
  const assignment = await targetAssignment(db, context, args);
  targets.push(assignment.row);
  return { targets, before: {}, after: { ...after, ...assignment.data }, apply: async () => {
    const { projectId, customerId } = assignment.data;
    if (projectId) await lockProjectFiles(db, projectId);
    const id = await adoptArtifact(db, context, artifact, { projectId, customerId, originalName: artifact.name });
    return { id, href: projectId ? `/Projects/Attachments/${projectId}` : `/Kontakte/info/${customerId}/dokumente` };
  } };
}

export const documentReads = {
  "documents.read.metadata": readMetadata,
  "documents.read.content": readContent,
  "documents.read.ocr": readOcr,
  "documents.artifacts.reserve": reserveArtifact,
  "documents.artifacts.status": artifactStatus,
  "documents.artifacts.upload": uploadArtifact,
  "crm.communications.read.email": mailExcerpt,
  "crm.communications.read.phone": phoneHistory
};
