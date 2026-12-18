import { createHash } from "node:crypto";

import prisma from "../../infrastructure/database/prisma.js";
import { assignDocument, resolveAssignment } from "./paperless-assignment.service.js";
import {
  getPaperlessConfiguration, PaperlessError, paperlessJson, upsertPaperlessDocument
} from "./paperless.service.js";
import { inspectPaperlessUpload, isSupportedPaperlessUpload, requestPaperlessUpload, safeUploadName } from "./paperless-upload.service.js";

export const PAPERLESS_UPLOAD_UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

const rejectedUploadStatuses = new Set([400, 413, 415, 422]);
const activeStatuses = ["submitting", "submission_unknown", "processing", "assignment_pending"];
const processingStatuses = ["processing", "assignment_pending"];
const leaseMs = 3 * 60_000;
const submissionUnknown = "Paperless hat den Eingang nicht bestätigt. Bitte prüfen, ob die Datei bereits in Paperless liegt.";
const knownSubmissionFailures = new Set([
  "PAPERLESS_AUTH_FAILED", "PAPERLESS_PERMISSION_DENIED", "PAPERLESS_TOKEN_MISSING",
  "PAPERLESS_DISABLED", "PAPERLESS_DOCUMENT_NOT_FOUND"
]);

export async function checkCustomerPaperlessAvailability() {
  const configuration = await getPaperlessConfiguration();
  await paperlessJson("documents/?page_size=1", { configuration, timeoutMs: 5_000 });
  return configuration;
}

async function resolveCustomerAssignment(database, customerId, projectId) {
  const assignment = await resolveAssignment(projectId
    ? { targetType: "project", targetId: projectId }
    : { targetType: "customer", targetId: customerId }, database);
  if (assignment.customerId !== customerId) {
    throw new PaperlessError("Das Projekt gehört nicht zu diesem Kunden.", 400, "PAPERLESS_CUSTOMER_PROJECT_INVALID");
  }
  if (projectId) await resolveAssignment({ targetType: "customer", targetId: customerId }, database);
  return assignment;
}

export function presentCustomerPaperlessUpload(upload) {
  return {
    id: upload.id,
    fileName: upload.fileName,
    status: upload.status,
    documentId: upload.documentId,
    error: upload.error,
    createdAt: upload.createdAt
  };
}

export async function listCustomerPaperlessUploads(customerId) {
  const [unresolved, linked] = await Promise.all([
    prisma.paperlessCustomerUpload.findMany({
      where: { customerId, status: { not: "linked" } },
      orderBy: { createdAt: "desc" },
      take: 100
    }),
    prisma.paperlessCustomerUpload.findMany({
      where: { customerId, status: "linked", updatedAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) } },
      orderBy: { updatedAt: "desc" },
      take: 20
    })
  ]);
  return [...unresolved, ...linked].map(presentCustomerPaperlessUpload);
}

export async function submitCustomerPaperlessUpload(file, actor, customerId, body) {
  if (!isSupportedPaperlessUpload(file)) {
    throw new PaperlessError("Bitte eine gültige PDF- oder JPEG-Datei auswählen.", 415, "PAPERLESS_UPLOAD_TYPE_INVALID");
  }

  const requestId = typeof body.requestId === "string" ? body.requestId.toLowerCase() : "";
  const projectId = typeof body.projectId === "string" ? body.projectId.toLowerCase() || null : body.projectId ?? null;
  if (!PAPERLESS_UPLOAD_UUID.test(requestId)
    || (projectId !== null && (typeof projectId !== "string" || !PAPERLESS_UPLOAD_UUID.test(projectId)))) {
    throw new PaperlessError("Ungültige Upload- oder Projekt-ID.", 400, "PAPERLESS_CUSTOMER_UPLOAD_INVALID");
  }
  if (body.title !== undefined && (typeof body.title !== "string" || body.title.trim().length > 240 || body.title.includes("\u0000"))) {
    throw new PaperlessError("Der Anzeigename darf höchstens 240 Zeichen enthalten.", 400, "PAPERLESS_UPLOAD_TITLE_INVALID");
  }
  await resolveCustomerAssignment(prisma, customerId, projectId);

  const checksum = createHash("sha256").update(file.buffer).digest("hex");
  const findExisting = () => prisma.paperlessCustomerUpload.findFirst({
    where: { OR: [{ requestId }, { checksum, customerId, status: { in: activeStatuses } }] }
  });
  const existingUpload = existing => {
    if (existing.customerId !== customerId || existing.checksum !== checksum || existing.projectId !== projectId) {
      throw new PaperlessError("Für diese Datei läuft bereits ein Upload mit einer anderen Zuordnung.", 409, "PAPERLESS_CUSTOMER_UPLOAD_CONFLICT");
    }
    return existing;
  };
  const existing = await findExisting();
  if (existing) return existingUpload(existing);

  const configuration = await checkCustomerPaperlessAvailability();
  let upload;
  try {
    upload = await prisma.paperlessCustomerUpload.create({
      data: {
        requestId, customerId, projectId, checksum, actorId: actor.id,
        fileName: safeUploadName(file.originalname),
        integrationUrl: configuration.baseUrl,
        nextAttemptAt: new Date(Date.now() + leaseMs)
      }
    });
  } catch (error) {
    const concurrent = error.code === "P2002" && await findExisting();
    if (concurrent) return existingUpload(concurrent);
    throw error;
  }

  let taskId;
  try {
    taskId = await requestPaperlessUpload(file, { configuration, title: body.title?.trim() });
  } catch (error) {
    const rejected = knownSubmissionFailures.has(error.code) || rejectedUploadStatuses.has(error.remoteStatus);
    return prisma.paperlessCustomerUpload.update({
      where: { id: upload.id },
      data: { status: rejected ? "failed" : "submission_unknown", error: rejected ? error.message : submissionUnknown }
    });
  }

  const processing = await prisma.paperlessCustomerUpload.update({
    where: { id: upload.id },
    data: { taskId, status: "processing", nextAttemptAt: new Date(), error: null }
  });
  return processCustomerPaperlessUpload(processing);
}

