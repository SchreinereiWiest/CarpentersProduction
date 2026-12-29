import { createHash } from "node:crypto";
import prisma, { systemPrisma } from "../../infrastructure/database/prisma.js";
import {
    addDays, berlinDate, berlinMidnight, dateAtUtc, dateKey, daysBetween, isDateKey, MINUTE
} from "../../../../Engine/src/time-tracking/berlin.js";
import { clockMinutes } from "../../../../Engine/src/time-tracking/work-schedule.js";
import { companySchedules } from "./company-work-schedule.js";
import { normalizeTimeEntryTiming, TimeEntryTimingError } from "./time-entry-timing.js";
import { effectiveProjectTime } from "./effective-project-time.js";
import { absenceKinds, summarizeWorkDay, workDaySnapshot, workDraftForDay } from "./work-day.js";

const uuidPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
export const mayManageTime = user => ["manager", "admin"].includes(user.role);
export const timeError = (message, status = 400) => Object.assign(new Error(message), { status });
const json = value => JSON.parse(JSON.stringify(value));
function orderedJson(value) {
    if (Array.isArray(value)) return value.map(orderedJson);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, orderedJson(value[key])]));
}
export const sameData = (a, b) => JSON.stringify(orderedJson(json(a))) === JSON.stringify(orderedJson(json(b)));
const conflict = () => timeError("Die Daten wurden zwischenzeitlich geändert. Bitte neu laden.", 409);

export function requiredId(value) {
    if (typeof value !== "string" || !uuidPattern.test(value)) throw timeError("Ungültige ID.");
    return value;
}

export function requiredDate(value) {
    if (!isDateKey(value)) throw timeError("Ungültiger Kalendertag.");
    return value;
}

export function rangeValues(from, to, limit = 366) {
    requiredDate(from);
    requiredDate(to);
    const length = daysBetween(from, to) + 1;
    if (length < 1 || length > limit) throw timeError(`Der Zeitraum muss zwischen 1 und ${limit} Tagen umfassen.`);
    return { from, to, length, startAt: berlinMidnight(from), endAt: berlinMidnight(addDays(to, 1)) };
}

export async function timeEmployee(req, { manager = false } = {}) {
    const userId = requiredId(req.query.userId ?? req.user.id);
    if ((manager || userId !== req.user.id) && !mayManageTime(req.user)) {
        throw timeError("Für diese Mitarbeiterdaten fehlt die Berechtigung.", 403);
    }
    const membership = await systemPrisma.tenantMembership.findFirst({
        where: { tenantId: req.tenant.id, userId },
        select: { isActive: true, user: { select: { id: true, firstName: true, lastName: true, login: true } } }
    });
    if (!membership) throw timeError("Mitarbeiter wurde in diesem Unternehmen nicht gefunden.", 404);
    return membership.user;
}

export const snapshotTransaction = operation => prisma.$transaction(operation, { isolationLevel: "RepeatableRead", timeout: 15_000 });

