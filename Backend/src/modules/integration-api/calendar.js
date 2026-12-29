import { calendarRange, calendarVisibilityWhere } from "../calendar/calendar.validation.js";
import { prepareCalendarEvent } from "../calendar/calendar.service.js";
import { projectAccessWhere } from "../../middleware/resourceAuthorization.middleware.js";
import { checkVersion, target } from "./crm.js";
import { compact, invalidInput, missingResource, mutationConflict, pageRows } from "./input.js";

const eventSelect = {
  id: true, title: true, type: true, scope: true, startAt: true, endAt: true, allDay: true,
  isPrivate: true, projectId: true, updatedAt: true, ownerUserId: true
};

function flagConflicts(events, otherIntervals) {
  return events.map(({ updatedAt, ownerUserId, ...row }) => ({
    ...row, version: updatedAt,
    conflict: otherIntervals.some(other => other.id !== row.id && other.startAt < row.endAt && other.endAt > row.startAt)
  }));
}

export async function listCalendar(db, context, args, view) {
  const { from, to } = calendarRange(args);
  if (to - from > 31 * 86_400_000) invalidInput();
  const actorId = context.actor.id;
  const overlap = { startAt: { lt: to }, endAt: { gt: from } };
  const shared = view !== "own";
  const scope = view === "production" ? "production" : "personal";
  const where = {
    ...overlap, scope, ...(shared ? calendarVisibilityWhere(actorId) : { ownerUserId: actorId }),
    AND: [{ OR: [{ projectId: null }, { project: { is: { deletedAt: null, ...projectAccessWhere(context.actor) } } }] }]
  };
  const { rows, nextCursor } = await pageRows(db.calendarEvent, where, eventSelect, args,
    [{ startAt: "asc" }, { id: "asc" }]);
  const privateRows = shared ? await db.calendarEvent.findMany({
    where: { ...overlap, scope, isPrivate: true, ownerUserId: { not: actorId } },
    orderBy: [{ startAt: "asc" }, { id: "asc" }], take: 26,
    select: { startAt: true, endAt: true }
  }) : [];
  const privateBusy = privateRows.slice(0, 25).map(interval => ({
    busy: true, startAt: new Date(Math.max(+from, +interval.startAt)), endAt: new Date(Math.min(+to, +interval.endAt))
  }));
  // Absences may be visible in the company calendar, but the reason and owner metadata are unnecessary here.
  const projected = rows.map(row => row.type === "vacation" ? { ...row, title: "Abwesenheit" } : row);
  return {
    items: flagConflicts(projected, [...rows, ...privateBusy]), privateBusy,
    busyTruncated: privateRows.length > 25, nextCursor, from, to, timeZone: "Europe/Berlin"
  };
}

const schedulable = ["project", "measurement", "planning", "manufacturing", "installation", "appointment"];
export async function planCalendar(db, context, operation, args, { executing }) {
  const scope = operation.endsWith(".production") ? "production" : "personal";
  const targets = [];
  let previous;
  if (args.id) {
    previous = await db.calendarEvent.findFirst({
      where: {
        id: args.id, scope, ...(scope === "personal" ? { ownerUserId: context.actor.id } : {}),
        type: { in: scope === "personal" ? ["appointment", "other"] : ["measurement", "planning", "appointment"] },
        employeeAbsence: null, managementSchedule: null, managementAssignment: null
      }
    });
    checkVersion(previous, args.expectedVersion);
    targets.push(target("calendarEvent", previous));
  }
  const patch = compact({
    title: args.title?.trim(), description: args.description === null ? "" : args.description, startAt: args.startAt, endAt: args.endAt,
    allDay: args.allDay, isPrivate: args.isPrivate, type: args.type, projectId: args.projectId
  });
  if (!Object.keys(patch).length) invalidInput();
  const data = await prepareCalendarEvent(db, context.actor, { ...patch, scope }, previous);
  if (data.endAt - data.startAt > 31 * 86_400_000) invalidInput();
  const project = data.projectId ? await db.project.findFirst({
    where: { id: data.projectId, deletedAt: null, ...projectAccessWhere(context.actor) },
    select: { id: true, updatedAt: true, status: true }
  }) : null;
  if (scope === "production" && (!project || !["active", "inactive"].includes(project.status))) missingResource();
  if (project) targets.push(target("project", project));

  if (executing) {
    const key = `calendar:${context.service.tenantId}`;
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }
  const overlapping = await db.calendarEvent.findFirst({
    where: {
      ...(previous && { id: { not: previous.id } }), startAt: { lt: data.endAt }, endAt: { gt: data.startAt },
      OR: [
        { scope: "personal", ownerUserId: context.actor.id },
        ...(project ? [
          { scope: "production", projectId: project.id, type: { in: schedulable } },
          { scope: "production", type: { in: ["holiday", "company-closed"] } }
        ] : [])
      ]
    }, select: { id: true }
  });
  if (overlapping) mutationConflict("CALENDAR_CONFLICT");

  const after = previous ? Object.fromEntries(Object.keys(patch).map(field => [field, data[field]])) : data;
  return {
    targets,
    before: previous ? Object.fromEntries(Object.keys(after).map(field => [field, previous[field]])) : {}, after,
    apply: async () => {
      const row = previous
        ? await db.calendarEvent.update({
          where: { id: previous.id, updatedAt: previous.updatedAt }, data: after,
          select: { id: true }
        })
        : await db.calendarEvent.create({
          data: { ...data, ownerUserId: context.actor.id, createdById: context.actor.id }, select: { id: true }
        });
      return { id: row.id, href: "/Calendar" };
    }
  };
}
