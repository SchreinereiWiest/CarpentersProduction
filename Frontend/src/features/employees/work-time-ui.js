import axios from "axios";
import { addDays, berlinDate, berlinInstants, berlinLocal, dateAtUtc, MINUTE } from "@Engine/time-tracking/berlin.js";

export const absenceLabels = {
    vacation: "Urlaub", sick: "Krankheit", compensatory: "Freizeitausgleich", other: "Sonstige Abwesenheit",
    "company-closed": "Betriebsfrei", holiday: "Feiertag"
};
export const absenceStatus = { requested: "Beantragt", confirmed: "Bestätigt", rejected: "Abgelehnt" };
export const dayStatus = {
    incomplete: "Unvollständig", review: "Prüfen", confirmed: "Bestätigt", planned: "Geplant", free: "Frei"
};
export const timeWarnings = {
    "daily-limit": "Mehr als 10 Stunden Nettoarbeitszeit.",
    "daily-average": "Mehr als 8 Stunden Nettoarbeitszeit. Den Ausgleichszeitraum prüfen.",
    "break-length": "Die erfassten Ruhepausen erreichen die erforderliche Dauer nicht.",
    "break-interruption": "Mehr als 6 Stunden Arbeit zwischen anerkennungsfähigen Ruhepausen.",
    "rest-period": "Weniger als 11 Stunden Ruhezeit seit dem vorherigen Arbeitstag.",
    "work-gap": "Der Tagesverlauf enthält ungeklärte Zwischenräume.",
    "open-project": "Eine Projektbuchung läuft noch.",
    "project-during-break": "Projektzeit überschneidet sich mit einer erfassten Pause.",
    "work-during-absence": "Arbeit überschneidet sich mit einer bestätigten Abwesenheit.",
    "open-interval": "Arbeitszeit oder Pause läuft noch.",
    "missing-work": "Für diesen Solltag fehlt erfasste Arbeitszeit.",
    "pause-outside-workday": "Eine Pause liegt außerhalb des erfassten Arbeitsrahmens."
};
const buttonBase = "ui-button min-h-11 text-sm";
export const buttonClass = buttonBase;
export const primaryClass = `${buttonBase} ui-button--primary`;
export const fieldClass = "work-time-field min-h-11 w-full rounded-lg px-3 py-2";
const dateFormatter = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" });
export const dayLabel = date => dateFormatter.format(dateAtUtc(date));
export const clock = value => value ? berlinLocal(value).slice(11) : "–";
export function hoursMinutes(value, signed = false) {
    if (value == null) return "–";
    const absolute = Math.abs(value);
    const sign = value < 0 ? "−" : signed && value > 0 ? "+" : "";
    return `${sign}${Math.floor(absolute / 60)}:${String(absolute % 60).padStart(2, "0")}`;
}
export const lastDayOfMonth = month => {
    const first = dateAtUtc(`${month}-01`);
    first.setUTCMonth(first.getUTCMonth() + 1);
    return addDays(first.toISOString().slice(0, 10), -1);
};
export const errorText = error => error.response?.data?.message || error.response?.data?.error || error.message || "Die Anfrage ist fehlgeschlagen.";
export const workTimePath = "/api/time/work";

export function lastBookedEnd(day) {
    const finished = [
        ...day.intervals.filter(row => row.endAt).map(row => row.portion?.endAt ?? row.endAt),
        ...day.projects.map(row => row.endedAt),
        ...day.absences.filter(row => row.status === "confirmed" && !row.allDay).map(row => row.endAt)
    ].filter(value => value && berlinDate(value) === day.date);
    const last = finished.reduce((latest, value) => latest == null || Date.parse(value) > Date.parse(latest) ? value : latest, null);
    return last ?? null;
}

export const rangeClock = (date, value) => value && berlinDate(value) > date ? "24:00" : clock(value);
export const minuteLabel = value => new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 }).format(value);

export function requestKey() {
    if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function workTimeWrite(method, path, data, userId, requestId) {
    return axios.request({
        method, url: `${workTimePath}${path}`, params: { userId }, data,
        headers: { "Idempotency-Key": requestId ?? requestKey() }
    });
}

export function assignSegments(startAt, duration, periods) {
    let remaining = duration;
    const segments = [];
    for (const period of periods) {
        const start = Math.max(+new Date(period.startAt), +startAt);
        const length = Math.min(remaining, Math.floor((+new Date(period.endAt) - start) / MINUTE));
        if (length <= 0) continue;
        segments.push({
            startTime: new Date(start).toISOString(),
            endTime: new Date(start + length * MINUTE).toISOString(), duration: length
        });
        remaining -= length;
        if (!remaining) return segments;
    }
    throw new Error("Ab dem gewählten Beginn reicht die erfasste Arbeitszeit für diese Zuordnung nicht aus.");
}

export function wallInstant(value, choice, original) {
    if (original && berlinLocal(original) === value && choice == null) return new Date(original);
    const candidates = berlinInstants(value);
    if (!candidates.length) throw new Error("Diese Berliner Ortszeit existiert nicht. Bitte Datum und Uhrzeit prüfen.");
    if (candidates.length > 1 && choice == null) throw new Error("Diese Uhrzeit kommt zweimal vor. Bitte die passende Stunde auswählen.");
    return candidates[Number(choice ?? 0)];
}
