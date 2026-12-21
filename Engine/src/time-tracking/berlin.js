export const MINUTE = 60_000;
const dayMs = 86_400_000;
const wallClock = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});

export const berlinLocal = instant => wallClock.format(new Date(instant)).replace(" ", "T");
export const berlinDate = instant => berlinLocal(instant).slice(0, 10);
export const dateKey = date => new Date(date).toISOString().slice(0, 10);
export const dateAtUtc = date => new Date(`${date}T00:00:00.000Z`);
export const addDays = (date, count) => dateKey(dateAtUtc(date).getTime() + count * dayMs);
export const daysBetween = (from, to) => (dateAtUtc(to) - dateAtUtc(from)) / dayMs;
export const weekdayOf = date => dateAtUtc(date).getUTCDay();

export function isDateKey(value) {
    return typeof value === "string" && /^(20\d\d|21\d\d|2200)-\d\d-\d\d$/.test(value)
        && !Number.isNaN(+dateAtUtc(value)) && dateKey(dateAtUtc(value)) === value;
}

export function berlinInstants(local) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return [];
    const asUtc = Date.parse(`${local}Z`);
    return [60, 120].map(offset => new Date(asUtc - offset * MINUTE))
        .filter(instant => !Number.isNaN(+instant) && berlinLocal(instant) === local)
        .sort((a, b) => a - b);
}

export const berlinMidnight = date => berlinInstants(`${date}T00:00`)[0];

export function mondayOf(date) {
    return addDays(date, -((weekdayOf(date) + 6) % 7));
}

export function calendarWeek(date) {
    const thursday = addDays(mondayOf(date), 3);
    const year = thursday.slice(0, 4);
    return { year: Number(year), week: 1 + daysBetween(mondayOf(`${year}-01-04`), mondayOf(date)) / 7 };
}
