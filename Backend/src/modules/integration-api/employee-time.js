import { berlinDate, MINUTE } from "../../../../Engine/src/time-tracking/berlin.js";
import {
  confirmWorkDay, createWorkspaceProjectTime, editAbsence, editInterval, lockEmployeeTime, rangeValues, readWorkDays, reopenWorkDay
} from "../time-tracking/employee-time.service.js";
import { readWorkAccount, syncCompensatory, vacationAccount } from "../time-tracking/work-account.js";
import { saveSnap, snapDay } from "../time-tracking/project-snap.service.js";
import { projectAccessWhere } from "../../middleware/resourceAuthorization.middleware.js";
import { checkVersion, target } from "./crm.js";
import { compact, hasFeature, invalidInput, missingResource, mutationConflict, pageRows, ServiceError } from "./input.js";

const approvedKinds = ["vacation", "compensatory"];
const timeUrl = "/Mitarbeiter";
const teamSelect = { id: true, userId: true, isActive: true, user: { select: { firstName: true, lastName: true } } };
const memberWhere = context => ({ tenantId: context.service.tenantId, isActive: true, user: { isActive: true, deletedAt: null } });

async function activeMember(db, context, userId, select = { id: true }) {
  const member = await db.tenantMembership.findFirst({ where: { userId, ...memberWhere(context) }, select });
  if (!member) missingResource();
  return member;
}

const summarize = day => ({
  date: day.date, targetMinutes: day.targetMinutes, netMinutes: day.netMinutes,
  differenceMinutes: day.differenceMinutes, revision: day.revision
});
const intervalDto = ({ id, version, kind, startAt, endAt, source }) => ({ id, version, kind, startAt, endAt, source });
const absenceDto = ({ id, version, kind, status, startAt, endAt, allDay }) => ({ id, version, kind, status, startAt, endAt, allDay });
const projectAccess = (context, project) => project && !project.deletedAt
  && (context.actor.role !== "user" || project.status === "active" || project.createdById === context.actor.id);

async function visibleProjects(db, context, ids) {
  if (!ids.length || !hasFeature(context, "work-preparation")) return new Set();
  const found = await db.project.findMany({
    where: { id: { in: ids }, deletedAt: null, ...projectAccessWhere(context.actor) }, select: { id: true }
  });
  return new Set(found.map(row => row.id));
}

async function ownTime(db, context, args) {
  const id = context.actor.id;
  const range = rangeValues(args.from, args.to, 31);
  const includeProjects = hasFeature(context, "work-preparation");
  const { days } = await readWorkDays(db, id, range, { includeProjects });
  const ids = [...new Set(days.flatMap(day => day.projects.map(project => project.projectId)).filter(Boolean))];
  const visible = await visibleProjects(db, context, ids);
  const { movements, ...account } = await readWorkAccount(db, id, range, days);
  const year = Number(args.to.slice(0, 4));
  const vacation = await vacationAccount(db, id, year, `${year}-12-31`);
  return {
    days: days.map(day => ({
      ...summarize(day), status: day.status, startAt: day.startAt, endAt: day.endAt,
      grossMinutes: day.grossMinutes, breakMinutes: day.breakMinutes,
      intervals: day.intervals.slice(0, 35).map(intervalDto),
      projects: day.projects.filter(project => !project.projectId || visible.has(project.projectId)).slice(0, 35)
        .map(row => ({ id: row.id, projectId: row.projectId, workType: row.workType,
          startedAt: row.startedAt, endedAt: row.endedAt, minutes: row.duration,
          originalMinutes: row.original?.duration ?? row.duration })),
      review: day.review.filter(code => code !== "work-during-absence"), blocking: day.blocking,
      needsReconfirmation: day.needsReconfirmation
    })),
    // Known requests are read separately from day credits, which can include protected categories.
    requests: (await db.employeeAbsence.findMany({
      where: { userId: id, kind: { in: approvedKinds }, startAt: { lt: range.endAt }, endAt: { gt: range.startAt } },
      take: 25, orderBy: [{ startAt: "asc" }, { id: "asc" }]
    })).map(absenceDto),
    account, vacation: vacation && { year, ...vacation }, timeZone: "Europe/Berlin"
  };
}

async function teamTime(db, context, args) {
  await activeMember(db, context, args.userId);
  const { days } = await readWorkDays(db, args.userId, rangeValues(args.from, args.to, 31), { includeProjects: false });
  return { userId: args.userId, days: days.map(summarize), timeZone: "Europe/Berlin" };
}

async function employeeList(db, context, args) {
  const { rows, nextCursor } = await pageRows(db.tenantMembership, memberWhere(context), teamSelect, args);
  return { items: rows.map(row => ({ id: row.id, userId: row.userId, active: row.isActive,
    name: [row.user.firstName, row.user.lastName].filter(Boolean).join(" ") })), nextCursor };
}

