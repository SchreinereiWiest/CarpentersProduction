import { addDays, berlinDate, berlinMidnight, MINUTE } from "../../../../Engine/src/time-tracking/berlin.js";
import { plannedBlocks, recurringDayOff, scheduleDay } from "../../../../Engine/src/time-tracking/work-schedule.js";

export const absenceKinds = ["vacation", "sick", "compensatory", "other", "company-closed", "holiday"];
const time = value => new Date(value).getTime();

export function intersection(a, b) {
    const startAt = new Date(Math.max(time(a.startAt), time(b.startAt)));
    const endAt = new Date(Math.min(time(a.endAt), time(b.endAt)));
    return startAt < endAt ? { startAt, endAt } : null;
}

function difference(ranges, exclusions) {
    return exclusions.reduce((remaining, exclusion) => remaining.flatMap(range => {
        const overlap = intersection(range, exclusion);
        if (!overlap) return [range];
        const fragments = [];
        if (range.startAt < overlap.startAt) fragments.push({ startAt: range.startAt, endAt: overlap.startAt });
        if (overlap.endAt < range.endAt) fragments.push({ startAt: overlap.endAt, endAt: range.endAt });
        return fragments;
    }), ranges);
}

function union(ranges) {
    const result = [];
    for (const range of [...ranges].sort((a, b) => a.startAt - b.startAt)) {
        const last = result.at(-1);
        if (!last || last.endAt < range.startAt) result.push({ ...range });
        else if (last.endAt < range.endAt) last.endAt = range.endAt;
    }
    return result;
}

const elapsed = ({ startAt, endAt }) => (endAt - startAt) / MINUTE;
const actualMinutes = ranges => ranges.reduce((sum, range) => sum + elapsed(range), 0);
const minutes = ranges => Math.floor(actualMinutes(ranges));

function recordedRange(day, row, endLimit) {
    return intersection(row, {
        startAt: berlinMidnight(day.date),
        endAt: new Date(Math.min(+berlinMidnight(addDays(day.date, 1)), +endLimit))
    });
}

const dayExclusions = day => [
    ...day.intervals.filter(row => row.kind === "break" && row.endAt),
    ...day.absences.filter(row => row.status === "confirmed")
];

function finishedProjects(day, now) {
    return day.projects.filter(row => row.startedAt && row.endedAt && row.duration > 0
        && time(row.startedAt) < time(row.endedAt) && time(row.endedAt) <= +now);
}

export function projectGaps(day, now) {
    const projects = union(finishedProjects(day, now).map(row =>
        recordedRange(day, { startAt: row.startedAt, endAt: row.endedAt }, now)
    ).filter(Boolean));
    const betweenProjects = projects.length > 1 ? [{
        startAt: projects[0].startAt, endAt: projects.at(-1).endAt
    }] : [];
    const work = day.netIntervals.map(row => recordedRange(day, row, now)).filter(Boolean);
    return difference(union([...betweenProjects, ...work]), [...projects, ...dayExclusions(day)])
        .map(row => {
            const additionalMinutes = actualMinutes(difference([row], work));
            return {
                ...row, key: `${+row.startAt}:${+row.endAt}`, minutes: elapsed(row),
                covered: additionalMinutes === 0, additionalMinutes
            };
        });
}

export function workDraftForDay(day, now, selectedGaps = []) {
    const projectRows = finishedProjects(day, now).map(row => ({ id: row.id, ...(row.original ?? row) }));
    const projects = projectRows.map(({ id, startedAt, endedAt, duration }) => ({
        id, startedAt, endedAt, duration
    }));
    const phases = projects.map(row => recordedRange(day, { startAt: row.startedAt, endAt: row.endedAt }, now)).filter(Boolean);
    const gaps = projectGaps(day, now);
    const selected = gaps.filter(gap => selectedGaps.includes(gap.key));
    const work = day.intervals.filter(row => row.kind === "work");
    const hasOpenIntervals = day.intervals.some(row => !row.endAt);
    const existing = work.map(row => recordedRange(day, { startAt: row.startAt, endAt: row.endAt ?? now }, now)).filter(Boolean);
    const excluded = dayExclusions(day);
    const exclusions = [...existing, ...excluded];
    const intervals = hasOpenIntervals ? [] : difference(union([...phases, ...selected]), exclusions);
    return {
        intervals, projects, gaps, hasOpenIntervals, netMinutes: actualMinutes(union([...day.netIntervals, ...intervals])),
        exclusions: excluded.map(({ id, startAt, endAt }) => ({ id, startAt, endAt }))
    };
}

