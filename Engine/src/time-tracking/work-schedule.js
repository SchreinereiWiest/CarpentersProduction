import { berlinInstants, daysBetween, mondayOf, weekdayOf, isDateKey, MINUTE } from "./berlin.js";

const defaultBreaks = [
    { id: "morning-break", label: "Frühstückspause", start: "09:00", end: "09:15" },
    { id: "lunch-break", label: "Mittagspause", start: "12:00", end: "12:45" }
];
const weekdays = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const workingHours = { start: "07:00", end: "16:45" };
export const defaultWorkWeek = [1, 2, 3, 4, 5, 6, 0].map(weekday => ({
    weekday, label: weekdays[weekday], enabled: weekday >= 1 && weekday <= 5, ...workingHours,
    breaks: weekday >= 1 && weekday <= 5 ? defaultBreaks.map(entry => ({ ...entry })) : []
}));

export function normalizeCompanyWorkSchedule(settings) {
    settings ??= {};
    const fallbackHours = { ...workingHours, ...settings.workingHours };
    const breaks = Array.isArray(settings.breaks) ? settings.breaks : defaultBreaks;
    const week = Array.isArray(settings.workWeek) ? settings.workWeek : [];
    const workWeek = defaultWorkWeek.map(defaultDay => {
        const supplied = week.find(entry => Number(entry?.weekday) === defaultDay.weekday);
        const proposedBreaks = supplied
            ? (Array.isArray(supplied.breaks) ? supplied.breaks : breaks)
            : (defaultDay.enabled ? breaks : []);
        return {
            ...defaultDay,
            start: supplied ? supplied.start ?? defaultDay.start : fallbackHours.start,
            end: supplied ? supplied.end ?? defaultDay.end : fallbackHours.end,
            weekday: defaultDay.weekday,
            label: defaultDay.label,
            enabled: supplied?.enabled === undefined ? defaultDay.enabled : supplied.enabled !== false,
            breaks: proposedBreaks.map((entry, index) => ({
                id: String(entry?.id || `day-${defaultDay.weekday}-break-${index + 1}`),
                label: String(entry?.label || `Pause ${index + 1}`),
                start: String(entry?.start || "09:00"),
                end: String(entry?.end || "09:15")
            }))
        };
    });
    const specialWorkRules = (Array.isArray(settings.specialWorkRules) ? settings.specialWorkRules : []).map((entry, index) => ({
        id: String(entry?.id || `work-rule-${index + 1}`),
        label: String(entry?.label || `Sonderregel ${index + 1}`).trim(),
        kind: "recurring-day-off",
        enabled: entry?.enabled !== false,
        weekday: Math.min(6, Math.max(0, Number(entry?.weekday ?? 5))),
        intervalWeeks: Math.min(52, Math.max(1, Math.round(Number(entry?.intervalWeeks) || 2))),
        anchorDate: /^\d{4}-\d{2}-\d{2}$/.test(String(entry?.anchorDate || "")) ? entry.anchorDate : "2026-01-02"
    }));
    return { workWeek, specialWorkRules, managementConfirmationRequired: settings.managementConfirmationRequired === true };
}

export const clockMinutes = time => {
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN;
    const [hours, minutes] = time.split(":").map(Number);
    return hours * 60 + minutes;
};

export function scheduleDay(week, date) {
    return week.find(entry => entry.weekday === weekdayOf(date));
}

export function recurringDayOff(settings, date) {
    return settings.specialWorkRules.find(rule => {
        if (!rule.enabled || !isDateKey(rule.anchorDate) || rule.weekday !== weekdayOf(date)) return false;
        const distance = daysBetween(mondayOf(rule.anchorDate), mondayOf(date)) / 7;
        return distance % rule.intervalWeeks === 0;
    });
}

function scheduledInstant(date, clock) {
    const local = `${date}T${clock}`;
    const [instant] = berlinInstants(local);
    if (instant) return instant;
    const wall = Date.parse(`${local}Z`);
    for (let offset = 1; offset <= 120; offset += 1) {
        const candidate = new Date(wall + offset * MINUTE).toISOString().slice(0, 16);
        const [existing] = berlinInstants(candidate);
        if (existing) return existing;
    }
    return null;
}

export function plannedBlocks(day, date) {
    if (!day?.enabled) return [];
    const start = clockMinutes(day.start);
    const end = clockMinutes(day.end);
    if (!(end > start)) return [];
    const pauses = (day.breaks || [])
        .filter(pause => clockMinutes(pause.end) > clockMinutes(pause.start))
        .filter(pause => clockMinutes(pause.end) > start && clockMinutes(pause.start) < end)
        .sort((a, b) => a.start.localeCompare(b.start));
    const blocks = [];
    let cursor = day.start;
    const addBlock = (from, to) => {
        const startAt = scheduledInstant(date, from);
        const endAt = scheduledInstant(date, to);
        if (startAt && endAt && startAt < endAt) blocks.push({ startAt, endAt });
    };
    for (const pause of pauses) {
        if (pause.start > cursor) addBlock(cursor, pause.start);
        if (pause.end > cursor) cursor = pause.end;
        if (cursor >= day.end) break;
    }
    if (cursor < day.end) addBlock(cursor, day.end);
    return blocks;
}