async function employeeProfile(db, context, args, salary) {
  const member = await activeMember(db, context, args.userId, { id: true, user: { select: { email: true } } });
  const row = await db.managementEmployeeProfile.findFirst({ where: { userId: args.userId, year: args.year },
    select: { updatedAt: true, ...(salary ? { annualSalary: true } : { vacationDays: true }) } });
  if (!row) missingResource();
  return { userId: args.userId, year: args.year, version: row.updatedAt, ...(salary
    ? { annualSalary: String(row.annualSalary), currency: "EUR" }
    : { vacationDays: Number(row.vacationDays), email: member.user.email }) };
}

async function timeReview(db, context, args) {
  await activeMember(db, context, args.userId);
  const range = rangeValues(args.from, args.to, 31);
  const { rows, nextCursor } = await pageRows(db.employeeAbsence, {
    userId: args.userId, kind: { in: approvedKinds }, status: "requested", startAt: { lt: range.endAt }, endAt: { gt: range.startAt }
  }, { id: true, kind: true, status: true, version: true, startAt: true, endAt: true, allDay: true }, args);
  return { items: rows.map(absenceDto), nextCursor };
}

async function snapOverview(db, context, date) {
  const data = await snapDay(db, context.actor.id, date);
  const ids = [...new Set(data.proposals.flatMap(proposal => proposal.source.map(row => row.projectId)).filter(Boolean))];
  const visible = await visibleProjects(db, context, ids);
  return { date, proposals: data.proposals.filter(proposal => proposal.source.every(row => !row.projectId || visible.has(row.projectId)))
    .slice(0, 25).map(({ fingerprint, dayRevision, allocations }) => ({
      fingerprint, dayRevision, allocations: allocations.slice(0, 20).map(row => ({
        id: row.id, projectId: row.projectId, startedAt: row.startedAt, endedAt: row.endedAt, minutes: row.duration
      }))
    })) };
}

const checkIntegerVersion = (row, value) => {
  if (!row) missingResource();
  if (row.version !== value) mutationConflict();
};
const recordResult = (row) => ({ id: row.id, href: timeUrl });
const reasonLabels = {
  "timer-correction": "Timer korrigiert", "missed-entry": "Nachtrag zur Arbeitszeit",
  "confirmed-record": "Arbeitszeit abgeglichen", "reviewed-request": "Antrag geprüft"
};

