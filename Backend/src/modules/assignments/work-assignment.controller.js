import { dateInBerlin } from "../../../../Engine/src/management/utils/dates.mjs";
import prisma, { systemPrisma } from "../../infrastructure/database/prisma.js";
import { projectAccessWhere } from "../../middleware/resourceAuthorization.middleware.js";
import { invalid, textValue } from "../management/services/validation/values.js";
import { run } from "../management/services/http.js";
import {
  WORK_ASSIGNMENT_KIND as KIND, WORK_ASSIGNMENT_STATUSES, workAssignmentAccess, workAssignmentPeopleInclude,
  activityPeopleInclude, presentAssignmentActivity, presentWorkAssignment, createWorkAssignment,
  changeAssignmentParticipants, assignmentActivity
} from "./work-assignment.service.js";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idValue = value => {
  if (typeof value !== "string" || !uuidPattern.test(value)) invalid("Ungültige Kennung.");
  return value.toLowerCase();
};
const isManagement = user => ["admin", "manager"].includes(user.role);
const hasFeature = (req, feature) => req.license?.features?.includes(feature);
const projectWhere = req => ({ deletedAt: null, ...projectAccessWhere(req.user) });
const activeMembers = req => ({ tenantId: req.tenant.id, isActive: true, user: { isActive: true, deletedAt: null } });

const dueDateValue = value => {
  if (!value) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid("Ungültiges Fälligkeitsdatum.");
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) invalid("Ungültiges Fälligkeitsdatum.");
  return date;
};

async function validateAssignees(db, req, value, isPrivate, kind) {
  if (isPrivate) return [req.user.id];
  if (!Array.isArray(value) || !value.length || value.length > 50) invalid("Wähle mindestens einen und höchstens 50 Bearbeiter.");
  const ids = [...new Set(value.map(idValue))];
  const count = await db.tenantMembership.count({
    where: {
      ...activeMembers(req), userId: { in: ids },
      ...(kind === KIND.PAPERLESS_DOCUMENT ? { role: { in: ["admin", "manager"] } } : {})
    }
  });
  if (count !== ids.length) invalid("Mindestens ein Bearbeiter ist für diesen Auftrag nicht verfügbar.");
  return ids;
}

async function sourceData(db, req, kind, sourceId, projectId, isOffice) {
  if (kind === KIND.TASK) {
    if (!projectId) return { kind, sourceId: null, projectId: null, href: "" };
    if (!hasFeature(req, "work-preparation")) invalid("Projektzuweisungen sind nicht verfügbar.", 403);
    const project = await db.project.findFirst({ where: { id: idValue(projectId), ...projectWhere(req) }, select: { id: true } });
    if (!project) invalid("Projekt nicht gefunden.", 404);
    if (isOffice) return { kind, sourceId: null, projectId: project.id, href: "" };
    return { kind: KIND.PROJECT, sourceId: project.id, projectId: project.id, href: `/Projects/${project.id}` };
  }
  if (!isManagement(req.user)) invalid("Für diese Zuweisung ist eine Verwaltungsrolle erforderlich.", 403);
  const id = idValue(sourceId);
  if (kind === KIND.COMMERCIAL_DOCUMENT && hasFeature(req, "crm")) {
    const document = await db.commercialDocument.findFirst({ where: { id }, select: { id: true, projectId: true } });
    if (!document) invalid("Beleg nicht gefunden.", 404);
    return { kind, sourceId: document.id, projectId: document.projectId, href: `/Belege/${document.id}` };
  }
  if (kind === KIND.PAPERLESS_DOCUMENT && hasFeature(req, "business-management")) {
    const document = await db.paperlessDocument.findFirst({ where: { id }, select: { id: true, projectId: true } });
    if (!document) invalid("Dokument nicht gefunden.", 404);
    return { kind, sourceId: document.id, projectId: document.projectId, href: `/Documents?document=${document.id}` };
  }
  invalid("Diese Auftragsquelle ist nicht verfügbar.", 403);
}

const detailInclude = {
  ...workAssignmentPeopleInclude,
  activities: { include: activityPeopleInclude, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }
};
const detail = (task, user) => ({ ...presentWorkAssignment(task, user), activities: task.activities.map(presentAssignmentActivity) });
const writeOptions = { isolationLevel: "Serializable" };

