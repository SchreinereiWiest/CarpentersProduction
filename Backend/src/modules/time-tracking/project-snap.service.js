import { createHash } from "node:crypto";
import { dateAtUtc } from "../../../../Engine/src/time-tracking/berlin.js";
import { proposeQuarterHourSnap, snapOptions } from "../../../../Engine/src/time-tracking/project-snap.js";
import { projectGaps } from "./work-day.js";
import { activeProjectSnaps, applyProjectAllocations } from "./effective-project-time.js";
import { rangeValues, readWorkDays, requiredDate, requiredId, timeError } from "./employee-time.service.js";

export async function snapDay(db, userId, date, input) {
    let options;
    try { options = snapOptions(input); }
    catch (error) { throw timeError(error.message); }
    const now = new Date();
    const { days: [day] } = await readWorkDays(db, userId, rangeValues(date, date), { now, applyEffectiveProjects: false });
    const where = { userId, date: dateAtUtc(date) };
    const [existing, active] = await Promise.all([
        db.projectTimeSnap.findMany({ where, orderBy: { createdAt: "desc" } }),
        activeProjectSnaps(db, where)
    ]);
    const activeIds = new Set(active.map(row => row.id));
    const stale = existing.filter(row => row.status === "stale" || (row.status === "applied" && !activeIds.has(row.id)));
    const dismissed = new Set(existing.filter(row => row.status === "dismissed").map(item => item.fingerprint));
    const { proposals, reasons } = proposeQuarterHourSnap({
        date, confirmed: day.status === "confirmed", entries: day.projects,
        netIntervals: day.netIntervals, absences: day.absences, reserved: active.flatMap(item => item.allocations), options
    });
    const signed = proposals.map(proposal => ({
        ...proposal, date, dayRevision: day.revision, options,
        fingerprint: createHash("sha256").update(JSON.stringify({ date, revision: day.revision, options, ...proposal })).digest("hex")
    })).filter(item => !dismissed.has(item.fingerprint));
    const gaps = projectGaps({ ...day, projects: applyProjectAllocations(day.projects, active) }, now);
    const proposalsByGap = new Map(signed.flatMap(item => item.gaps.map(gap => [gap.key, item.fingerprint])));
    return { proposals: signed, reasons, active, stale, gaps: gaps.map(gap => ({
        ...gap, proposal: proposalsByGap.get(gap.key) ?? null
    })) };
}

export async function saveSnap(db, req, userId) {
    const date = requiredDate(req.params.date);
    const input = req.body ?? {};
    if (input.action === "revert") {
        const id = requiredId(input.id);
        const before = await db.projectTimeSnap.findFirst({ where: { id, userId, date: dateAtUtc(date) } });
        if (!before || !["applied", "stale"].includes(before.status)) throw timeError("Die Zuordnung wurde bereits geändert.", 409);
        const result = await db.projectTimeSnap.update({
            where: { id }, data: { status: "reverted", endedById: req.user.id, endedAt: new Date() }
        });
        return { result, before };
    }
    if (!["apply", "apply-all", "dismiss"].includes(input.action)) throw timeError("Unbekannte Aktion für den Projektzeit-Snap.");
    const state = await snapDay(db, userId, date, input.options);
    const fingerprints = input.action === "apply-all" ? input.fingerprints : [input.fingerprint];
    if (!Array.isArray(fingerprints) || !fingerprints.length || new Set(fingerprints).size !== fingerprints.length) {
        throw timeError("Bitte wähle gültige Snap-Vorschläge aus.");
    }
    const selected = state.proposals.filter(item => fingerprints.includes(item.fingerprint));
    if (selected.length !== fingerprints.length || (input.action === "apply-all" && selected.length !== state.proposals.length)) {
        throw timeError("Die Vorschläge haben sich geändert. Bitte neu laden.", 409);
    }
    for (const row of state.stale.filter(item => item.status === "applied")) {
        await db.projectTimeSnap.update({
            where: { id: row.id }, data: { status: "stale", endedAt: new Date(), endedById: req.user.id }
        });
    }
    const results = [];
    for (const { dayRevision, allocations, source, options, fingerprint } of selected) {
        results.push(await db.projectTimeSnap.create({
            data: {
                userId, date: dateAtUtc(date), dayRevision, allocations, source, options, fingerprint,
                status: input.action === "dismiss" ? "dismissed" : "applied", createdById: req.user.id
            }
        }));
    }
    return { result: input.action === "apply-all" ? results : results[0] };
}