export async function planTime(db, context, operation, args, { executing }) {
  const review = operation === "time.approve";
  const userId = review ? args.userId : context.actor.id;
  if (review && userId === context.actor.id) throw new ServiceError(403, "OPERATION_FORBIDDEN");
  if (review) await activeMember(db, context, userId);
  if (executing) await lockEmployeeTime(db, context.service.tenantId, userId);
  const req = { user: context.actor, params: { id: args.id, date: args.date },
    body: { ...args, version: args.expectedVersion, reason: reasonLabels[args.reason] } };
  const id = args.id;
  const targets = [];
  if (operation === "time.write.own") {
    const prev = id && await db.workInterval.findFirst({ where: { id, userId, deletedAt: null } });
    if (id) {
      checkIntegerVersion(prev, args.expectedVersion);
      if (prev.kind !== args.kind) invalidInput();
      targets.push({ kind: "workInterval", id, version: prev.version });
    }
    const { action, startTime, endTime } = args;
    if ((action === "start" && (id || startTime || endTime || args.expectedVersion))
        || (action === "stop" && (!id || prev.endAt || prev.source !== "clock" || startTime || endTime))
        || (action === "edit" && (!startTime || !endTime || (args.expectedVersion !== undefined && !id)))) invalidInput();
    if (action === "edit" && (!(Date.parse(endTime) > Date.parse(startTime)) || Date.parse(endTime) > Date.now()
        || Date.parse(endTime) - Date.parse(startTime) > 48 * 60 * MINUTE)) invalidInput();
    if (action === "start" && await db.workInterval.findFirst({
      where: { userId, kind: args.kind, endAt: null, deletedAt: null }, select: { id: true }
    })) mutationConflict("TIME_OVERLAP");
    return { targets, before: prev ? intervalDto(prev) : {}, after: compact({ kind: args.kind, action, startTime, endTime, reason: req.body.reason }),
      apply: async () => recordResult((await editInterval(db, req, userId, action)).result) };
  }

  if (operation === "time.absences.write.own" || review) {
    const prev = id && await db.employeeAbsence.findFirst({ where: { id, userId, kind: { in: approvedKinds }, status: "requested" } });
    if (id) {
      checkIntegerVersion(prev, args.expectedVersion);
      targets.push({ kind: "absence", id, version: prev.version });
    } else if (args.expectedVersion !== undefined) invalidInput();
    if (!review) rangeValues(args.from, args.to, 31);
    req.body.allDay = true;
    return {
      targets, before: prev ? absenceDto(prev) : {},
      after: review ? { status: args.status, userId } : { kind: args.kind, from: args.from, to: args.to, status: "requested" },
      apply: async () => recordResult((await syncCompensatory(db, req, userId, await editAbsence(db, req, userId, review ? "review" : "edit"))).result)
    };
  }

  if (operation === "time.days.write.own") {
    const { date, revision, action } = args;
    const { days: [day] } = await readWorkDays(db, userId, rangeValues(date, date));
    if (day.revision !== revision || (action === "reopen" && day.status !== "confirmed")) mutationConflict("TIME_DAY_STALE");
    if (action === "reopen" && !args.reason) invalidInput();
    if (action === "confirm" && day.managementConfirmationRequired && context.actor.role === "user") {
      throw new ServiceError(403, "OPERATION_FORBIDDEN");
    }
    const warnings = day.review.filter(code => code !== "work-during-absence");
    req.body.acknowledge = true;
    return {
      targets, before: { ...summarize(day), status: day.status, blocking: day.blocking },
      after: { date, action, warnings, reason: req.body.reason ?? null },
      apply: async () => recordResult((await (action === "confirm" ? confirmWorkDay : reopenWorkDay)(db, req, userId)).result)
    };
  }

  if (operation === "time.snap.write.own") {
    const snapshot = await snapOverview(db, context, args.date);
    const proposal = snapshot.proposals.find(row => row.fingerprint === args.fingerprint);
    if (!proposal) mutationConflict("TIME_SNAP_STALE");
    req.body.action = "apply";
    return { targets, before: {}, after: { date: args.date, proposal },
      apply: async () => recordResult((await saveSnap(db, req, userId)).result) };
  }

  const project = await db.project.findFirst({ where: { id: args.projectId, deletedAt: null, ...projectAccessWhere(context.actor) },
    select: { id: true, status: true, createdById: true, updatedAt: true } });
  if (!hasFeature(context, "work-preparation") || !projectAccess(context, project)) missingResource();
  const startAt = new Date(args.startTime), endAt = new Date(args.endTime);
  if (endAt > new Date() || endAt - startAt < MINUTE || endAt - startAt > 48 * 60 * MINUTE) invalidInput();
  if (await db.timeEntry.findFirst({
    where: { userId, startedAt: { lt: endAt }, OR: [{ endedAt: null }, { endedAt: { gt: startAt } }] }, select: { id: true }
  })) mutationConflict("TIME_OVERLAP");
  const range = rangeValues(berlinDate(startAt), berlinDate(+endAt - 1), 3);
  const { days } = await readWorkDays(db, userId, range, { includeProjects: false });
  if (days.some(day => day.status === "confirmed")) mutationConflict("TIME_DAY_CONFIRMED");
  req.authorizedProject = { id: project.id };
  return { targets: [target("project", project)], before: {}, after: { ...args, minutes: (endAt - startAt) / MINUTE },
    apply: async () => recordResult((await createWorkspaceProjectTime(db, req, userId)).result) };
}

export async function planEmployee(db, context, operation, args) {
  await activeMember(db, context, args.userId);
  const row = await db.managementEmployeeProfile.findFirst({ where: { userId: args.userId, year: args.year } });
  const creating = operation === "employee.create";
  if (creating && row) mutationConflict();
  if (!creating) checkVersion(row, args.expectedVersion);
  if (args.annualSalary !== undefined && !context.can("employee.read.compensation")) throw new ServiceError(403, "OPERATION_FORBIDDEN");
  const data = compact({ vacationDays: args.vacationDays, annualSalary: args.annualSalary });
  if (!Object.keys(data).length) invalidInput();
  return {
    targets: row ? [target("employeeProfile", row)] : [],
    before: row ? Object.fromEntries(Object.keys(data).map(key => [key, String(row[key])])) : {},
    after: { userId: args.userId, year: args.year, ...data },
    apply: async () => {
      const rowId = creating
        ? await db.managementEmployeeProfile.create({ data: { userId: args.userId, year: args.year, ...data }, select: { id: true } })
        : await db.managementEmployeeProfile.update({ where: { id: row.id, updatedAt: row.updatedAt }, data, select: { id: true } });
      return { id: rowId.id };
    }
  };
}

export const employeeTimeReads = {
  "time.read.own": ownTime,
  "time.read.team": teamTime,
  "time.read.snap": (db, context, args) => snapOverview(db, context, args.date),
  "time.review": timeReview,
  "employee.read.basic": employeeList,
  "employee.read.private": (db, context, args) => employeeProfile(db, context, args, false),
  "employee.read.compensation": (db, context, args) => employeeProfile(db, context, args, true)
};