async function finishAssignment(upload, configuration) {
  const where = { remoteDocumentId: upload.remoteDocumentId, configurationId: configuration.id };
  if (!await prisma.paperlessDocument.findFirst({ where, select: { id: true } })) {
    await upsertPaperlessDocument(upload.remoteDocumentId, { qrStatus: "disabled", configuration });
  }

  return prisma.$transaction(async database => {
    const document = await database.paperlessDocument.findFirstOrThrow({ where });
    const assignment = await resolveCustomerAssignment(database, upload.customerId, upload.projectId);
    if (document.status !== "linked" || document.customerId !== assignment.customerId || document.projectId !== assignment.projectId) {
      await assignDocument(document, assignment, { id: upload.actorId }, {
        database,
        where: { status: { notIn: ["linked", "dismissed"] }, qrStatus: { not: "splitting" } },
        data: { qrStatus: "disabled", qrError: null }
      });
    }
    return database.paperlessCustomerUpload.update({
      where: { id: upload.id, nextAttemptAt: upload.nextAttemptAt },
      data: { status: "linked", documentId: document.id, error: null }
    });
  }, { isolationLevel: "Serializable" });
}

async function processCustomerPaperlessUpload(upload, retryAssignment = false) {
  const now = new Date();
  const nextAttemptAt = new Date(now.getTime() + leaseMs);
  const claimed = await prisma.paperlessCustomerUpload.updateMany({
    where: {
      id: upload.id,
      status: upload.status,
      nextAttemptAt: retryAssignment ? upload.nextAttemptAt : { lte: now }
    },
    data: { nextAttemptAt, error: null }
  });
  if (!claimed.count) return prisma.paperlessCustomerUpload.findUniqueOrThrow({ where: { id: upload.id } });
  let current = { ...upload, nextAttemptAt };
  const update = data => prisma.paperlessCustomerUpload.update({
    where: { id: upload.id, nextAttemptAt },
    data
  });
  try {
    const configuration = await getPaperlessConfiguration();
    if (!configuration.enabled || configuration.baseUrl !== upload.integrationUrl) {
      throw new PaperlessError("Die ursprüngliche Paperless-Verbindung ist derzeit nicht verfügbar.");
    }

    if (!current.remoteDocumentId) {
      const result = await inspectPaperlessUpload(current.taskId, configuration);
      if (result.status === "failed") {
        return update({ status: "failed", error: "Paperless konnte die Datei nicht verarbeiten." });
      }
      if (result.status === "processing") {
        const delayed = now.getTime() - upload.createdAt.getTime() > 5 * 60_000;
        return update({
          nextAttemptAt: new Date(Date.now() + (delayed ? 60_000 : 10_000)),
          error: delayed ? "Paperless verarbeitet die Datei weiterhin. Die Abfrage wird fortgesetzt." : null
        });
      }
      current = await update({ status: "assignment_pending", remoteDocumentId: result.remoteDocumentId });
    }
    return await finishAssignment(current, configuration);
  } catch (error) {
    const message = error.code === "P2025"
      ? "Die vorhandene Dokumentzuordnung konnte nicht übernommen werden."
      : error instanceof PaperlessError || error.statusCode === 404 || error.statusCode === 400 ? error.message : null;
    return update({
      nextAttemptAt: new Date(Date.now() + 60_000),
      error: message || (current.remoteDocumentId ? "Kundenzuordnung fehlgeschlagen." : "Der Paperless-Status konnte nicht geprüft werden.")
    });
  }
}

export async function retryCustomerPaperlessUpload(customerId, id) {
  const upload = await prisma.paperlessCustomerUpload.findFirst({ where: { customerId, id } });
  if (!upload) throw new PaperlessError("Upload nicht gefunden.", 404, "PAPERLESS_CUSTOMER_UPLOAD_NOT_FOUND");
  if (upload.status !== "assignment_pending" || !upload.error) return upload;
  return processCustomerPaperlessUpload(upload, true);
}

export async function processCustomerPaperlessUploads() {
  const now = new Date();
  await prisma.paperlessCustomerUpload.updateMany({
    where: { status: "submitting", nextAttemptAt: { lte: now } },
    data: { status: "submission_unknown", error: submissionUnknown }
  });
  const uploads = await prisma.paperlessCustomerUpload.findMany({
    where: { status: { in: processingStatuses }, nextAttemptAt: { lte: now } },
    orderBy: { nextAttemptAt: "asc" },
    take: 20
  });
  const results = await Promise.allSettled(uploads.map(upload => processCustomerPaperlessUpload(upload)));
  for (const [index, result] of results.entries()) {
    if (result.status === "rejected") {
      console.error(`Paperless customer upload ${uploads[index].id} could not be updated:`, result.reason.message);
    }
  }
}
