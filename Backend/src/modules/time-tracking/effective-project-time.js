import { addDays, berlinMidnight, dateKey } from "../../../../Engine/src/time-tracking/berlin.js";
import { projectSnapStillCovered } from "../../../../Engine/src/time-tracking/project-snap.js";

export async function activeProjectSnaps(db, where) {
    const rows = await db.projectTimeSnap.findMany({
        where: { ...where, status: "applied" }, orderBy: { createdAt: "asc" }
    });
    const dates = new Map();
    const active = [];
    for (const row of rows) {
        const date = dateKey(row.date);
        const key = `${row.userId}:${date}`;
        if (!dates.has(key)) {
            const startAt = berlinMidnight(date);
            const endAt = berlinMidnight(addDays(date, 1));
            const [latest, entries, absences, calendar] = await Promise.all([
                db.workDayRevision.findFirst({
                    where: { userId: row.userId, date: row.date }, orderBy: { revision: "desc" }
                }),
                db.timeEntry.findMany({
                    where: { userId: row.userId, startedAt: { lt: endAt }, OR: [{ endedAt: null }, { endedAt: { gt: startAt } }] }
                }),
                db.employeeAbsence.findMany({
                    where: { userId: row.userId, status: "confirmed", startAt: { lt: endAt }, endAt: { gt: startAt } },
                    select: { startAt: true, endAt: true, status: true }
                }),
                db.calendarEvent.findMany({
                    where: {
                        startAt: { lt: endAt }, endAt: { gt: startAt }, OR: [
                            { ownerUserId: row.userId, type: "vacation" },
                            { type: { in: ["holiday", "company-closed"] } }
                        ]
                    },
                    select: { startAt: true, endAt: true }
                })
            ]);
            dates.set(key, { latest, entries, reserved: [], absences: [
                ...absences, ...calendar.map(item => ({ ...item, status: "confirmed" }))
            ] });
        }
        const { latest, entries, reserved, absences } = dates.get(key);
        if (latest?.status !== "confirmed" || latest.revision !== row.dayRevision) continue;
        if (!projectSnapStillCovered({
            date, source: row.source, allocations: row.allocations, entries, absences, reserved,
            netIntervals: latest.snapshot.netIntervals || []
        })) continue;
        active.push(row);
        reserved.push(...row.allocations);
    }
    return active;
}

export async function effectiveProjectTime(db, entries) {
    const anchored = entries.filter(row => row.endedAt && row.startedAt && row.userId);
    if (!anchored.length) return entries;
    let first = anchored[0].startedAt;
    let last = anchored[0].startedAt;
    for (const entry of anchored) {
        if (entry.startedAt < first) first = entry.startedAt;
        if (entry.startedAt > last) last = entry.startedAt;
    }
    const snaps = await activeProjectSnaps(db, {
        userId: { in: [...new Set(anchored.map(row => row.userId))] },
        date: { gte: new Date(+first - 86_400_000), lte: new Date(+last + 86_400_000) }
    });
    return applyProjectAllocations(entries, snaps);
}

export function applyProjectAllocations(entries, snaps) {
    const allocations = new Map(snaps.flatMap(snap => snap.allocations.map(item => [item.id, { ...item, snapId: snap.id }])));
    return entries.map(entry => {
        const allocation = allocations.get(entry.id);
        return allocation ? {
            ...entry, startedAt: new Date(allocation.startedAt), endedAt: new Date(allocation.endedAt), duration: allocation.duration,
            original: { startedAt: entry.startedAt, endedAt: entry.endedAt, duration: entry.duration }, snapId: allocation.snapId
        } : entry;
    });
}
