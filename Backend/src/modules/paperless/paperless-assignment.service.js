import prisma from "../../infrastructure/database/prisma.js";
import { paperlessDocumentInclude } from "./paperless.service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function resolveAssignment(body, database = prisma) {
  const targetType = String(body?.targetType || "");
  const targetId = String(body?.targetId || "");
  if (!UUID.test(targetId)) {
    const error = new Error("Bitte ein gültiges Zuordnungsziel wählen.");
    error.statusCode = 400;
    throw error;
  }
  if (targetType === "project") {
    const project = await database.project.findFirst({ where: { id: targetId, deletedAt: null }, select: { id: true, customerId: true } });
    if (!project) throw Object.assign(new Error("Projekt nicht gefunden."), { statusCode: 404 });
    return { projectId: project.id, customerId: project.customerId, folderId: null };
  }
  if (targetType === "customer") {
    const customer = await database.customer.findFirst({ where: { id: targetId, deletedAt: null }, select: { id: true } });
    if (!customer) throw Object.assign(new Error("Kunde nicht gefunden."), { statusCode: 404 });
    return { projectId: null, customerId: customer.id, folderId: null };
  }
  if (targetType === "folder") {
    const folder = await database.paperlessFolder.findFirst({ where: { id: targetId }, select: { id: true } });
    if (!folder) throw Object.assign(new Error("Dokumentordner nicht gefunden."), { statusCode: 404 });
    return { projectId: null, customerId: null, folderId: folder.id };
  }
  throw Object.assign(new Error("Unbekanntes Zuordnungsziel."), { statusCode: 400 });
}

export async function assignDocument(document, assignment, actor, {
  database = prisma, where = {}, data = {}
} = {}) {
  return database.$transaction(async transaction => {
    const updated = await transaction.paperlessDocument.update({
      where: { id: document.id, ...where },
      data: {
        ...assignment,
        ...data,
        status: "linked",
        assignmentSource: "manual",
        linkedById: actor.id,
        linkedAt: new Date()
      },
      include: paperlessDocumentInclude
    });
    await transaction.auditLog.create({
      data: {
        actorUserId: actor.id,
        action: "paperless.document.link",
        entityType: "PaperlessDocument",
        entityId: document.id,
        metadata: { remoteDocumentId: document.remoteDocumentId, ...assignment }
      }
    });
    return updated;
  });
}

