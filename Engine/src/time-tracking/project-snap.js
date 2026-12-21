import { berlinDate, MINUTE } from "./berlin.js";

const QUARTER = 15 * MINUTE;
const instant = value => new Date(value).getTime();
const optionsDefault = { maxGapMinutes: 10, maxShiftMinutes: 7 };

export function snapOptions(input = {}) {
    const maxGapMinutes = Number(input.maxGapMinutes ?? optionsDefault.maxGapMinutes);
    const maxShiftMinutes = Number(input.maxShiftMinutes ?? optionsDefault.maxShiftMinutes);
    if (!Number.isInteger(maxGapMinutes) || maxGapMinutes < 0 || maxGapMinutes > 15 ||
        !Number.isInteger(maxShiftMinutes) || maxShiftMinutes < 1 || maxShiftMinutes > 7) {
        throw new RangeError("Lücke 0–15 Minuten und Verschiebung 1–7 Minuten angeben.");
    }
    return { maxGapMinutes, maxShiftMinutes };
}

const nearbyQuarters = value => [...new Set([Math.floor(value / QUARTER), Math.ceil(value / QUARTER)])]
    .map(quarter => quarter * QUARTER);
const activeRange = entry => ({
    start: instant(entry.startedAt), end: entry.endedAt ? instant(entry.endedAt) : Infinity
});
const dateRange = entry => ({ start: instant(entry.startAt), end: instant(entry.endAt) });
const overlaps = (a, b) => a.start < b.end && b.start < a.end;
const covers = (a, b) => a.start <= b.start && a.end >= b.end;
export const projectSnapSource = entry => ({
    id: entry.id, projectId: entry.projectId ?? null, workType: entry.workType ?? null,
    customWorkType: entry.customWorkType ?? null, startedAt: new Date(entry.startedAt).toISOString(),
    endedAt: new Date(entry.endedAt).toISOString(), duration: entry.duration
});

function projectConflicts(entries, reserved, sources) {
    const sourceIds = new Set(sources.map(item => item.id));
    const reservedIds = new Set(reserved.map(item => item.id));
    return [...entries.filter(item => item.startedAt && !sourceIds.has(item.id) && !reservedIds.has(item.id)), ...reserved].map(activeRange);
}

export function projectSnapStillCovered({ date, source, allocations, entries, netIntervals, absences, reserved }) {
    const live = new Map(entries.filter(item => item.startedAt && item.endedAt).map(item => [item.id, item]));
    if (source.some(item => !live.has(item.id) || Object.entries(projectSnapSource(live.get(item.id)))
        .some(([key, value]) => item[key] !== value))) return false;
    const active = allocations.map(activeRange);
    if (!active.length || active.some(range => !(range.start < range.end) ||
        berlinDate(range.start) !== date || berlinDate(range.end - 1) !== date)) return false;
    const net = netIntervals.map(dateRange);
    const blocked = [...absences.filter(item => item.status === "confirmed").map(dateRange),
        ...projectConflicts(entries, reserved, source)];
    return active.every(range => net.some(phase => covers(phase, range)) && !blocked.some(block => overlaps(block, range)));
}

export function proposeQuarterHourSnap({ date, confirmed, entries, netIntervals, absences = [], reserved = [], options }) {
    if (!confirmed) return { proposals: [], reasons: ["unconfirmed"] };
    const limits = snapOptions(options);
    const proposals = [];
    const reasons = new Set();
    const ordered = entries.filter(entry => entry.startedAt).sort((a, b) => instant(a.startedAt) - instant(b.startedAt) ||
        a.id.localeCompare(b.id));
    const reservedIds = new Set(reserved.map(item => item.id));
    const work = netIntervals.map(dateRange);
    const excluded = absences.filter(absence => absence.status === "confirmed").map(dateRange);
    const maxShift = limits.maxShiftMinutes * MINUTE;
    let chain = [];

    function closeChain() {
        if (!chain.length) return;
        const entriesInChain = [chain[0].first, ...chain.map(edge => edge.next)];
        const a = activeRange(entriesInChain[0]);
        const b = activeRange(entriesInChain.at(-1));
        const conflicts = projectConflicts(ordered, reserved, entriesInChain);
        const permitted = (start, end) => berlinDate(start) === date && berlinDate(end - 1) === date
            && work.some(phase => covers(phase, { start, end }))
            && ![...excluded, ...conflicts].some(block => overlaps(block, { start, end }));
        const previousQuarter = nearbyQuarters(a.start).find(candidate => a.start - candidate <= maxShift);
        const nextQuarter = nearbyQuarters(b.end).reverse().find(candidate => candidate - b.end <= maxShift);
        const validStart = previousQuarter <= a.start && permitted(previousQuarter, b.end) ? previousQuarter : a.start;
        const validEnd = nextQuarter >= b.end && permitted(validStart, nextQuarter) ? nextQuarter : b.end;
        const edges = [validStart, ...chain.map(edge => edge.pivot), validEnd];
        const source = entriesInChain.map(projectSnapSource);
        const allocations = entriesInChain.map(({ id }, index) => {
            const start = edges[index];
            const end = edges[index + 1];
            return { id, startedAt: new Date(start).toISOString(), endedAt: new Date(end).toISOString(), duration: Math.floor((end - start) / MINUTE) };
        });
        if (allocations.every(item => item.duration > 0) && permitted(validStart, validEnd)) {
            const gaps = chain.map(({ gapStart, gapEnd }) => ({
                key: `${gapStart}:${gapEnd}`, startAt: new Date(gapStart).toISOString(), endAt: new Date(gapEnd).toISOString()
            }));
            proposals.push({ source, allocations, gaps, gapMinutes: chain.reduce((sum, edge) => sum + (edge.gapEnd - edge.gapStart) / MINUTE, 0) });
        }
        chain = [];
    }

    for (let index = 0; index + 1 < ordered.length; index += 1) {
        const first = ordered[index];
        const next = ordered[index + 1];
        const a = activeRange(first);
        const b = activeRange(next);
        if (!first.endedAt || !next.endedAt || reservedIds.has(first.id) || reservedIds.has(next.id)) {
            closeChain();
            continue;
        }
        const span = { start: a.start, end: b.end };
        const gap = b.start - a.end;
        const shift = pivot => Math.max(Math.abs(pivot - a.end), Math.abs(pivot - b.start));
        const pivot = nearbyQuarters(a.end).filter(value => shift(value) <= maxShift && value - a.start >= MINUTE && b.end - value >= MINUTE)
            .sort((left, right) => shift(left) - shift(right))[0];
        let reason;
        if (berlinDate(span.start) !== date || berlinDate(span.end - 1) !== date) reason = "other-day";
        else if (gap < 0 || projectConflicts(ordered, reserved, [first, next]).some(block => overlaps(block, span))) reason = "overlap";
        else if (gap > limits.maxGapMinutes * MINUTE) reason = "gap";
        else if (gap > 0 && !work.some(phase => covers(phase, span))) reason = "coverage";
        else if (gap > 0 && excluded.some(block => overlaps(block, span))) reason = "absence";
        else if (gap > 0 && pivot == null) reason = "boundary";
        if (reason || gap === 0) {
            closeChain();
            if (reason) reasons.add(reason);
            continue;
        }
        if (chain.length && pivot - chain.at(-1).pivot < MINUTE) {
            closeChain();
            reasons.add("boundary");
            continue;
        }
        chain.push({ first, next, pivot, gapStart: a.end, gapEnd: b.start });
    }
    closeChain();
    return { proposals, reasons: [...reasons] };
}