function statutoryWarnings(work, breaks, netMinutes, previousEnd, hasRestBoundary) {
    const warnings = [];
    if (netMinutes > 600) warnings.push("daily-limit");
    else if (netMinutes > 480) warnings.push("daily-average");
    const start = work[0]?.startAt;
    const end = work.at(-1)?.endAt;
    const qualifying = breaks.filter(pause => elapsed(pause) >= 15 && pause.startAt > start && pause.endAt < end);
    const required = netMinutes > 540 ? 45 : netMinutes > 360 ? 30 : 0;
    if (actualMinutes(qualifying) < required) warnings.push("break-length");
    let lastPauseEnd = start;
    for (const pause of [...qualifying, { startAt: end, endAt: end }]) {
        const section = { startAt: lastPauseEnd, endAt: pause.startAt };
        if (actualMinutes(work.map(range => intersection(range, section)).filter(Boolean)) > 360) {
            warnings.push("break-interruption");
            break;
        }
        lastPauseEnd = pause.endAt;
    }
    if (hasRestBoundary && previousEnd && (start - previousEnd) / MINUTE < 660) warnings.push("rest-period");
    return warnings;
}

export function projectMinutesInRange(entry, bounds) {
    if (!entry.startedAt || !entry.endedAt || entry.startedAt >= entry.endedAt) return 0;
    const span = { startAt: entry.startedAt, endAt: entry.endedAt };
    const part = intersection(span, bounds);
    if (!part) return 0;
    const length = span.endAt - span.startAt;
    return Math.floor(entry.duration * (part.endAt - span.startAt) / length) -
        Math.floor(entry.duration * (part.startAt - span.startAt) / length);
}

