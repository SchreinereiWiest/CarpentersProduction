import { getTenantId } from "../../infrastructure/database/tenant-context.js";

export const WORK_ASSIGNMENT_KIND = Object.freeze({
  TASK: "task",
  PROJECT: "project",
  COMMERCIAL_DOCUMENT: "commercial_document",
  PAPERLESS_DOCUMENT: "paperless_document"
});
export const WORK_ASSIGNMENT_STATUSES = ["open", "in_progress", "blocked", "completed"];
const personSelect = { id: true, firstName: true, lastName: true, login: true };
const personName = user => [user.firstName, user.lastName].filter(Boolean).join(" ") || user.login;
const person = user => user ? { id: user.id, name: personName(user) } : null;

export const workAssignmentPeopleInclude = {
  participants: { include: { user: { select: personSelect } }, orderBy: { userId: "asc" } },
  createdBy: { select: personSelect },
  project: { select: { id: true, title: true, status: true, deletedAt: true, createdById: true } }
};

export const workAssignmentAccess = user => ({
  OR: [
    { createdById: user.id },
    { isPrivate: false, ...(user.role === "admin" ? {} : { participants: { some: { userId: user.id } } }) }
  ]
});

export async function assignmentActivity(db, assignmentId, actorId, kind, details = {}, body = null) {
  return db.workAssignmentActivity.create({ data: { assignmentId, actorId, kind, details, body } });
}

export async function changeAssignmentParticipants(db, assignment, assigneeIds, actorId, note = null) {
  const previous = assignment.participants.map(item => item.userId);
  const added = assigneeIds.filter(id => !previous.includes(id));
  const removed = previous.filter(id => !assigneeIds.includes(id));
  if (removed.length) {
    await db.workAssignmentParticipant.deleteMany({ where: { assignmentId: assignment.id, userId: { in: removed } } });
  }
  if (added.length) {
    await db.workAssignmentParticipant.createMany({ data: added.map(userId => ({ assignmentId: assignment.id, userId })) });
  }
  if (added.length || removed.length || note) {
    const newPeople = added.length ? await db.workAssignmentParticipant.findMany({
      where: { assignmentId: assignment.id, userId: { in: added } },
      include: { user: { select: personSelect } }
    }) : [];
    await assignmentActivity(db, assignment.id, actorId, "assignment", {
      added, removed,
      addedNames: newPeople.map(item => personName(item.user)),
      removedNames: assignment.participants.filter(item => removed.includes(item.userId)).map(item => personName(item.user))
    }, note);
  }
}

export async function createWorkAssignment(db, data, assigneeIds) {
  const assignment = await db.workAssignment.create({ data, include: workAssignmentPeopleInclude });
  await assignmentActivity(db, assignment.id, data.createdById, "created");
  await changeAssignmentParticipants(db, assignment, assigneeIds, data.createdById);
  return db.workAssignment.findUniqueOrThrow({ where: { id: assignment.id }, include: workAssignmentPeopleInclude });
}

// Unterstützt ältere Integrationen, die einen einzelnen Bearbeiter übergeben.
export async function upsertWorkAssignment(db, { assigneeId, ...data }) {
  const tenantId = getTenantId();
  if (data.kind === WORK_ASSIGNMENT_KIND.PROJECT) data.projectId = data.sourceId;
  const document = data.kind !== WORK_ASSIGNMENT_KIND.PROJECT;
  const current = await db.workAssignment.findFirst({
    where: {
      tenantId, kind: data.kind, sourceId: data.sourceId,
      ...(document ? { status: { not: "cancelled" } } : { assigneeId })
    },
    include: workAssignmentPeopleInclude,
    orderBy: [{ status: "asc" }, { updatedAt: "desc" }]
  });
  const targets = assigneeId ? [assigneeId] : [];
  if (!current) return targets.length ? createWorkAssignment(db, { ...data, assigneeId: document ? null : assigneeId }, targets) : null;

  const status = targets.length ? "open" : "cancelled";
  await db.workAssignment.update({
    where: { id: current.id },
    data: {
      status, completedAt: null, dismissedAt: null, version: { increment: 1 },
      ...(!document ? { info: data.info, title: data.title } : {})
    }
  });
  await changeAssignmentParticipants(db, current, targets, data.createdById);
  if (status !== current.status) {
    await assignmentActivity(db, current.id, data.createdById, "status", { from: current.status, to: status });
  }
  return current;
}

export async function removeProjectAssignment(db, projectId, assigneeId, actorId) {
  const task = await db.workAssignment.findFirst({
    where: { kind: WORK_ASSIGNMENT_KIND.PROJECT, sourceId: projectId, assigneeId },
    include: workAssignmentPeopleInclude
  });
  if (!task || !task.participants.some(item => item.userId === assigneeId)) return;
  const remaining = task.participants.map(item => item.userId).filter(id => id !== assigneeId);
  await changeAssignmentParticipants(db, task, remaining, actorId);
  await db.workAssignment.update({
    where: { id: task.id },
    data: { version: { increment: 1 }, ...(!remaining.length ? { status: "cancelled" } : {}) }
  });
  if (!remaining.length) await assignmentActivity(db, task.id, actorId, "status", { from: task.status, to: "cancelled" });
}

export async function hasAssignedDocument(db, kind, sourceId, userId) {
  return Boolean(await db.workAssignment.findFirst({
    where: { kind, sourceId, status: { not: "cancelled" }, participants: { some: { userId } } },
    select: { id: true }
  }));
}

export const presentWorkAssignment = (assignment, user) => {
  const assignees = assignment.participants.map(participant => person(participant.user));
  const project = assignment.project;
  const canOpenProject = project && !project.deletedAt
    && (["admin", "manager"].includes(user?.role) || project.status === "active" || project.createdById === user?.id);
  const href = assignment.kind === WORK_ASSIGNMENT_KIND.PROJECT || assignment.kind === WORK_ASSIGNMENT_KIND.TASK
    ? canOpenProject ? `/Projects/${project.id}` : null
    : assignment.href;
  return {
    id: assignment.id,
    kind: assignment.kind,
    sourceId: assignment.sourceId,
    project: canOpenProject ? { id: project.id, title: project.title } : null,
    assignees,
    assignee: assignees[0] ?? null,
    createdBy: person(assignment.createdBy),
    title: assignment.title,
    info: assignment.info,
    href,
    status: assignment.status,
    isPrivate: assignment.isPrivate,
    isOffice: assignment.isOffice,
    dueDate: assignment.dueDate,
    version: assignment.version,
    completedAt: assignment.completedAt,
    updatedAt: assignment.updatedAt
  };
};

export const presentAssignmentActivity = item => ({
  id: item.id, kind: item.kind, actor: person(item.actor), body: item.body, details: item.details, createdAt: item.createdAt
});

export const activityPeopleInclude = { actor: { select: personSelect } };
