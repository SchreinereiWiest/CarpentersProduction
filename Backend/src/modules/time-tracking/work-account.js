import { berlinDate, dateAtUtc, dateKey } from "../../../../Engine/src/time-tracking/berlin.js";
import { checkVersion, mayManageTime, rangeValues, readWorkDays, requiredDate, requiredId, shortText, timeError } from "./employee-time.service.js";

export function dayMovements(rows) {
    const byDate = new Map();
    return rows.map(row => {
        const date = dateKey(row.date);
        const previous = byDate.get(date) ?? 0;
        const snapshot = row.snapshot;
        const credits = (snapshot.absenceCredits ?? []).reduce((sum, item) => sum + item.minutes, 0);
        const assessment = row.status === "confirmed" ? snapshot.netMinutes - snapshot.targetMinutes + credits : 0;
        byDate.set(date, assessment);
        return {
            id: row.id, date, kind: row.status === "reopened" ? "reversal" : row.revision === 1 ? "day" : "day-correction",
            minutes: assessment - previous, status: "confirmed",
            sourceId: row.id, reason: row.reason, createdAt: row.createdAt, revision: row.revision
        };
    });
}

async function accountMovements(db, userId, through) {
    const [revisions, entries] = await Promise.all([
        db.workDayRevision.findMany({
            where: { userId, date: { lte: dateAtUtc(through) } }, orderBy: [{ date: "asc" }, { revision: "asc" }]
        }),
        db.workAccountEntry.findMany({ where: { userId, date: { lte: dateAtUtc(through) } } })
    ]);
    return [...dayMovements(revisions), ...entries.map(row => ({ ...row, date: dateKey(row.date) }))]
        .sort((a, b) => a.date.localeCompare(b.date) || (new Date(a.createdAt) - new Date(b.createdAt)));
}

function sumMovements(movements) {
    return movements.reduce((sum, row) => sum + (row.status === "confirmed" ? row.minutes : 0), 0);
}

export async function readWorkAccount(db, userId, range, dayData) {
    const { from, to } = range;
    const all = await accountMovements(db, userId, to);
    const movements = all.filter(item => item.date >= from);
    const openingMinutes = sumMovements(all.filter(item => item.date < from));
    const days = dayData ?? (await readWorkDays(db, userId, range, { includeProjects: false })).days;
    const confirmed = days.filter(day => day.status === "confirmed");
    return {
        from, to, openingMinutes, closingMinutes: openingMinutes + sumMovements(movements), movements,
        netMinutes: confirmed.reduce((sum, day) => sum + day.netMinutes, 0),
        targetMinutes: days.reduce((sum, day) => sum + day.targetMinutes, 0),
        workedDifferenceMinutes: confirmed.reduce((sum, day) => sum + day.differenceMinutes, 0),
        compensatoryMinutes: -sumMovements(movements.filter(item => item.kind === "compensatory")),
        adjustmentMinutes: sumMovements(movements.filter(item => ["adjustment", "carryover"].includes(item.kind))),
        pendingDays: days.filter(day => day.needsReconfirmation || (day.workRecorded && day.status !== "confirmed")).length
    };
}

export async function vacationAccount(db, userId, year, through) {
    const profile = await db.managementEmployeeProfile.findFirst({ where: { userId, year }, select: { vacationDays: true } });
    if (!profile) return null;
    const { days } = await readWorkDays(db, userId, rangeValues(`${year}-01-01`, through), { includeProjects: false });
    const usedDays = days.reduce((sum, day) => {
        if (!day.targetMinutes) return sum;
        const vacation = day.absenceCredits.filter(item => item.kind === "vacation").reduce((total, item) => total + item.minutes, 0);
        return sum + vacation / day.targetMinutes;
    }, 0);
    const entitlementDays = Number(profile.vacationDays);
    return { entitlementDays, usedDays, remainingDays: entitlementDays - usedDays };
}