async function updateDocumentPrimary(db, task, [assignedToId]) {
  const data = { assignedToId };
  if (task.kind === KIND.COMMERCIAL_DOCUMENT) {
    await db.commercialDocument.updateMany({ where: { id: task.sourceId }, data });
  }
  if (task.kind === KIND.PAPERLESS_DOCUMENT) {
    await db.paperlessDocument.updateMany({ where: { id: task.sourceId }, data });
  }
}

export const assignmentOptions = run(async (req, res) => {
  const [members, projects] = await Promise.all([
    systemPrisma.tenantMembership.findMany({
      where: activeMembers(req),
      select: { role: true, user: { select: { id: true, login: true, firstName: true, lastName: true } } },
      orderBy: [{ user: { lastName: "asc" } }, { user: { firstName: "asc" } }]
    }),
    hasFeature(req, "work-preparation")
      ? prisma.project.findMany({
          where: projectWhere(req), select: { id: true, title: true, projectNumber: true }, orderBy: { title: "asc" }
        })
      : []
  ]);
  res.json({
    assignees: members.map(({ role, user }) => ({
      id: user.id, role, name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.login
    })),
    projects
  });
});

export function assignmentListWhere(user, query, referenceDate = new Date()) {
  const { view, status, kind, sourceId } = query;
  const where = { AND: [workAssignmentAccess(user), { status: { not: "cancelled" } }] };
  if (view === "mine") where.AND.push({ participants: { some: { userId: user.id } } });
  if (view === "created") where.AND.push({ createdById: user.id });
  if (view === "team") where.AND.push({ isPrivate: false });
  if (status === "active") where.AND.push({ status: { in: ["open", "in_progress", "blocked"] } });
  if (WORK_ASSIGNMENT_STATUSES.includes(status)) where.AND.push({ status });
  if (query.area === "office") where.AND.push({ isOffice: true });
  if (query.area === "general") where.AND.push({ isOffice: false });
  if (sourceId) where.AND.push({ sourceId: idValue(sourceId), ...(typeof kind === "string" ? { kind } : {}) });
  else if (Object.values(KIND).includes(kind)) where.AND.push({ kind });
  if (query.source === "documents") where.AND.push({ kind: { in: [KIND.PAPERLESS_DOCUMENT, KIND.COMMERCIAL_DOCUMENT] } });
  if (query.assignee === "unassigned") where.AND.push({ participants: { none: {} } });
  else if (query.assignee) where.AND.push({ participants: { some: { userId: idValue(query.assignee) } } });
  if (query.projectId) where.AND.push({ project: { is: { id: idValue(query.projectId), deletedAt: null, ...projectAccessWhere(user) } } });
  const today = dueDateValue(dateInBerlin(referenceDate));
  if (query.due === "overdue") where.AND.push({ dueDate: { lt: today }, status: { in: ["open", "in_progress", "blocked"] } });
  if (query.due === "today") where.AND.push({ dueDate: today });
  if (query.due === "none") where.AND.push({ dueDate: null });
  const search = typeof query.search === "string" ? query.search.trim().slice(0, 120) : "";
  if (search) where.AND.push({ title: { contains: search, mode: "insensitive" } });
  return where;
}

export const listAssignments = run(async (req, res) => {
  const where = assignmentListWhere(req.user, req.query);
  const offset = Math.max(0, Math.min(1_000_000, Math.floor(Number(req.query.offset) || 0)));
  const pageSize = Math.max(1, Math.min(50, Math.floor(Number(req.query.limit) || 50)));
  const dueOrder = { dueDate: { sort: "asc", nulls: "last" } };
  const updatedOrder = { updatedAt: "desc" };
  const [rows, total] = await Promise.all([
    prisma.workAssignment.findMany({
      where, include: workAssignmentPeopleInclude,
      orderBy: [...(req.query.sort === "recent" ? [updatedOrder] : [dueOrder, updatedOrder]), { id: "asc" }],
      skip: offset, take: pageSize + 1
    }),
    req.query.includeTotal === "true" ? prisma.workAssignment.count({ where }) : undefined
  ]);
  res.json({
    assignments: rows.slice(0, pageSize).map(item => presentWorkAssignment(item, req.user)),
    hasMore: rows.length > pageSize,
    ...(total === undefined ? {} : { total })
  });
});

