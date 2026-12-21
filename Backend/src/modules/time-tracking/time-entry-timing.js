export class TimeEntryTimingError extends Error {
    constructor(message) {
        super(message);
        this.name = "TimeEntryTimingError";
    }
}

const isProvided = value => value !== undefined && value !== null && value !== "";

const dateValue = (value, label) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw new TimeEntryTimingError(`${label} ist ungültig.`);
    return date;
};

const durationValue = (value, maxDuration) => {
    const duration = Number(value);
    if (!Number.isInteger(duration) || duration <= 0 || duration > maxDuration) {
        throw new TimeEntryTimingError("Die Dauer muss eine positive ganze Minutenzahl sein.");
    }
    return duration;
};

export function normalizeTimeEntryTiming(input = {}, {
    allowDurationOnly = false, allowSeconds = false, maxDuration = 24 * 60
} = {}) {
    const hasStart = isProvided(input.startTime);
    const hasEnd = isProvided(input.endTime);
    const hasDuration = isProvided(input.duration);

    if (allowDurationOnly && !hasStart && !hasEnd && hasDuration) {
        return { startedAt: null, endedAt: null, duration: durationValue(input.duration, maxDuration) };
    }

    if ([hasStart, hasEnd, hasDuration].filter(Boolean).length < 2) {
        throw new TimeEntryTimingError("Mindestens zwei Angaben aus Beginn, Ende und Dauer sind erforderlich.");
    }

    let startedAt = hasStart ? dateValue(input.startTime, "Beginn") : null;
    let endedAt = hasEnd ? dateValue(input.endTime, "Ende") : null;
    let duration = hasDuration ? durationValue(input.duration, maxDuration) : null;

    if (startedAt && endedAt) {
        const elapsed = (endedAt.getTime() - startedAt.getTime()) / 60_000;
        if ((!allowSeconds && !Number.isInteger(elapsed)) || elapsed < 1 || elapsed > maxDuration) {
            throw new TimeEntryTimingError(allowSeconds
                ? "Das Ende muss mindestens eine Minute nach dem Beginn liegen und die zulässige Dauer einhalten."
                : "Das Ende muss nach dem Beginn liegen und auf einer vollen Minute enden.");
        }
        if (duration !== null && duration !== elapsed) {
            throw new TimeEntryTimingError("Beginn, Ende und Dauer widersprechen sich.");
        }
        duration = Math.floor(elapsed);
    } else if (startedAt && duration !== null) {
        endedAt = new Date(startedAt.getTime() + duration * 60_000);
    } else if (endedAt && duration !== null) {
        startedAt = new Date(endedAt.getTime() - duration * 60_000);
    }

    return { startedAt, endedAt, duration };
}