export async function writeAccountEntry(db, req, userId, review = false) {
    const input = req.body ?? {};
    const reason = shortText(input.reason);
    if (!reason) throw timeError("Bitte einen Buchungsgrund angeben.");
    const manager = mayManageTime(req.user);
    if (review) {
        const id = requiredId(req.params.id);
        const before = await db.workAccountEntry.findFirst({ where: { id, userId } });
        checkVersion(before, input.version);
        if (!manager || before.status !== "requested" || !["confirmed", "rejected"].includes(input.status)) {
            throw timeError("Dieser Antrag kann nicht mehr geprüft werden.", 409);
        }
        const result = await db.workAccountEntry.update({
            where: { id },
            data: { status: input.status, reviewedById: req.user.id, reviewedAt: new Date(), version: { increment: 1 } }
        });
        return { result, before, reason };
    }
    const kind = input.kind;
    if (kind !== "adjustment" && (!manager || kind !== "carryover")) throw timeError("Ungültige Kontobuchung.");
    const minutes = input.minutes;
    if (!Number.isInteger(minutes) || minutes === 0 || Math.abs(minutes) > 60_000) {
        throw timeError("Bitte einen gültigen positiven oder negativen Betrag in ganzen Minuten angeben.");
    }
    const date = dateAtUtc(requiredDate(input.date));
    const status = manager ? "confirmed" : "requested";
    if (kind === "carryover" && await db.workAccountEntry.findFirst({ where: { userId, date, kind, status } })) {
        throw timeError("Für dieses Datum gibt es bereits einen Übertrag. Weitere Änderungen als Korrektur erfassen.", 409);
    }
    const result = await db.workAccountEntry.create({
        data: {
            userId, date, kind, minutes, status, reason, createdById: req.user.id,
            ...(manager ? { reviewedById: req.user.id, reviewedAt: new Date() } : {})
        }
    });
    return { result, reason };
}

export async function syncCompensatory(db, req, userId, change) {
    const { before, result } = change;
    if (before?.kind !== "compensatory" && result.kind !== "compensatory") return change;
    const previous = await db.workAccountEntry.findMany({ where: { userId, sourceId: result.id, kind: "compensatory" } });
    const amounts = new Map();
    if (result.kind === "compensatory" && result.status === "confirmed") {
        const from = berlinDate(result.startAt);
        const to = berlinDate(+result.endAt - 1);
        const { days } = await readWorkDays(db, userId, rangeValues(from, to), { includeProjects: false });
        for (const day of days) {
            const credit = day.absenceCredits.find(item => item.id === result.id);
            if (credit) amounts.set(day.date, -credit.minutes);
        }
        if (!amounts.size) throw timeError("Für diese Abwesenheit gibt es keine ausgleichsfähige Sollzeit.");
    }
    for (const row of previous) {
        const date = dateKey(row.date);
        amounts.set(date, (amounts.get(date) ?? 0) - row.minutes);
    }
    const deltas = [...amounts.entries()].filter(([, value]) => value).sort(([a], [b]) => a.localeCompare(b));
    let changeSoFar = 0;
    for (const [date, minutes] of deltas) {
        changeSoFar += minutes;
        if (minutes < 0 && !req.body?.allowNegative && sumMovements(await accountMovements(db, userId, date)) + changeSoFar < 0) {
            throw timeError("Der Zeitkontostand reicht für den Freizeitausgleich nicht aus. Negativen Saldo ausdrücklich freigeben.", 409);
        }
    }
    for (const [date, minutes] of deltas) {
        await db.workAccountEntry.create({
            data: {
                userId, date: dateAtUtc(date), kind: "compensatory", minutes, status: "confirmed",
                sourceId: result.id, reason: change.reason ?? (minutes < 0 ? "Freizeitausgleich" : "Freizeitausgleich korrigiert"),
                createdById: req.user.id, reviewedById: req.user.id, reviewedAt: new Date()
            }
        });
    }
    return change;
}
