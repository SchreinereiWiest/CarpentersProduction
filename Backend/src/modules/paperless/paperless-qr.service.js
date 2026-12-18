import crypto from "node:crypto";

import prisma from "../../infrastructure/database/prisma.js";
import { getTenantId } from "../../infrastructure/database/tenant-context.js";
import { pushValkeyJob } from "../../infrastructure/queue/valkey.js";
import { getTenantSecret } from "../secrets/tenant-secrets.service.js";
import {
  PAPERLESS_QR_SIGNING_SECRET,
  getPaperlessConfiguration,
  paperlessJson
} from "./paperless.service.js";

export const PAPERLESS_QR_PREFIX = "CPD1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const signatureFor = (encoded, secret) => crypto
  .createHmac("sha256", secret)
  .update(`${PAPERLESS_QR_PREFIX}.${encoded}`)
  .digest("base64url");

export function createPaperlessQrValue(payload, secret) {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${PAPERLESS_QR_PREFIX}.${encoded}.${signatureFor(encoded, secret)}`;
}

export function verifyPaperlessQrValue(value, secret, tenantId) {
  const [prefix, encoded, providedSignature, ...rest] = String(value || "").trim().split(".");
  if (prefix !== PAPERLESS_QR_PREFIX || !encoded || !providedSignature || rest.length) return null;
  const expected = signatureFor(encoded, secret);
  const left = Buffer.from(providedSignature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (payload?.v !== 1 || payload?.tenantId !== tenantId) return null;
    if (payload.projectId && !UUID.test(payload.projectId)) return null;
    if (payload.customerId && !UUID.test(payload.customerId)) return null;
    if (payload.wholePdf != null && typeof payload.wholePdf !== "boolean") return null;
    return payload;
  } catch {
    return null;
  }
}

export function selectPaperlessQrAssignment(assignments = []) {
  return assignments.find(candidate => candidate?.payload?.wholePdf === true)
    ?? assignments[0]
    ?? null;
}

export function buildPaperlessSplitPlan(assignments = [], pageCount = 0) {
  const totalPages = Math.max(0, Math.floor(Number(pageCount) || 0));
  const targetKey = candidate => candidate?.projectId
    ? `project:${candidate.projectId}`
    : candidate?.customerId
      ? `customer:${candidate.customerId}`
      : null;
  const assignmentsByPage = new Map();
  assignments.forEach(candidate => {
    const sourcePage = Math.floor(Number(candidate?.sourcePage));
    if (sourcePage < 1 || sourcePage > totalPages || !targetKey(candidate)) return;
    const pageAssignments = assignmentsByPage.get(sourcePage) ?? [];
    pageAssignments.push(candidate);
    assignmentsByPage.set(sourcePage, pageAssignments);
  });
  const pageAssignments = [...assignmentsByPage.entries()]
    .sort(([left], [right]) => left - right)
    .map(([sourcePage, candidates]) => ({
      sourcePage,
      assignment: candidates.find(candidate => candidate?.payload?.wholePdf === true)
        ?? candidates.find(candidate => candidate?.sourceKind === "document")
        ?? candidates[0]
    }));
  if (pageAssignments.length < 2 || totalPages < 2) return null;

  const starts = [pageAssignments[0].sourcePage];
  let anchor = pageAssignments[0].assignment;
  for (const entry of pageAssignments.slice(1)) {
    const differentTarget = targetKey(entry.assignment) !== targetKey(anchor);
    const anchorCoversProject = anchor?.payload?.wholePdf === true;
    const startsNewDocument = entry.assignment?.sourceKind === "document";
    if ((anchorCoversProject && differentTarget) || (!anchorCoversProject && (differentTarget || startsNewDocument))) {
      starts.push(entry.sourcePage);
      anchor = entry.assignment;
    }
  }
  if (starts.length < 2 || totalPages < 2) return null;
  const pages = starts.map((start, index) => {
    const from = index === 0 ? 1 : start;
    const to = (starts[index + 1] ?? totalPages + 1) - 1;
    return Array.from({ length: to - from + 1 }, (_value, offset) => from + offset);
  });
  return {
    pages,
    operations: pages.flatMap((segment, doc) => segment.map(page => ({ page, doc })))
  };
}

async function requestPaperlessSplit(remoteDocumentId, plan) {
  const headers = { "content-type": "application/json" };
  try {
    return await paperlessJson("documents/edit_pdf/", {
      method: "POST",
      headers,
      body: JSON.stringify({
        documents: [remoteDocumentId],
        operations: plan.operations,
        delete_original: true,
        update_document: false,
        include_metadata: true
      }),
      timeoutMs: 90_000
    });
  } catch (error) {
    if (error?.statusCode !== 404) throw error;
    return paperlessJson("documents/bulk_edit/", {
      method: "POST",
      headers,
      body: JSON.stringify({
        documents: [remoteDocumentId],
        method: "split",
        parameters: { pages: plan.pages, delete_originals: true }
      }),
      timeoutMs: 90_000
    });
  }
}

const unassignedQrDocument = id => ({
  id, status: { notIn: ["linked", "dismissed"] }, qrStatus: { not: "splitting" }
});

async function hasPendingCustomerUpload(remoteDocumentId) {
  return Boolean(await prisma.paperlessCustomerUpload.findFirst({
    where: { remoteDocumentId, status: "assignment_pending" },
    select: { id: true }
  }));
}

export async function enqueuePaperlessQrInspection(document) {
  if (await hasPendingCustomerUpload(document.remoteDocumentId)) return false;
  const configuration = await getPaperlessConfiguration();
  if (!configuration.autoAssignQr) {
    await prisma.paperlessDocument.updateMany({
      where: unassignedQrDocument(document.id),
      data: { status: "inbox", qrStatus: "disabled", qrError: null }
    });
    return false;
  }
  const base = process.env.PAPERLESS_INTERNAL_BASE_URL || "http://carpenters-backend:5000/api/internal/paperless";
  const updated = await prisma.paperlessDocument.updateMany({
    where: unassignedQrDocument(document.id),
    data: { status: "processing", qrStatus: "queued", qrError: null }
  });
  if (!updated.count) return false;
  await pushValkeyJob(process.env.MEASUREMENT_OCR_QUEUE || "measurement:ocr:jobs", {
    schemaVersion: 1,
    type: "paperless-document-qr",
    tenantId: getTenantId(),
    documentId: document.id,
    mimeType: document.mimeType,
    downloadUrl: `${base}/content/${document.id}?tenantId=${getTenantId()}`,
    callbackUrl: `${base}/qr-result`
  });
  return true;
}

export async function enqueueLocalDocumentQrInspection(fileId) {
  const [configuration, file] = await Promise.all([
    getPaperlessConfiguration({ required: false }),
    prisma.file.findFirst({
      where: { id: fileId, category: "management-document", deletedAt: null },
      select: { id: true, mimeType: true }
    })
  ]);
  if (!file) return false;
  if (!configuration?.autoAssignQr) {
    await prisma.file.update({ where: { id: file.id }, data: { status: "qr-disabled" } });
    return false;
  }

  const tenantId = getTenantId();
  const base = process.env.PAPERLESS_INTERNAL_BASE_URL || "http://carpenters-backend:5000/api/internal/paperless";
  await prisma.file.update({ where: { id: file.id }, data: { status: "qr-processing" } });
  await pushValkeyJob(process.env.MEASUREMENT_OCR_QUEUE || "measurement:ocr:jobs", {
    schemaVersion: 1,
    type: "paperless-document-qr",
    tenantId,
    documentId: file.id,
    mimeType: file.mimeType,
    downloadUrl: `${base}/content/local/${file.id}?tenantId=${tenantId}`,
    callbackUrl: `${base}/qr-result/local`
  });
  return true;
}

async function resolveCpdAssignment(value) {
  const tenantId = getTenantId();
  const secret = await getTenantSecret(PAPERLESS_QR_SIGNING_SECRET);
  if (!secret) return null;
  const payload = verifyPaperlessQrValue(value, secret, tenantId);
  if (!payload) return null;

  if (payload.projectId) {
    const project = await prisma.project.findFirst({
      where: { id: payload.projectId, deletedAt: null },
      select: { id: true, customerId: true }
    });
    if (!project || (payload.customerId && payload.customerId !== project.customerId)) return null;
    return { payload, projectId: project.id, customerId: project.customerId };
  }
  if (payload.customerId) {
    const customer = await prisma.customer.findFirst({
      where: { id: payload.customerId, deletedAt: null },
      select: { id: true }
    });
    if (!customer) return null;
    return { payload, projectId: null, customerId: customer.id };
  }
  return null;
}

async function resolveMeasurementAssignment(value) {
  if (!String(value).startsWith("CPM1:")) return null;
  const page = await prisma.measurementPrintPage.findFirst({
    where: { identifier: String(value) },
    include: { printRun: { select: { projectId: true } } }
  });
  if (!page) return null;
  const project = await prisma.project.findFirst({
    where: { id: page.printRun.projectId, deletedAt: null },
    select: { id: true, customerId: true }
  });
  return project ? {
    payload: { v: 1, projectId: project.id, customerId: project.customerId, documentType: "Aufmaß" },
    projectId: project.id,
    customerId: project.customerId
  } : null;
}

export async function applyPaperlessQrResult(documentId, body) {
  const document = await prisma.paperlessDocument.findFirst({ where: { id: documentId } });
  if (!document) return { accepted: false, missing: true };
  if (document.status === "dismissed") return { accepted: true, assigned: false, dismissed: true };
  if (document.status === "linked" || await hasPendingCustomerUpload(document.remoteDocumentId)) {
    return { accepted: true, assigned: document.status === "linked" };
  }
  if (body.error) {
    await prisma.paperlessDocument.updateMany({
      where: unassignedQrDocument(document.id),
      data: { status: "inbox", qrStatus: "failed", qrError: String(body.error).slice(0, 2000) }
    });
    return { accepted: true, assigned: false };
  }

  const values = Array.isArray(body.values) ? body.values.slice(0, 100) : [];
  const assignments = [];
  for (const entry of values) {
    const value = typeof entry === "string" ? entry : entry?.value;
    const resolved = await resolveCpdAssignment(value) || await resolveMeasurementAssignment(value);
    if (resolved) assignments.push({
      ...resolved,
      sourceKind: String(value).startsWith(`${PAPERLESS_QR_PREFIX}.`) ? "document" : "measurement",
      sourcePage: typeof entry === "string" ? null : entry?.sourcePage ?? null
    });
  }
  const assignment = selectPaperlessQrAssignment(assignments);
  const pageCount = Number(document.remoteMetadata?.pageCount) || Number(body.details?.inspectedPages) || 0;
  const splitPlan = buildPaperlessSplitPlan(assignments, pageCount);

  if (splitPlan) {
    const claimed = await prisma.paperlessDocument.updateMany({
      where: unassignedQrDocument(document.id),
      data: { status: "processing", qrStatus: "splitting" }
    });
    if (!claimed.count) return { accepted: true, assigned: false };
    try {
      await requestPaperlessSplit(document.remoteDocumentId, splitPlan);
    } catch (error) {
      await prisma.paperlessDocument.updateMany({
        where: { id: document.id, status: "processing", qrStatus: "splitting" },
        data: { status: "inbox", qrStatus: "failed", qrError: String(error.message).slice(0, 2000) }
      });
      throw error;
    }
    await prisma.$transaction(async transaction => {
      const updated = await transaction.paperlessDocument.updateMany({
        where: { id: document.id, status: "processing", qrStatus: "splitting" },
        data: {
          qrPayload: {
            detectedAssignments: assignments.length,
            splitPageRanges: splitPlan.pages.map(pages => [pages[0], pages.at(-1)])
          },
          qrError: null
        }
      });
      if (!updated.count) return;
      await transaction.auditLog.create({
        data: {
          action: "paperless.document.auto_split",
          entityType: "PaperlessDocument",
          entityId: document.id,
          metadata: {
            remoteDocumentId: document.remoteDocumentId,
            segmentCount: splitPlan.pages.length,
            pageRanges: splitPlan.pages.map(pages => [pages[0], pages.at(-1)])
          }
        }
      });
    });
    return { accepted: true, assigned: false, splitting: true, segments: splitPlan.pages.length };
  }

  if (!assignment) {
    await prisma.paperlessDocument.updateMany({
      where: unassignedQrDocument(document.id),
      data: {
        status: "inbox",
        qrStatus: values.length ? "invalid" : "none",
        // Fremde QR-Inhalte können Zugangsdaten oder personenbezogene Daten
        // enthalten. Ohne gültige Carpenters-Signatur speichern wir nur die
        // Anzahl, niemals den gelesenen Rohwert.
        qrPayload: values.length ? { detectedCount: values.length } : undefined,
        qrError: null
      }
    });
    return { accepted: true, assigned: false };
  }

  const assigned = await prisma.$transaction(async transaction => {
    const updated = await transaction.paperlessDocument.updateMany({
      where: unassignedQrDocument(document.id),
      data: {
        projectId: assignment.projectId,
        customerId: assignment.customerId,
        folderId: null,
        status: "linked",
        qrStatus: "matched",
        qrPayload: {
          ...assignment.payload,
          sourcePage: assignment.sourcePage,
          detectedAssignments: assignments.length
        },
        qrError: null,
        documentType: assignment.payload.documentType
          ? String(assignment.payload.documentType).slice(0, 120)
          : document.documentType,
        title: assignment.payload.title
          ? String(assignment.payload.title).slice(0, 500)
          : document.title,
        assignmentSource: "qr",
        linkedAt: new Date()
      }
    });
    if (!updated.count) return false;
    await transaction.auditLog.create({
      data: {
        action: "paperless.document.auto_link",
        entityType: "PaperlessDocument",
        entityId: document.id,
        metadata: {
          remoteDocumentId: document.remoteDocumentId,
          projectId: assignment.projectId,
          customerId: assignment.customerId,
          documentType: assignment.payload.documentType || null,
          wholePdf: assignment.payload.wholePdf === true,
          sourcePage: assignment.sourcePage
        }
      }
    });
    return true;
  });
  return { accepted: true, assigned };
}

export async function applyLocalDocumentQrResult(fileId, body) {
  const file = await prisma.file.findFirst({
    where: { id: fileId, category: "management-document", deletedAt: null }
  });
  if (!file) return { accepted: false, missing: true };
  if (file.status === "dismissed") return { accepted: true, assigned: false, dismissed: true };
  if (file.projectId || file.customerId || file.documentFolderId) {
    return { accepted: true, assigned: true, alreadyLinked: true };
  }
  if (body.error) {
    await prisma.file.update({ where: { id: file.id }, data: { status: "qr-failed" } });
    return { accepted: true, assigned: false };
  }

  const values = Array.isArray(body.values) ? body.values.slice(0, 100) : [];
  const assignments = [];
  for (const entry of values) {
    const value = typeof entry === "string" ? entry : entry?.value;
    const resolved = await resolveCpdAssignment(value) || await resolveMeasurementAssignment(value);
    if (resolved) assignments.push({
      ...resolved,
      sourceKind: String(value).startsWith(`${PAPERLESS_QR_PREFIX}.`) ? "document" : "measurement",
      sourcePage: typeof entry === "string" ? null : entry?.sourcePage ?? null
    });
  }
  const assignment = selectPaperlessQrAssignment(assignments);

  if (!assignment) {
    await prisma.file.update({
      where: { id: file.id },
      data: { status: values.length ? "qr-invalid" : "qr-none" }
    });
    return { accepted: true, assigned: false };
  }

  await prisma.$transaction(async transaction => {
    await transaction.file.update({
      where: { id: file.id },
      data: {
        projectId: assignment.projectId,
        customerId: assignment.customerId,
        documentFolderId: null,
        status: "qr-linked"
      }
    });
    await transaction.auditLog.create({
      data: {
        action: "management.document.auto_link",
        entityType: "File",
        entityId: file.id,
        metadata: {
          projectId: assignment.projectId,
          customerId: assignment.customerId,
          documentType: assignment.payload.documentType || null,
          wholePdf: assignment.payload.wholePdf === true,
          sourcePage: assignment.sourcePage
        }
      }
    });
  });
  return { accepted: true, assigned: true };
}
