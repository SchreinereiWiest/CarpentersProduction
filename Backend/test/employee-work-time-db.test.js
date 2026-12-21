import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

test("employee work time is transactional, audited and tenant scoped", { skip: !process.env.WORK_TIME_TEST_DATABASE_URL }, async () => {
    const testUrl = new URL(process.env.WORK_TIME_TEST_DATABASE_URL);
    assert.ok(["localhost", "127.0.0.1"].includes(testUrl.hostname) && testUrl.pathname.startsWith("/employee_time_"));
    process.env.DATABASE_URL = testUrl.href;
    process.env.JWT_ACCESS_SECRET = "employee-time-api-local-fixture";
    process.env.LICENSE_PROVIDER = "development";
    const { default: db, systemPrisma } = await import("../src/infrastructure/database/prisma.js");
    const { runWithTenant } = await import("../src/infrastructure/database/tenant-context.js");
    const { bookProjectWork, confirmWorkDay, editInterval, rangeValues, readWorkDays, timeEmployee, timeMutation } =
        await import("../src/modules/time-tracking/employee-time.service.js");
    const { readWorkAccount, syncCompensatory, writeAccountEntry } = await import("../src/modules/time-tracking/work-account.js");
    const { editAbsence } = await import("../src/modules/time-tracking/employee-time.service.js");
    const { snapDay, saveSnap } = await import("../src/modules/time-tracking/project-snap.service.js");
    const { effectiveProjectTime } = await import("../src/modules/time-tracking/effective-project-time.js");
    const { makeWorkTimeReport, renderWorkTimePdf } = await import("../src/modules/time-tracking/work-time-report.js");
    const { PDFDocument } = await import("pdf-lib");
    const key = randomUUID();
    const [tenant, other, user] = await Promise.all([
        systemPrisma.tenant.create({ data: { name: `Zeiterfassung ${key}`, slug: key } }),
        systemPrisma.tenant.create({ data: { name: `Fremder Mandant ${key}`, slug: randomUUID() } }),
        systemPrisma.user.create({ data: { email: `${key}@example.test`, login: key, firstName: "Jörg", lastName: "Müller", passwordHash: "fixture" } })
    ]);
    await systemPrisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id } });
    const createReq = (body, params = {}, requestId = randomUUID()) => ({
        user, tenant, body, params, query: {}, get: name => name === "Idempotency-Key" ? requestId : null
    });
    try {
        await runWithTenant({ tenantId: tenant.id }, async () => {
            const req = createReq({
                kind: "work", startTime: "2026-03-19T07:00:00+01:00", endTime: "2026-03-19T16:00:00+01:00"
            });
            const insert = () => timeMutation(req, user.id, "interval.create", tx => editInterval(tx, req, user.id, "edit"));
            const [entry, retry] = await Promise.all([insert(), insert()]);
            assert.equal(entry.id, retry.id);
            assert.equal(await db.workInterval.count({ where: { userId: user.id } }), 1);
            const overlapping = createReq(req.body);
            await assert.rejects(timeMutation(overlapping, user.id, "interval.create", tx =>
                editInterval(tx, overlapping, user.id, "edit")), { status: 409 });

            const closing = createReq({ revision: 0, acknowledge: true }, { date: "2026-03-19" });
            await timeMutation(closing, user.id, "day.confirm", tx => confirmWorkDay(tx, closing, user.id));
            const load = () => db.$transaction(tx => readWorkDays(tx, user.id, rangeValues("2026-03-19", "2026-03-19")));
            assert.equal((await load()).days[0].status, "confirmed");
            const change = createReq({ ...req.body, version: 1, endTime: "2026-03-19T15:00:00+01:00" }, { id: entry.id });
            const update = () => timeMutation(change, user.id, "interval.update", tx => editInterval(tx, change, user.id, "edit"));
            await assert.rejects(update(), { status: 400 });
            change.body.reason = "Ende korrigiert";
            await update();
            assert.equal((await load()).days[0].needsReconfirmation, true);
            assert.equal((await db.workDayRevision.findFirst({ where: { status: "confirmed" } })).snapshot.netMinutes, 540);
            await assert.rejects(timeEmployee({ ...req, user: { ...user, role: "user" }, query: { userId: other.id } }), { status: 403 });

            const accountRange = rangeValues("2026-03-19", "2026-03-25");
            const getAccount = () => db.$transaction(tx => readWorkAccount(tx, user.id, accountRange));
            assert.equal((await getAccount()).closingMinutes, 0);
            const managerReq = (body, params = {}) => ({ ...createReq(body, params), user: { ...user, role: "manager" } });
            const carry = managerReq({ kind: "carryover", minutes: 600, date: "2026-03-18", reason: "Startsaldo" });
            await timeMutation(carry, user.id, "account.create", tx => writeAccountEntry(tx, carry, user.id));
            const leave = createReq({ kind: "compensatory", allDay: true, from: "2026-03-23", to: "2026-03-23" });
            const absence = await timeMutation(leave, user.id, "absence.create", tx => editAbsence(tx, leave, user.id, "edit"));
            const approved = managerReq({ version: absence.version, status: "confirmed" }, { id: absence.id });
            await timeMutation(approved, user.id, "absence.review", async tx =>
                syncCompensatory(tx, approved, user.id, await editAbsence(tx, approved, user.id, "review")));
            assert.equal((await getAccount()).closingMinutes, 75);

            const snapDate = "2026-03-24";
            const snapWork = createReq({
                kind: "work", startTime: `${snapDate}T08:00:00+01:00`, endTime: `${snapDate}T12:00:00+01:00`
            });
            await timeMutation(snapWork, user.id, "interval.create", tx => editInterval(tx, snapWork, user.id, "edit"));
            const endDay = createReq({ revision: 0, acknowledge: true }, { date: snapDate });
            await timeMutation(endDay, user.id, "day.confirm", tx => confirmWorkDay(tx, endDay, user.id));
            const rows = await Promise.all([
                db.timeEntry.create({ data: {
                    userId: user.id, workType: "a", duration: 114,
                    startedAt: new Date(`${snapDate}T08:03:00+01:00`), endedAt: new Date(`${snapDate}T09:57:00+01:00`)
                } }),
                db.timeEntry.create({ data: {
                    userId: user.id, workType: "b", duration: 114,
                    startedAt: new Date(`${snapDate}T10:04:00+01:00`), endedAt: new Date(`${snapDate}T11:58:00+01:00`)
                } })
            ]);
            const reportReq = { ...managerReq({}), query: { userId: user.id, from: "2026-03-01", to: "2026-03-31" } };
            const report = await makeWorkTimeReport(reportReq);
            const { proposals } = await db.$transaction(tx => snapDay(tx, user.id, snapDate, {}));
            const apply = createReq({ action: "apply", fingerprint: proposals[0].fingerprint }, { date: snapDate });
            await timeMutation(apply, user.id, "project-snap", tx => saveSnap(tx, apply, user.id));
            const effective = await db.$transaction(tx => effectiveProjectTime(tx, rows));
            assert.deepEqual(effective.map(row => row.duration), [120, 120]);
            assert.deepEqual(rows.map(row => row.duration), [114, 114]);
            const reportAfterSnap = await makeWorkTimeReport(reportReq);
            assert.equal(report.revision, reportAfterSnap.revision);
            assert.equal(reportAfterSnap.dayRows.find(row => row.date === snapDate).netMinutes, 240);
            assert.ok(reportAfterSnap.coverage.incomplete);
            const pdf = await PDFDocument.load(await renderWorkTimePdf(reportAfterSnap));
            assert.ok(pdf.getPageCount() >= 2);
            assert.deepEqual(pdf.getPage(0).getSize(), { width: 595.28, height: 841.89 });
            await db.timeEntry.update({ where: { id: rows[0].id }, data: { duration: 113 } });
            assert.equal((await db.projectTimeSnap.findFirst({ where: { userId: user.id } })).status, "stale");
            const reread = await db.timeEntry.findMany({ where: { userId: user.id }, orderBy: { workType: "asc" } });
            const reverted = await db.$transaction(tx => effectiveProjectTime(tx, reread));
            assert.deepEqual(reverted.map(row => row.duration), [113, 114]);

            const date = "2026-03-25";
            const stamp = time => new Date(`${date}T${time}:00+01:00`);
            for (const [from, to, duration] of [
                ["08:03", "09:57", 114], ["10:04", "10:58", 54], ["11:05", "11:58", 53],
                ["13:03", "13:57", 54], ["14:04", "14:58", 54]
            ]) {
                await db.timeEntry.create({ data: {
                    userId: user.id, workType: "assembly", duration, startedAt: stamp(from), endedAt: stamp(to)
                } });
            }
            const review = async () => (await db.$transaction(tx => readWorkDays(tx, user.id, rangeValues(date, date)))).days[0];
            const initial = await review();
            assert.equal(initial.workRecorded, false);
            assert.equal(initial.workDraft.netMinutes, 329);
            assert.deepEqual(initial.projectGaps.map(gap => gap.minutes), [7, 7, 65, 7]);
            const attested = initial.workDraft.gaps.filter(gap => gap.minutes === 7).map(gap => gap.key);
            const booking = createReq({
                fingerprint: initial.workDraft.fingerprint, acknowledge: true, gaps: attested
            }, { date });
            const runBooking = () => timeMutation(booking, user.id, "day.book-project-work", tx => bookProjectWork(tx, booking, user.id));
            const [booked, retryBooking] = await Promise.all([runBooking(), runBooking()]);
            assert.equal(booked.length, 2);
            assert.deepEqual(booked.map(item => item.id), retryBooking.map(item => item.id));
            assert.ok(booked.every(item => item.source === "project-review"));
            const reviewed = await review();
            assert.equal(reviewed.netMinutes, 350);
            assert.ok(reviewed.gaps.length > 0);
            const approvedDay = createReq({ revision: 0, acknowledge: true }, { date });
            await timeMutation(approvedDay, user.id, "day.confirm", tx => confirmWorkDay(tx, approvedDay, user.id));
            const scan = () => db.$transaction(tx => snapDay(tx, user.id, date, {}));
            const proposalsAfterReview = (await scan()).proposals;
            assert.equal(proposalsAfterReview.length, 2);
            const closeGaps = createReq({
                action: "apply-all", fingerprints: proposalsAfterReview.map(proposal => proposal.fingerprint)
            }, { date });
            await timeMutation(closeGaps, user.id, "project-snap", tx => saveSnap(tx, closeGaps, user.id));
            const afterSnap = await scan();
            assert.equal(afterSnap.active.length, 2);
            assert.deepEqual(afterSnap.gaps.map(gap => gap.minutes), [65]);
            assert.equal((await review()).netMinutes, 350);


        });
        await runWithTenant({ tenantId: other.id }, async () => {
            assert.equal(await db.workInterval.count({ where: { userId: user.id } }), 0);
            await assert.rejects(timeEmployee({ ...createReq({}), tenant: other }), { status: 404 });
        });
        const [{ default: express }, { default: cookieParser }, { default: jwt }, { default: time }, { default: management }] =
            await Promise.all([import("express"), import("cookie-parser"), import("jsonwebtoken"),
                import("../src/modules/time-tracking/time.routes.js"), import("../src/modules/management/management.routes.js")]);
        await systemPrisma.tenantMembership.create({ data: { tenantId: other.id, userId: user.id, role: "admin" } });
        const manager = await systemPrisma.user.create({
            data: { email: `lead-${key}@example.test`, login: `lead-${key}`, passwordHash: "fixture" }
        });
        await systemPrisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: manager.id, role: "manager" } });
        const app = express().use(express.json()).use(cookieParser()).use("/api/time", time).use("/api/management", management);
        const server = await new Promise(resolve => {
            const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
        });
        const call = (path, member, owner, body) => {
            const token = jwt.sign({ id: member.id, tenantId: owner.id, authVersion: member.authVersion }, process.env.JWT_ACCESS_SECRET);
            return fetch(`http://127.0.0.1:${server.address().port}${path}`, {
                headers: { cookie: `token=${token}`, ...(body ? { "content-type": "application/json" } : {}) },
                ...(body ? { method: "POST", body: JSON.stringify(body) } : {})
            });
        };
        try {
            const query = `userId=${user.id}&from=2026-03-01&to=2026-03-31`;
            const data = await call(`/api/time/work/days?${query}`, user, tenant);
            assert.equal(data.status, 200);
            assert.equal((await data.json()).days.length, 31);
            const review = "/api/time/work/days/2026-03-19/book-work";
            const invalidDraft = await call(review, user, tenant, { fingerprint: "old", acknowledge: true, gaps: [] });
            assert.equal(invalidDraft.status, 409);
            assert.match((await invalidDraft.json()).message, /zwischenzeitlich/);
            const report = `/api/management/time-reports/pdf?${query}`;
            assert.equal((await call(report, user, tenant)).status, 403);
            assert.equal((await call(`/api/management/time-reports/pdf?${query.replace(user.id, manager.id)}`, user, other)).status, 404);
            assert.equal((await call(`${report}&revision=obsolete`, manager, tenant)).status, 409);
            const file = await call(report, manager, tenant);
            assert.equal(file.status, 200);
            assert.equal(file.headers.get("content-type"), "application/pdf");
            assert.match(file.headers.get("content-disposition"), /Arbeitszeitnachweis_2026-03/);
            assert.match(file.headers.get("cache-control"), /no-store/);
            assert.ok((await file.arrayBuffer()).byteLength > 1_000);
        } finally {
            await new Promise(resolve => server.close(resolve));
        }
    } finally {
        await systemPrisma.$disconnect();
    }
});
