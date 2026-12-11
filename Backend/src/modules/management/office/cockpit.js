import { workAssignmentAccess, workAssignmentPeopleInclude, presentWorkAssignment } from "../../assignments/work-assignment.service.js";
import { paperlessDocumentInclude, presentPaperlessDocument } from "../../paperless/paperless.service.js";
import { OFFICE_PLAN } from "./cash.js";
import { sourceKeyFor, sourceIdOf, invoiceTypes, issuedStatuses } from "./sources.js";

const active = ["open", "in_progress", "blocked"];
const orderBy = [{ dueDate: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }, { id: "asc" }];
export const pageSize = 25;
export const offsetOf = req => Math.min(1_000_000, Math.max(0, Math.floor(Number(req.query.offset) || 0)));
export const asPage = rows => ({ rows: rows.slice(0, pageSize), hasMore: rows.length > pageSize });

export async function officeTasks(db, req, summary = false) {
  const status = req.query.filter === "completed" && !summary ? ["completed"] : active;
  const where = { ...workAssignmentAccess(req.user), isOffice: true, status: { in: status } };
  const rows = await db.workAssignment.findMany({
    where, include: workAssignmentPeopleInclude, orderBy,
    skip: summary ? 0 : offsetOf(req), take: summary ? 5 : pageSize + 1
  });
  const count = await db.workAssignment.count({ where });
  return { ...asPage(rows.map(row => presentWorkAssignment(row, req.user))), count, updatedAt: new Date() };
}

export function receiptGroup(document, assignment) {
  if (!assignment) return document.status === "inbox" ? "inbox" : null;
  if (assignment.status === "completed") return "completed";
  return assignment.status === "open" ? "assigned" : "working";
}

export async function receipts(db, req, summary = false) {
  const filter = summary ? "active" : req.query.filter || "active";
  const assignments = await db.workAssignment.findMany({
    where: { kind: "paperless_document", status: { not: "cancelled" }, sourceId: { not: null } },
    select: { id: true, sourceId: true, status: true },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }]
  });
  const bySource = new Map([...assignments].reverse().map(row => [row.sourceId, row]));
  const assignmentIds = assignments.map(row => row.id);
  const visible = await db.workAssignment.findMany({
    where: { id: { in: assignmentIds }, ...workAssignmentAccess(req.user) }, select: { id: true }
  });
  const allowed = new Set(visible.map(row => row.id));
  const sources = [...bySource.values()].filter(row => allowed.has(row.id)
    && (filter === "active" ? active.includes(row.status)
      : row.status === ({ assigned: "open", completed: "completed" })[filter] || (filter === "working" && ["in_progress", "blocked"].includes(row.status))));
  const where = { OR: [
    ...(["active", "inbox"].includes(filter) ? [{ status: "inbox", id: { notIn: [...bySource.keys()] } }] : []),
    { id: { in: sources.map(row => row.sourceId) } }
  ] };
  if (summary) return db.paperlessDocument.count({ where });
  const documents = await db.paperlessDocument.findMany({
    where, include: paperlessDocumentInclude, orderBy: [{ receivedAt: "desc" }, { id: "asc" }],
    skip: offsetOf(req), take: pageSize + 1
  });
  const details = await db.workAssignment.findMany({
    where: { id: { in: documents.map(doc => bySource.get(doc.id)?.id).filter(Boolean) }, ...workAssignmentAccess(req.user) },
    include: workAssignmentPeopleInclude
  });
  const plans = await db.managementTransaction.findMany({
    where: { basis: OFFICE_PLAN, sourceKey: { in: documents.map(doc => sourceKeyFor("paperless", doc.id)) } },
    select: { id: true, sourceKey: true, cancelled: true, dueDate: true, amount: true }
  });
  const sync = await db.paperlessConfiguration.findFirst({
    select: { enabled: true, lastSyncAt: true, lastSyncError: true }
  });
  const detailBySource = new Map(details.map(row => [row.sourceId, row]));
  const planBySource = new Map(plans.map(row => [sourceIdOf(row), row]));
  const page = asPage(documents.map(doc => {
    const task = detailBySource.get(doc.id);
    return { ...presentPaperlessDocument(doc), group: receiptGroup(doc, task),
      assignment: task ? presentWorkAssignment(task, req.user) : null, plan: planBySource.get(doc.id) || null };
  }));
  return { ...page, updatedAt: new Date(), paperlessEnabled: sync?.enabled === true, lastSyncAt: sync?.lastSyncAt, syncFailed: Boolean(sync?.lastSyncError) };
}

export async function outgoing(db, req) {
  if (!req.license?.features?.includes("crm")) return asPage([]);
  const rows = await db.commercialDocument.findMany({
    where: { documentType: { in: invoiceTypes }, status: { in: issuedStatuses }, currency: "EUR" },
    select: { id: true, title: true, documentNumber: true, dueAt: true, status: true, totals: true,
      customer: { select: { companyName: true, firstName: true, lastName: true } } },
    orderBy: [{ issuedAt: "desc" }, { id: "asc" }], skip: offsetOf(req), take: pageSize + 1
  });
  const plans = await db.managementTransaction.findMany({
    where: { basis: OFFICE_PLAN, sourceKey: { in: rows.map(doc => sourceKeyFor("commercial", doc.id)) } },
    select: { id: true, sourceKey: true }
  });
  const bySource = new Map(plans.map(row => [sourceIdOf(row), row.id]));
  const tasks = await db.workAssignment.findMany({
    where: { kind: "commercial_document", status: { not: "cancelled" },
      sourceId: { in: rows.map(row => row.id) } },
    include: workAssignmentPeopleInclude, orderBy: [{ updatedAt: "asc" }, { id: "asc" }]
  });
  const visible = await db.workAssignment.findMany({
    where: { id: { in: tasks.map(row => row.id) }, ...workAssignmentAccess(req.user) }, select: { id: true }
  });
  const allowed = new Set(visible.map(row => row.id));
  const taskBySource = new Map(tasks.map(row => [row.sourceId, row]));
  const page = asPage(rows.map(row => {
    const task = taskBySource.get(row.id);
    return { ...row, planId: bySource.get(row.id), canAssign: !task,
      assignment: task && allowed.has(task.id) ? presentWorkAssignment(task, req.user) : null };
  }));
  return { ...page, updatedAt: new Date() };
}