export async function readWorkDays(db, userId, range, { now = new Date(), includeProjects = true, applyEffectiveProjects = true } = {}) {
    const { from, to, startAt, endAt, length } = range;
    const through = dateAtUtc(to);
    const span = { startAt: { lt: endAt }, endAt: { gt: startAt } };
    const followingMidnight = berlinMidnight(addDays(to, 2));
    const [intervals, previousRow, personal, companies, absences, calendar, revisions, projects, openProjects] = await Promise.all([
        db.workInterval.findMany({
            where: { userId, deletedAt: null, startAt: { lt: followingMidnight }, OR: [{ endAt: null }, { endAt: { gt: startAt } }] },
            orderBy: [{ startAt: "asc" }, { id: "asc" }]
        }),
        db.workInterval.findFirst({
            where: { userId, kind: "work", deletedAt: null, endAt: { lte: startAt } },
            orderBy: { endAt: "desc" }, select: { endAt: true }
        }),
        db.employeeSchedule.findMany({
            where: { userId, effectiveFrom: { lte: through }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: dateAtUtc(from) } }] },
            orderBy: { effectiveFrom: "desc" }
        }),
        companySchedules(db, through),
        db.employeeAbsence.findMany({ where: { userId, status: { not: "cancelled" }, ...span }, orderBy: [{ startAt: "asc" }, { id: "asc" }] }),
        db.calendarEvent.findMany({
            where: { ...span, OR: [{ type: { in: ["company-closed", "holiday"] } }, { type: "vacation", ownerUserId: userId }] },
            select: { id: true, type: true, startAt: true, endAt: true, allDay: true, description: true },
            orderBy: [{ startAt: "asc" }, { id: "asc" }]
        }),
        db.workDayRevision.findMany({
            where: { userId, date: { gte: dateAtUtc(from), lte: through } }, orderBy: { revision: "desc" }
        }),
        includeProjects ? db.timeEntry.findMany({
            where: { userId, startedAt: { lt: endAt }, OR: [{ endedAt: { gt: startAt } }, { endedAt: null }] },
            include: { project: { select: { id: true, title: true, projectNumber: true } } },
            orderBy: [{ startedAt: "asc" }, { id: "asc" }]
        }) : [],
        includeProjects ? db.timeEntry.findMany({
            where: { userId, startedAt: null, endedAt: null, duration: { gt: 0 } },
            include: { project: { select: { id: true, title: true, projectNumber: true } } },
            orderBy: { createdAt: "desc" }
        }) : []
    ]);
    const projectRows = applyEffectiveProjects ? await effectiveProjectTime(db, projects) : projects;
    const linkedEvents = new Set(absences.map(item => item.calendarEventId));
    const legacy = calendar.filter(event => !linkedEvents.has(event.id) && !event.description?.startsWith("[work-schedule:auto:"))
        .map(({ id, type, startAt, endAt, allDay }) => ({
            id, kind: type, startAt, endAt, allDay, source: "calendar", status: "confirmed"
        }));
    const previous = [previousRow?.endAt, ...intervals.filter(row => row.kind === "work").map(row => row.endAt)]
        .filter(Boolean).sort((a, b) => a - b);
    const byDate = new Map();
    for (const revision of revisions) {
        const date = dateKey(revision.date);
        if (!byDate.has(date)) byDate.set(date, []);
        byDate.get(date).push(revision);
    }
    const days = Array.from({ length }, (_, index) => {
        const date = addDays(from, index);
        const company = companies.find(version => dateKey(version.effectiveFrom) <= date) ?? companies.at(-1);
        const day = summarizeWorkDay(date, {
            intervals, projects: projectRows, openProjects, absences: [...absences, ...legacy], previous, now,
            personal: personal.find(version => dateKey(version.effectiveFrom) <= date
                && (!version.effectiveTo || date < dateKey(version.effectiveTo))),
            company: { ...company, id: `company:${dateKey(company.effectiveFrom)}` }
        });
        const history = byDate.get(date) ?? [];
        const latest = history[0];
        const lastConfirmed = history.find(item => item.status === "confirmed");
        const current = latest?.status === "confirmed" && sameData(workDaySnapshot(day), latest.snapshot);
        const revision = latest?.revision ?? 0;
        const draft = includeProjects ? workDraftForDay(day, now) : null;
        return {
            ...day, status: current ? "confirmed" : day.status, revision,
            ...(draft && { projectGaps: draft.gaps, workDraft: presentWorkDraft(draft, day, revision) }),
            managementConfirmationRequired: company.settings.managementConfirmationRequired === true,
            confirmedAt: current ? latest.createdAt : null, lastConfirmedAt: lastConfirmed?.createdAt ?? null,
            correctedAt: latest?.revision > 1 || (lastConfirmed && !current)
                ? (current || latest.status === "reopened" ? latest.createdAt : null) : null,
            needsReconfirmation: Boolean(lastConfirmed && !current)
        };
    });
    return {
        from, to, days, openProjects, schedules: personal, companyWeek: companies[0].settings.workWeek,
        companyPlans: companies.map(item => ({ effectiveFrom: dateKey(item.effectiveFrom), week: item.settings.workWeek }))
    };
}

function presentWorkDraft(draft, day, revision) {
    const { projects, exclusions, intervals, netMinutes, hasOpenIntervals } = draft;
    const gaps = draft.gaps.filter(gap => !gap.covered);
    const fingerprint = createHash("sha256").update(JSON.stringify({
        date: day.date, revision, projects, exclusions, intervals, gaps
    })).digest("hex");
    return { intervals, gaps, netMinutes, hasOpenIntervals, fingerprint };
}

