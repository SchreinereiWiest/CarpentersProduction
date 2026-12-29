import { berlinDate } from "../../../../Engine/src/time-tracking/berlin.js";
import {
  assignmentListWhere, createAssignmentRecord, updateAssignmentRecord
} from "../assignments/work-assignment.controller.js";
import { workAssignmentAccess, WORK_ASSIGNMENT_KIND as KIND } from "../assignments/work-assignment.service.js";
import { projectAccessWhere } from "../../middleware/resourceAuthorization.middleware.js";
import { compact, hasFeature, invalidInput, missingResource, mutationConflict, pageRows } from "./input.js";

const active = ["open", "in_progress", "blocked"];
export const titleOf = user => [user.firstName, user.lastName].filter(Boolean).join(" ").slice(0, 120);
const personSelect = { firstName: true, lastName: true };
const select = {
  id: true, title: true, status: true, version: true, kind: true, isPrivate: true,
  dueDate: true, updatedAt: true, projectId: true, createdById: true,
  participants: { take: 50, orderBy: { userId: "asc" }, select: { userId: true, user: { select: personSelect } } },
  project: { select: { id: true, status: true, createdById: true, deletedAt: true } }
};

const canSeeProject = (context, project) => hasFeature(context, "work-preparation") && project && !project.deletedAt
  && (context.actor.role !== "user" || project.status === "active" || project.createdById === context.actor.id);

export function taskWhere(context) {
  const office = hasFeature(context, "business-management") && ["admin", "manager"].includes(context.actor.role);
  return {
    AND: [
      workAssignmentAccess(context.actor),
      { status: { not: "cancelled" } },
      { OR: [
        { kind: KIND.TASK },
        ...(hasFeature(context, "work-preparation") ? [{ kind: KIND.PROJECT }] : []),
        ...(hasFeature(context, "crm") && context.actor.role !== "user" ? [{ kind: KIND.COMMERCIAL_DOCUMENT }] : []),
        ...(office ? [{ kind: KIND.PAPERLESS_DOCUMENT }] : [])
      ] },
      ...(office ? [] : [{ isOffice: false }]),
      { OR: [
        { projectId: null },
        ...(hasFeature(context, "work-preparation")
          ? [{ project: { is: { deletedAt: null, ...projectAccessWhere(context.actor) } } }] : [])
      ] }
    ]
  };
}

function taskDto(context, row, detail = false) {
  return {
    id: row.id, title: row.title.slice(0, 200), status: row.status, dueDate: row.dueDate?.toISOString().slice(0, 10) ?? null,
    updatedAt: row.updatedAt, version: row.version, href: `/Aufgaben?auftrag=${row.id}`,
    ...(detail && { info: row.info?.slice(0, 1500) ?? null }),
    ...(canSeeProject(context, row.project) && { projectId: row.project.id }),
    participants: row.participants.map(({ userId, user }) => ({ id: userId, name: titleOf(user) }))
  };
}

const personalTask = actorId => ({ OR: [{ createdById: actorId }, { participants: { some: { userId: actorId } } }] });

export async function listTasks(db, context, args, { team = false, date, linkedProject } = {}) {
  const view = team ? "team" : args.view ?? "mine";
  const list = assignmentListWhere(context.actor, { ...args, view });
  const criteria = [taskWhere(context), list, ...(!team ? [personalTask(context.actor.id)] : [])];
  if (date) criteria.push({ dueDate: { lte: new Date(`${date}T00:00:00Z`) }, status: { in: active } });
  if (linkedProject) criteria.push({ projectId: linkedProject });
  const { rows, nextCursor } = await pageRows(db.workAssignment, { AND: criteria }, select, args,
    [{ dueDate: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }, { id: "asc" }]);
  return { items: rows.map(row => taskDto(context, row)), nextCursor, ...(date && { date, timeZone: "Europe/Berlin" }) };
}