export async function createAssignmentRecord(db, req, body) {
  const kind = body.kind ?? KIND.TASK;
  const isOffice = kind === KIND.TASK && body.isOffice === true;
  if (isOffice && (!isManagement(req.user) || !hasFeature(req, "business-management"))) invalid("Das Büro ist nicht verfügbar.", 403);
  const isPrivate = kind === KIND.TASK && body.isPrivate === true;
  const assignees = await validateAssignees(db, req, body.assigneeIds, isPrivate, kind);
  const title = textValue(body.title, "Titel", true, 200);
  const info = textValue(body.info, "Beschreibung", false, 8000);
  const dueDate = dueDateValue(body.dueDate);
  const source = await sourceData(db, req, kind, body.sourceId, body.projectId, isOffice);
  if (kind !== KIND.TASK && await db.workAssignment.findFirst({
    where: { kind, sourceId: source.sourceId, status: { not: "cancelled" } }, select: { id: true }
  })) invalid("Für diesen Beleg gibt es bereits einen Auftrag.", 409);
  const task = await createWorkAssignment(db, { ...source, title, info, dueDate, isPrivate, isOffice, createdById: req.user.id }, assignees);
  await updateDocumentPrimary(db, task, assignees);
  return task;
}

export const createAssignment = run(async (req, res) => {
  const result = await prisma.$transaction(db => createAssignmentRecord(db, req, req.body ?? {}), writeOptions);
  res.status(201).json({ assignment: presentWorkAssignment(result, req.user) });
});

export const getAssignment = run(async (req, res) => {
  const task = await prisma.workAssignment.findFirst({
    where: { id: idValue(req.params.id), ...workAssignmentAccess(req.user) }, include: detailInclude
  });
  if (!task) invalid("Auftrag nicht gefunden.", 404);
  res.json({ assignment: detail(task, req.user) });
});

export async function updateAssignmentRecord(db, req, taskId, body) {
  const id = idValue(taskId);
  const { action, version, status, assigneeIds, note, comment, title, info, dueDate } = body;
  if (!["status", "assignment", "comment", "details"].includes(action)) invalid("Ungültige Auftragsaktion.");
  if (!Number.isSafeInteger(version)) invalid("Die Auftragsversion fehlt.");
  const task = await db.workAssignment.findFirst({
    where: { id, ...workAssignmentAccess(req.user) }, include: workAssignmentPeopleInclude
  });
  if (!task) invalid("Auftrag nicht gefunden.", 404);
  if (task.version !== version) invalid("Der Auftrag wurde zwischenzeitlich geändert. Bitte neu laden.", 409);
  if (task.status === "cancelled") invalid("Dieser Auftrag wurde zurückgezogen.", 409);

  const data = { version: { increment: 1 } };
  if (action === "status") {
    if (!WORK_ASSIGNMENT_STATUSES.includes(status)) invalid("Ungültiger Auftragsstatus.");
    if (status !== task.status) {
      data.status = status;
      data.completedAt = status === "completed" ? new Date() : null;
      data.dismissedAt = null;
      await assignmentActivity(db, id, req.user.id, "status", { from: task.status, to: status });
    }
  }
  if (action === "assignment") {
    if (task.isPrivate) invalid("Ein privater Auftrag kann nur persönlich bearbeitet werden.");
    if ((task.kind === KIND.COMMERCIAL_DOCUMENT && !hasFeature(req, "crm"))
      || (task.kind === KIND.PAPERLESS_DOCUMENT && !hasFeature(req, "business-management"))) {
      invalid("Diese Auftragsquelle ist nicht verfügbar.", 403);
    }
    const targets = await validateAssignees(db, req, assigneeIds, false, task.kind);
    await changeAssignmentParticipants(db, task, targets, req.user.id, textValue(note, "Übergabenotiz", false, 4000));
    await updateDocumentPrimary(db, task, targets);
  }
  if (action === "comment") {
    await assignmentActivity(db, id, req.user.id, "comment", {}, textValue(comment, "Kommentar", true, 8000));
  }
  if (action === "details") {
    data.title = textValue(title, "Titel", true, 200);
    data.info = textValue(info, "Beschreibung", false, 8000);
    data.dueDate = dueDateValue(dueDate);
    await assignmentActivity(db, id, req.user.id, "details");
  }
  const updated = await db.workAssignment.update({ where: { id, version }, data, include: detailInclude });
  // Bei einer Übergabe kann der bisherige Bearbeiter anschließend den Zugriff verlieren.
  const stillVisible = await db.workAssignment.findFirst({ where: { id, ...workAssignmentAccess(req.user) }, select: { id: true } });
  return stillVisible ? detail(updated, req.user) : null;
}

export const updateAssignment = run(async (req, res) => {
  const result = await prisma.$transaction(db => updateAssignmentRecord(db, req, req.params.id, req.body ?? {}), writeOptions);
  res.json({ assignment: result });
});