export function lockEmployeeTime(db, tenantId, userId) {
    const lock = `employee-time:${tenantId}:${userId}`;
    return db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))::text`;
}

export async function timeMutation(req, userId, operation, handler) {
    const requestId = req.get("Idempotency-Key");
    if (requestId) requiredId(requestId);
    return prisma.$transaction(async db => {
        await lockEmployeeTime(db, req.tenant.id, userId);
        const key = createHash("sha256").update(JSON.stringify(orderedJson({
            userId, operation, params: req.params, body: req.body ?? {}
        }))).digest("hex");
        const receipt = requestId && await db.auditLog.findFirst({ where: { id: requestId } });
        if (receipt) {
            if (receipt.actorUserId !== req.user.id || receipt.metadata?.request !== key) throw conflict();
            return receipt.metadata.result;
        }
        const { result, before = null, after = result, reason = null } = await handler(db);
        await db.auditLog.create({
            data: {
                ...(requestId ? { id: requestId } : {}), actorUserId: req.user.id,
                action: `employee-time.${operation}`, entityType: "employee-time", entityId: result.id ?? null,
                metadata: json({ userId, before, after, reason, ...(requestId ? { request: key, result } : {}) })
            }
        });
        return result;
    }, { timeout: 15_000 });
}

export function checkVersion(row, supplied) {
    if (!row) throw timeError("Eintrag nicht gefunden.", 404);
    if (row.version !== supplied) throw conflict();
}

function instant(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
        || Number.isNaN(Date.parse(value)) || !isDateKey(berlinDate(value))
        || !isDateKey(value.slice(0, 10))) {
        throw timeError("Bitte einen gültigen Zeitpunkt mit Zeitzone angeben.");
    }
    return new Date(value);
}

function intervalTiming(input, options) {
    if (input.startTime) instant(input.startTime);
    if (input.endTime) instant(input.endTime);
    try {
        const { startedAt, endedAt } = normalizeTimeEntryTiming(input, options);
        return { startAt: startedAt, endAt: endedAt };
    } catch (error) {
        if (error instanceof TimeEntryTimingError) throw timeError(error.message);
        throw error;
    }
}

export function shortText(value, maxLength = 400) {
    return typeof value === "string" ? value.trim().slice(0, maxLength) || null : null;
}

function correctionReason(body, required) {
    const reason = shortText(body.reason);
    if (required && !reason) throw timeError("Bitte begründe die Änderung am bestätigten Arbeitstag.");
    return reason;
}

export async function reopenDays(db, userId, actorId, cuts, body) {
    const dates = new Set();
    for (const cut of cuts.filter(Boolean)) {
        const endAt = cut.endAt ?? new Date();
        if (endAt <= cut.startAt) continue;
        const to = berlinDate(endAt.getTime() - 1);
        for (let date = berlinDate(cut.startAt); date <= to; date = addDays(date, 1)) dates.add(date);
    }
    if (!dates.size) return shortText(body.reason);
    const rows = await db.workDayRevision.findMany({
        where: { userId, date: { in: [...dates].map(dateAtUtc) } }, orderBy: { revision: "desc" }, distinct: ["date"]
    });
    const confirmed = rows.filter(row => row.status === "confirmed");
    const reason = correctionReason(body, confirmed.length > 0);
    for (const row of confirmed) {
        await db.projectTimeSnap.updateMany({
            where: { userId, date: row.date, status: "applied" },
            data: { status: "stale", endedById: actorId, endedAt: new Date() }
        });
        await db.workDayRevision.create({
            data: {
                userId, actorId, date: row.date, revision: row.revision + 1,
                status: "reopened", snapshot: row.snapshot, reason
            }
        });
    }
    return reason;
}

async function ensureIntervalFits(db, userId, interval, id) {
    const collision = await db.workInterval.findFirst({
        where: {
            userId, deletedAt: null, kind: interval.kind, ...(id ? { id: { not: id } } : {}),
            ...(interval.endAt ? { startAt: { lt: interval.endAt } } : {}),
            OR: [{ endAt: null }, { endAt: { gt: interval.startAt } }]
        },
        select: { id: true }
    });
    if (collision) throw timeError("Dieser Zeitraum überschneidet sich mit einem anderen Eintrag derselben Art.", 409);
}

export async function editInterval(db, req, userId, action) {
    const input = req.body ?? {};
    const id = req.params.id && requiredId(req.params.id);
    const before = id && await db.workInterval.findFirst({ where: { id, userId, deletedAt: null } });
    if (id) checkVersion(before, input.version);
    if (before && action === "stop" && (before.source !== "clock" || before.endAt)) throw conflict();
    if (before && before.kind !== input.kind && action === "edit") throw timeError("Die Art eines Eintrags kann nicht gewechselt werden.");
    const kind = before?.kind ?? input.kind;
    if (!["work", "break"].includes(kind)) throw timeError("Bitte Arbeit oder Pause auswählen.");
    const now = new Date();
    const label = shortText(input.label, 150);
    let timing = { startAt: before?.startAt, endAt: before?.endAt };
    if (action === "start") timing = { startAt: now, endAt: null };
    if (action === "stop") timing.endAt = now;
    if (action === "edit") timing = intervalTiming(input, { allowSeconds: true, maxDuration: 48 * 60 });
    if (timing.startAt > now || timing.endAt > now) throw timeError("Tatsächliche Arbeits- und Pausenzeiten können nicht in der Zukunft liegen.");
    if (action === "stop" && timing.endAt - timing.startAt < MINUTE) throw timeError("Der Timer muss mindestens eine Minute laufen.");
    if (action !== "delete" && timing.endAt && timing.endAt - timing.startAt > 48 * 60 * MINUTE) {
        throw timeError("Bitte den Zeitraum des Timers korrigieren. Ein Arbeitsintervall darf höchstens 48 Stunden umfassen.");
    }
    const data = action === "delete"
        ? { deletedAt: now }
        : { ...timing, label: action === "stop" ? before.label : label, kind, source: before?.source ?? (action === "start" ? "clock" : "manual") };
    if (action !== "delete") await ensureIntervalFits(db, userId, { ...timing, kind }, id);
    const reason = await reopenDays(db, userId, req.user.id, [before, action === "delete" ? null : timing], input);
    const result = id
        ? await db.workInterval.update({ where: { id }, data: { ...data, version: { increment: 1 } } })
        : await db.workInterval.create({ data: { userId, ...data } });
    return { result, before: before || null, reason };
}

function absenceTiming(body) {
    if (body.allDay === true) {
        const range = rangeValues(body.from, body.to, 366);
        return { startAt: range.startAt, endAt: range.endAt, allDay: true };
    }
    const startAt = instant(body.startTime);
    const endAt = instant(body.endTime);
    if (endAt <= startAt || daysBetween(berlinDate(startAt), berlinDate(endAt)) > 366) {
        throw timeError("Das Ende muss nach dem Beginn liegen. Höchstdauer: 366 Tage.");
    }
    return { startAt, endAt, allDay: false };
}

export async function editAbsence(db, req, userId, action) {
    const input = req.body ?? {};
    const id = req.params.id && requiredId(req.params.id);
    const before = id && await db.employeeAbsence.findFirst({ where: { id, userId, status: { not: "cancelled" } } });
    if (id) checkVersion(before, input.version);
    const manager = mayManageTime(req.user);
    if (before?.status === "confirmed" && !manager) throw timeError("Bestätigte Abwesenheiten kann die Leitung korrigieren.", 403);
    if (action === "review" && !manager) throw timeError("Nur die Leitung darf Abwesenheiten freigeben.", 403);
    if (action === "review" && (!["confirmed", "rejected"].includes(input.status) || before.status !== "requested")) throw conflict();
    const kind = action === "edit" ? input.kind : before.kind;
    if (!absenceKinds.includes(kind) || (!manager && ["company-closed", "holiday"].includes(kind))) {
        throw timeError("Diese Abwesenheitsart kann hier nicht erfasst werden.");
    }
    const status = action === "review" ? input.status : action === "delete" ? "cancelled"
        : (before?.status === "confirmed" ? "confirmed" : "requested");
    const timing = action === "edit" ? absenceTiming(input) : { startAt: before.startAt, endAt: before.endAt, allDay: before.allDay };
    if (["requested", "confirmed"].includes(status)) {
        const overlapping = await db.employeeAbsence.findFirst({
            where: {
                userId, ...(id ? { id: { not: id } } : {}), status: { in: ["requested", "confirmed"] },
                startAt: { lt: timing.endAt }, endAt: { gt: timing.startAt },
                kind: { notIn: ["company-closed", "holiday"] }
            }
        });
        const legacyVacation = kind === "vacation" && await db.calendarEvent.findFirst({
            where: {
                ownerUserId: userId, type: "vacation", employeeAbsence: null,
                startAt: { lt: timing.endAt }, endAt: { gt: timing.startAt }
            }, select: { id: true }
        });
        if (legacyVacation || (overlapping && !["company-closed", "holiday"].includes(kind))) {
            throw timeError("Für den Zeitraum liegt bereits eine Abwesenheit vor.", 409);
        }
    }
    const reason = await reopenDays(db, userId, req.user.id, [
        before?.status === "confirmed" ? before : null, status === "confirmed" ? timing : null
    ], input);
    const oldEventId = before?.calendarEventId;
    let calendarEventId = null;
    if (kind === "vacation" && status === "confirmed") {
        const data = { ...timing, scope: "personal", type: "vacation", title: "Urlaub", isPrivate: true };
        const event = oldEventId
            ? await db.calendarEvent.update({ where: { id: oldEventId }, data })
            : await db.calendarEvent.create({ data: { ...data, ownerUserId: userId, createdById: req.user.id } });
        calendarEventId = event.id;
    }
    const note = kind === "sick" ? null : action === "edit" ? shortText(input.note) : before.note;
    const data = { kind, status, ...timing, note, calendarEventId };
    const result = id
        ? await db.employeeAbsence.update({ where: { id }, data: { ...data, version: { increment: 1 } } })
        : await db.employeeAbsence.create({ data: { ...data, userId } });
    if (oldEventId && !calendarEventId) await db.calendarEvent.delete({ where: { id: oldEventId } });
    return { result, before: before || null, reason };
}

function validateWeek(week) {
    if (!Array.isArray(week) || week.length !== 7) throw timeError("Bitte eine Regelwoche mit sieben Tagen angeben.");
    return Array.from({ length: 7 }, (_, index) => {
        const weekday = (index + 1) % 7;
        const day = week.find(entry => entry?.weekday === weekday);
        if (!day || typeof day.enabled !== "boolean") throw timeError("Jeder Wochentag muss einmal angegeben werden.");
        if (!day.enabled) return { weekday, enabled: false, start: "07:00", end: "16:00", breaks: [] };
        if (!(clockMinutes(day.end) > clockMinutes(day.start)) || !Array.isArray(day.breaks) || day.breaks.length > 8) {
            throw timeError("Bitte gültige Sollzeiten und höchstens acht Pausen pro Tag angeben.");
        }
        let previous = day.start;
        const breaks = [...day.breaks].map(pause => {
            if (!pause || !(clockMinutes(pause.end) > clockMinutes(pause.start))) throw timeError("Eine Sollpause ist ungültig.");
            return { start: pause.start, end: pause.end };
        }).sort((a, b) => a.start.localeCompare(b.start));
        for (const pause of breaks) {
            if (pause.start < previous || pause.end > day.end) throw timeError("Sollpausen müssen überschneidungsfrei innerhalb der Sollzeit liegen.");
            previous = pause.end;
        }
        return { weekday, enabled: true, start: day.start, end: day.end, breaks };
    });
}

export async function savePersonalSchedule(db, req, userId) {
    const effectiveDate = requiredDate(req.body?.effectiveFrom);
    const until = req.body?.effectiveTo ? requiredDate(req.body.effectiveTo) : null;
    const effectiveFrom = dateAtUtc(effectiveDate);
    const effectiveTo = until ? dateAtUtc(until) : null;
    const week = validateWeek(req.body?.week);
    if (until && until <= effectiveDate) throw timeError("Das Gültigkeitsende muss nach dem Stichtag liegen.");
    const previous = await db.employeeSchedule.findFirst({ where: { userId }, orderBy: { effectiveFrom: "desc" } });
    if (previous && effectiveDate < berlinDate(new Date())) {
        throw timeError("Eine neue Planversion kann ab heute oder zu einem späteren Stichtag beginnen.", 409);
    }
    if (previous && effectiveFrom <= previous.effectiveFrom) {
        throw timeError("Der Stichtag muss nach der zuletzt gespeicherten Planversion liegen.", 409);
    }
    const confirmed = await db.workDayRevision.findFirst({
        where: { userId, date: { gte: effectiveFrom, ...(effectiveTo ? { lt: effectiveTo } : {}) }, status: "confirmed" },
        select: { id: true }
    });
    if (confirmed) throw timeError("Dieser Zeitraum enthält bereits bestätigte Tagesnachweise. Wähle einen späteren Stichtag.", 409);
    if (previous && (!previous.effectiveTo || effectiveFrom < previous.effectiveTo)) {
        await db.employeeSchedule.update({ where: { id: previous.id }, data: { effectiveTo: effectiveFrom } });
    }
    const result = await db.employeeSchedule.create({ data: { userId, effectiveFrom, effectiveTo, week, createdById: req.user.id } });
    return { result, before: previous };
}

export async function bookProjectWork(db, req, userId) {
    const date = requiredDate(req.params.date);
    const input = req.body ?? {};
    const now = new Date();
    if (date > berlinDate(now)) throw timeError("Die Arbeitszeit kann erst nach der geleisteten Arbeit gebucht werden.");
    const { days: [day] } = await readWorkDays(db, userId, rangeValues(date, date), { now });
    if (day.status === "confirmed") throw timeError("Bitte öffne den bestätigten Tag für eine Korrektur.", 409);
    if (input.fingerprint !== day.workDraft.fingerprint) throw conflict();
    if (!Array.isArray(input.gaps) || input.gaps.some(key => !day.workDraft.gaps.some(gap => gap.key === key))) throw conflict();
    if (input.acknowledge !== true) throw timeError("Bitte bestätige die tatsächlich geleistete Arbeit.");
    const draft = workDraftForDay(day, now, input.gaps);
    if (!draft.intervals.length) throw timeError("Für diesen Tag lässt sich keine zusätzliche Arbeitszeit übernehmen.", 409);
    const reason = correctionReason(input, day.needsReconfirmation);
    await reopenDays(db, userId, req.user.id, draft.intervals, input);
    const result = await db.workInterval.createManyAndReturn({
        data: draft.intervals.map(interval => ({
            userId, ...interval, kind: "work", source: "project-review", label: "Im Tagesabschluss übernommen"
        }))
    });
    return { result, reason, after: { intervals: result, projectEntries: draft.projects, confirmedGaps: input.gaps } };
}

export async function confirmWorkDay(db, req, userId) {
    const date = requiredDate(req.params.date);
    if (date > berlinDate(new Date())) throw timeError("Ein zukünftiger Tag kann noch nicht bestätigt werden.");
    const { days: [day] } = await readWorkDays(db, userId, rangeValues(date, date));
    if (day.revision !== req.body?.revision) throw conflict();
    if (day.status === "confirmed") {
        const result = await db.workDayRevision.findFirst({ where: { userId, date: dateAtUtc(date), revision: day.revision } });
        return { result };
    }
    if (day.managementConfirmationRequired && !mayManageTime(req.user)) {
        throw timeError("Für diesen Tag ist eine Bestätigung durch die Leitung erforderlich.", 403);
    }
    if (day.blocking.length) throw timeError("Bitte zuerst die offenen Arbeits- und Pausenzeiten prüfen.", 409);
    if (!day.workRecorded && !day.confirmedAbsence) throw timeError("Für diesen Tag liegen keine Arbeits- oder Abwesenheitsdaten vor.");
    if (day.review.length && req.body?.acknowledge !== true) throw timeError("Bitte bestätige, dass du die Hinweise geprüft hast.");
    const reason = correctionReason(req.body, day.needsReconfirmation);
    const result = await db.workDayRevision.create({
        data: {
            userId, actorId: req.user.id, date: dateAtUtc(date), revision: day.revision + 1,
            status: "confirmed", snapshot: json(workDaySnapshot(day)), reason
        }
    });
    return { result, reason };
}

export async function createWorkspaceProjectTime(db, req, userId) {
    const input = req.body ?? {};
    const workType = shortText(input.workType, 100);
    if (!workType) throw timeError("Bitte eine Tätigkeit auswählen.");
    const { startAt: startedAt, endAt: endedAt } = intervalTiming(input, { allowSeconds: true });
    const result = await db.timeEntry.create({
        data: {
            userId, projectId: req.authorizedProject?.id ?? null,
            workType, customWorkType: shortText(input.customWorkType, 150),
            startedAt, endedAt, duration: Math.floor((endedAt - startedAt) / MINUTE)
        }
    });
    return { result };
}

export async function reopenWorkDay(db, req, userId) {
    const date = requiredDate(req.params.date);
    const before = await db.workDayRevision.findFirst({
        where: { userId, date: dateAtUtc(date) }, orderBy: { revision: "desc" }
    });
    if (before?.status !== "confirmed" || before.revision !== req.body?.revision) throw conflict();
    const reason = correctionReason(req.body, true);
    await reopenDays(db, userId, req.user.id, [{ startAt: berlinMidnight(date), endAt: berlinMidnight(addDays(date, 1)) }], req.body);
    const result = await db.workDayRevision.findFirst({
        where: { userId, date: before.date }, orderBy: { revision: "desc" }
    });
    return { result, before, reason };
}

