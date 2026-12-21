import { test } from "node:test";
import assert from "node:assert/strict";
import { berlinInstants, berlinMidnight, calendarWeek, MINUTE } from "../../Engine/src/time-tracking/berlin.js";
import { normalizeCompanyWorkSchedule, plannedBlocks } from "../../Engine/src/time-tracking/work-schedule.js";
import { summarizeWorkDay, workDraftForDay } from "../src/modules/time-tracking/work-day.js";

const instant = (date, time) => berlinInstants(`${date}T${time}`)[0];
const item = (date, kind, from, to) => ({
    kind, startAt: instant(date, from), endAt: instant(date, to)
});
const summary = (date, partial) => summarizeWorkDay(date, {
    intervals: [], projects: [], openProjects: [], absences: [], previous: [], personal: null,
    now: new Date("2026-12-22T18:00:00Z"), company: { settings: normalizeCompanyWorkSchedule() }, ...partial
});

test("Berlin local time distinguishes a skipped hour and a repeated hour", () => {
    assert.equal(berlinInstants("2026-03-29T02:15").length, 0);
    assert.deepEqual(berlinInstants("2026-10-25T02:15").map(x => x.toISOString()), [
        "2026-10-25T00:15:00.000Z", "2026-10-25T01:15:00.000Z"
    ]);
    assert.equal((berlinMidnight("2026-10-26") - berlinMidnight("2026-10-25")) / MINUTE, 25 * 60);
    assert.deepEqual(calendarWeek("2027-01-01"), { year: 2026, week: 53 });
});

test("real breaks reduce recorded work once, unknown gaps remain separate, project totals stay separate", () => {
    const date = "2026-12-21";
    const day = summary(date, {
        intervals: [item(date, "work", "08:00", "12:00"), item(date, "break", "10:00", "10:15"),
            item(date, "break", "12:00", "12:30"), item(date, "work", "13:00", "16:00")],
        projects: [
            { startedAt: instant(date, "08:00"), endedAt: instant(date, "12:00"), duration: 240 },
            { startedAt: instant(date, "08:00"), endedAt: instant(date, "10:00"), duration: 120 }
        ]
    });
    assert.equal(day.netMinutes, 405);
    assert.equal(day.breakMinutes, 45);
    assert.equal(day.projectMinutes, 360);
    assert.equal(day.gaps[0].startAt.toISOString(), instant(date, "12:30").toISOString());
    assert.equal(day.unallocatedMinutes, 180);
    assert.ok(day.review.includes("project-during-break"));
});

test("planned breaks and duration-only projects never create recorded attendance", () => {
    const day = summary("2026-12-21", { openProjects: [{ duration: 330 }] });
    assert.equal(day.workRecorded, false);
    assert.equal(day.breakMinutes, 0);
    assert.equal(day.netMinutes, 0);
    assert.equal(day.openProjectMinutes, 330);
    assert.deepEqual(day.blocking, ["missing-work"]);
});

test("overnight sessions split at Berlin midnight and counted absences reduce only uncovered scheduled time", () => {
    const monday = "2026-12-21";
    const tuesday = "2026-12-22";
    const intervals = [{ kind: "work", startAt: instant(monday, "22:00"), endAt: instant(tuesday, "07:30") }];
    const absences = [{ kind: "vacation", status: "confirmed", startAt: instant(tuesday, "07:00"), endAt: instant(tuesday, "12:00") }];
    assert.equal(summary(monday, { intervals }).netMinutes, 120);
    const day = summary(tuesday, { intervals, absences });
    assert.equal(day.netMinutes, 450);
    assert.equal(day.absenceCredits[0].minutes, 255);
    assert.ok(day.review.includes("work-during-absence"));
});

test("warns about a long shift even when the work spans midnight", () => {
    const monday = "2026-12-21";
    const intervals = [{ kind: "work", startAt: instant(monday, "19:00"), endAt: instant("2026-12-22", "06:00") }];
    const day = summary(monday, { intervals });
    assert.equal(day.netMinutes, 300);
    assert.ok(day.review.includes("daily-limit"));
    assert.ok(day.review.includes("break-length"));
});


test("working plans on the spring DST transition use the actual calendar boundary", () => {
    const schedule = { enabled: true, start: "02:30", end: "06:00", breaks: [] };
    const [block] = plannedBlocks(schedule, "2026-03-29");
    assert.equal(block.startAt.toISOString(), "2026-03-29T01:00:00.000Z");
    assert.equal((block.endAt - block.startAt) / MINUTE, 180);
});


test("project draft merges overlaps, subtracts real pauses and only adds selected unrecorded gaps", () => {
    const date = "2026-12-21";
    const now = instant(date, "18:00");
    const booking = (id, from, to, duration) => ({ id, startedAt: instant(date, from), endedAt: instant(date, to), duration });
    const day = summary(date, {
        intervals: [item(date, "break", "09:00", "09:15"), item(date, "work", "08:00", "08:30")],
        projects: [
            booking("one", "08:00", "10:00", 120), booking("overlap", "08:45", "09:45", 60),
            booking("two", "10:07", "11:00", 53), booking("three", "11:15", "12:00", 45),
            { id: "running", startedAt: instant(date, "13:00"), endedAt: null, duration: 0 }
        ],
        openProjects: [{ id: "open", duration: 300 }]
    });
    const draft = workDraftForDay(day, now);
    assert.equal(draft.netMinutes, 203);
    assert.equal(draft.projects.length, 4);
    assert.deepEqual(draft.gaps.map(gap => gap.minutes), [7, 15]);
    const accepted = workDraftForDay(day, now, [draft.gaps[0].key]);
    assert.equal(accepted.netMinutes, 210);
    assert.ok(accepted.intervals.every(interval => interval.startAt >= instant(date, "08:30")));
    assert.ok(accepted.intervals.every(interval => interval.endAt <= instant(date, "09:00") || interval.startAt >= instant(date, "09:15")));
});