export function summarizeWorkDay(date, { intervals, projects, openProjects, absences, personal, company, previous, now }) {
    const bounds = { startAt: berlinMidnight(date), endAt: berlinMidnight(addDays(date, 1)) };
    const present = intervals
        .map(row => ({ row, portion: intersection({ startAt: row.startAt, endAt: row.endAt ?? now }, bounds) }))
        .filter(({ row, portion }) => portion || (!row.endAt && row.startAt >= bounds.startAt && row.startAt < bounds.endAt));
    const actual = present.filter(({ row }) => row.kind === "work");
    const gross = union(actual.map(({ portion }) => portion).filter(Boolean));
    const pauses = present.filter(({ row }) => row.kind === "break");
    const pauseRanges = union(pauses.map(({ portion }) => portion).filter(Boolean));
    const net = difference(gross, pauseRanges);
    const startAt = gross[0]?.startAt ?? actual[0]?.row.startAt ?? null;
    const hasOpen = present.some(({ row }) => !row.endAt);
    const endAt = actual.some(({ row }) => !row.endAt) ? null : gross.at(-1)?.endAt ?? null;
    const netMinutes = minutes(net);
    const plan = scheduleDay(personal?.week ?? company.settings.workWeek, date);
    const recurring = recurringDayOff(company.settings, date);
    const dayAbsences = absences.filter(absence => intersection(absence, bounds));
    if (recurring && !dayAbsences.some(item => item.kind === "company-closed" && item.allDay)) {
        dayAbsences.push({ id: recurring.id, kind: "company-closed", status: "confirmed", allDay: true, ...bounds });
    }
    const approved = dayAbsences.filter(item => item.status === "confirmed");
    const closures = approved.filter(item => ["company-closed", "holiday"].includes(item.kind));
    const scheduled = difference(plannedBlocks(plan, date), closures);
    const targetMinutes = minutes(scheduled);
    let creditable = difference(scheduled, net);
    const absenceCredits = [];
    for (const absence of [...approved].sort((a, b) => absenceKinds.indexOf(a.kind) - absenceKinds.indexOf(b.kind))) {
        if (!["vacation", "sick", "compensatory"].includes(absence.kind)) continue;
        const covered = creditable.map(range => intersection(range, absence)).filter(Boolean);
        const credit = minutes(covered);
        if (credit) absenceCredits.push({ id: absence.id, kind: absence.kind, minutes: credit });
        creditable = difference(creditable, covered);
    }
    const credited = absenceCredits.reduce((sum, entry) => sum + entry.minutes, 0);
    const associated = projects.filter(project => project.startedAt < bounds.endAt && (!project.endedAt || project.endedAt > bounds.startAt));
    const projectMinutes = associated.reduce((sum, entry) => sum + projectMinutesInRange(entry, bounds), 0);
    const projectCoverage = associated.filter(entry => entry.endedAt)
        .map(entry => ({ startAt: entry.startedAt, endAt: entry.endedAt }));
    const gaps = gross.length ? difference([{ startAt: gross[0].startAt, endAt: gross.at(-1).endAt }], [...gross, ...pauseRanges]) : [];
    const first = actual[0]?.row;
    const previousEnd = previous.filter(value => value <= startAt).at(-1);
    const review = new Set(statutoryWarnings(net, pauseRanges, actualMinutes(net), previousEnd, first && berlinDate(first.startAt) === date));
    const overnight = actual.filter(({ row }) => row.endAt && row.endAt > bounds.endAt && row.startAt >= bounds.startAt);
    for (const { row } of overnight) {
        const shiftPauses = union(intervals.filter(item => item.kind === "break")
            .map(item => intersection({ startAt: item.startAt, endAt: item.endAt ?? now }, row)).filter(Boolean));
        const overnightNet = difference([{ startAt: row.startAt, endAt: row.endAt }], shiftPauses);
        for (const warning of statutoryWarnings(overnightNet, shiftPauses, actualMinutes(overnightNet), null, false)) review.add(warning);
    }
    if (gaps.length) review.add("work-gap");
    if (associated.some(project => !project.endedAt)) review.add("open-project");
    if (associated.some(project => project.endedAt && pauseRanges.some(pause => intersection(pause, {
        startAt: project.startedAt, endAt: project.endedAt
    })))) review.add("project-during-break");
    if (approved.some(absence => !closures.includes(absence) && net.some(range => intersection(range, absence)))) {
        review.add("work-during-absence");
    }

    const missing = !startAt && targetMinutes > credited && date <= berlinDate(now);
    const confirmedAbsence = approved.length > 0;
    const workRecorded = Boolean(startAt);
    const blocking = [];
    if (hasOpen) blocking.push("open-interval");
    if (missing) blocking.push("missing-work");
    if (pauses.some(({ portion }) => portion && (!gross.length || portion.startAt < gross[0].startAt || portion.endAt > gross.at(-1).endAt))) {
        blocking.push("pause-outside-workday");
    }
    return {
        date, startAt, endAt, grossMinutes: minutes(gross), breakMinutes: minutes(pauseRanges),
        netMinutes, targetMinutes, differenceMinutes: netMinutes - targetMinutes,
        projectMinutes, unallocatedMinutes: minutes(difference(net, projectCoverage)),
        openProjectMinutes: openProjects.reduce((sum, entry) => sum + entry.duration, 0),
        intervals: present.map(({ row, portion }) => ({ ...row, portion })),
        netIntervals: net, projects: associated, absences: dayAbsences, absenceCredits, gaps, review: [...review], blocking,
        workRecorded, confirmedAbsence, plan, planVersion: personal?.id ?? company.id,
        status: blocking.length ? "incomplete" : workRecorded || confirmedAbsence
            ? "review" : targetMinutes > 0 ? "planned" : "free"
    };
}

export function workDaySnapshot(day) {
    return {
        date: day.date, startAt: day.startAt, endAt: day.endAt, netMinutes: day.netMinutes,
        breakMinutes: day.breakMinutes, grossMinutes: day.grossMinutes, targetMinutes: day.targetMinutes,
        differenceMinutes: day.differenceMinutes, planVersion: day.planVersion,
        intervals: day.intervals.map(({ id, version, kind, source, startAt, endAt, portion }) =>
            ({ id, version, kind, source, startAt, endAt, portion })),
        absences: day.absences.filter(item => item.status === "confirmed")
            .map(({ id, kind, status, startAt, endAt, allDay }) => ({ id, kind, status, startAt, endAt, allDay })),
        absenceCredits: day.absenceCredits, netIntervals: day.netIntervals,
        review: day.review.filter(warning => !["open-project", "project-during-break"].includes(warning))
    };
}