export async function taskDetails(db, context, args) {
  const where = taskWhere(context);
  if (!context.can("tasks.read.team")) where.AND.push(personalTask(context.actor.id));
  const row = await db.workAssignment.findFirst({ where: { id: args.id, ...where }, select: { ...select, info: true } });
  if (!row) missingResource();
  const { rows, nextCursor } = await pageRows(db.workAssignmentActivity, { assignmentId: row.id }, {
    id: true, kind: true, createdAt: true, actorId: true, body: [KIND.TASK, KIND.PROJECT].includes(row.kind)
  }, args, [{ createdAt: "desc" }, { id: "desc" }]);
  return { assignment: taskDto(context, row, [KIND.TASK, KIND.PROJECT].includes(row.kind)), activities: rows.map(activity =>
    ({ ...activity, body: activity.body?.slice(0, 500) ?? null })), nextCursor };
}

const taskRequest = context => ({ user: context.actor, license: context.license, tenant: { id: context.service.tenantId } });
const target = (kind, id, version) => ({ kind, id, version });
const normalizeDate = date => date?.toISOString().slice(0, 10) ?? null;

async function taskMembers(db, context, ids) {
  if (!ids.length) invalidInput();
  const members = await db.tenantMembership.findMany({ where: {
    tenantId: context.service.tenantId, userId: { in: ids }, isActive: true, user: { isActive: true, deletedAt: null }
  }, select: { userId: true, user: { select: personSelect } }, orderBy: { userId: "asc" } });
  if (members.length !== ids.length) missingResource();
  return members.map(item => ({ id: item.userId, name: titleOf(item.user) }));
}

export async function planTask(db, context, operation, args) {
  const request = taskRequest(context);
  const links = id => ({ id, href: `/Aufgaben?auftrag=${id}` });
  if (operation === "tasks.create") {
    const isPrivate = args.isPrivate ?? !args.assigneeIds?.some(id => id !== context.actor.id);
    const assigneeIds = args.assigneeIds ?? [context.actor.id];
    if (isPrivate && (assigneeIds.length !== 1 || assigneeIds[0] !== context.actor.id)) invalidInput();
    if (args.isOffice && (!hasFeature(context, "business-management") || context.actor.role === "user")) missingResource();
    const assignees = await taskMembers(db, context, assigneeIds);
    const targets = [];
    if (args.projectId) {
      const row = await db.project.findFirst({ where: { id: args.projectId, deletedAt: null, ...projectAccessWhere(context.actor) },
        select: { id: true, status: true, createdById: true, updatedAt: true } });
      if (!canSeeProject(context, row)) missingResource();
      targets.push(target("project", row.id, row.updatedAt));
    }
    const body = { ...args, isPrivate, assigneeIds, title: args.title.trim(), info: args.info?.trim() || null };
    return {
      targets, before: {}, after: { ...body, assignees },
      apply: async () => links((await createAssignmentRecord(db, request, body)).id)
    };
  }
  const task = await db.workAssignment.findFirst({
    where: { id: args.id, ...taskWhere(context), kind: { in: [KIND.TASK, KIND.PROJECT] } },
    select: { ...select, info: true }
  });
  if (!task) missingResource();
  if (task.version !== args.expectedVersion) mutationConflict();
  const targets = [target("task", task.id, task.version)];
  let before;
  let after;
  let body;
  if (operation === "tasks.complete") {
    before = { status: task.status };
    after = { status: args.status };
    body = { action: "status", ...after };
  } else if (operation === "tasks.assign") {
    if (task.isPrivate) invalidInput();
    before = { assignees: task.participants.map(item => ({ id: item.userId, name: titleOf(item.user) })) };
    after = { assignees: await taskMembers(db, context, args.assigneeIds) };
    body = { action: "assignment", assigneeIds: args.assigneeIds };
  } else {
    after = compact({ title: args.title?.trim(), info: args.info === undefined ? undefined : args.info?.trim() || null, dueDate: args.dueDate });
    if (!Object.keys(after).length) invalidInput();
    const current = { title: task.title, info: task.info, dueDate: normalizeDate(task.dueDate) };
    before = Object.fromEntries(Object.keys(after).map(key => [key, current[key]]));
    body = { action: "details", ...current, ...after };
  }
  return { before, after, targets, apply: async () => {
    const result = await updateAssignmentRecord(db, request, task.id, { ...body, version: task.version });
    return result ? links(task.id) : { id: task.id };
  } };
}

export const berlinToday = () => berlinDate(new Date());
