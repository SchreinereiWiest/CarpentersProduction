import { test } from "node:test";
import assert from "node:assert/strict";
import { berlinInstants } from "../src/time-tracking/berlin.js";
import { proposeQuarterHourSnap, snapOptions } from "../src/time-tracking/project-snap.js";

const date = "2026-12-21";
const timestamp = (time, dateKey = date) => berlinInstants(`${dateKey}T${time}`)[0].toISOString();
const entry = (id, from, to, duration) => ({ id, startedAt: timestamp(from), endedAt: timestamp(to), duration });
const entries = [entry("a", "08:03", "09:57", 114), entry("b", "10:04", "11:58", 114)];
const netIntervals = [{ startAt: timestamp("08:00"), endAt: timestamp("12:00") }];
const run = overrides => proposeQuarterHourSnap({ date, confirmed: true, entries, netIntervals, ...overrides });

test("joins neighboring project allocations on a common quarter without changing the source", () => {
    const [proposal] = run().proposals;
    assert.equal(proposal.gapMinutes, 7);
    assert.deepEqual(proposal.allocations.map(item => [item.startedAt, item.endedAt, item.duration]), [
        [timestamp("08:00"), timestamp("10:00"), 120], [timestamp("10:00"), timestamp("12:00"), 120]
    ]);
    assert.equal(entries[0].startedAt, timestamp("08:03"));
    assert.equal(proposal.source[1].duration, 114);
});

test("rejects unconfirmed time, real work interruptions, absences and overlaps", () => {
    assert.equal(run({ confirmed: false }).proposals.length, 0);
    const bounded = run({ netIntervals: [{ startAt: timestamp("08:03"), endAt: timestamp("12:00") }] }).proposals[0];
    assert.equal(bounded.allocations[0].startedAt, timestamp("08:03"));
    assert.equal(bounded.allocations[0].endedAt, timestamp("10:00"));
    assert.deepEqual(run({ netIntervals: [
        { startAt: timestamp("08:00"), endAt: timestamp("09:57") }, { startAt: timestamp("10:04"), endAt: timestamp("12:00") }
    ] }).reasons, ["coverage"]);
    assert.deepEqual(run({ absences: [{ status: "confirmed", startAt: timestamp("09:58"), endAt: timestamp("10:01") }] }).reasons, ["absence"]);
    const neighboring = run({ entries: [...entries, entry("c", "08:00", "08:02", 2)] }).proposals[0];
    assert.equal(neighboring.allocations[0].startedAt, timestamp("08:03"));
    assert.equal(run({ entries: [...entries, entry("c", "08:01", "09:00", 59)] }).proposals.length, 0);
    assert.equal(run({ entries: [{ id: "c", duration: 120 }, entries[0]] }).proposals.length, 0);
});

test("honors gap and individual limits", () => {
    assert.equal(run({ options: { maxGapMinutes: 6 } }).proposals.length, 0);
    assert.equal(run({ options: { maxGapMinutes: 7, maxShiftMinutes: 3 } }).proposals.length, 0);
    assert.equal(run({ options: { maxGapMinutes: 7, maxShiftMinutes: 4 } }).proposals.length, 1);
    assert.throws(() => snapOptions({ maxGapMinutes: 16 }), RangeError);
    assert.throws(() => snapOptions({ maxShiftMinutes: 8 }), RangeError);
});


test("closes every eligible gap in a connected sequence without allocating the middle project twice", () => {
    const { proposals } = run({ entries: [
        entry("a", "08:03", "09:57", 114), entry("b", "10:04", "10:58", 54), entry("c", "11:05", "11:58", 53)
    ] });
    assert.equal(proposals.length, 1);
    assert.equal(proposals[0].gaps.length, 2);
    assert.deepEqual(proposals[0].allocations.map(item => [item.startedAt, item.endedAt, item.duration]), [
        [timestamp("08:00"), timestamp("10:00"), 120], [timestamp("10:00"), timestamp("11:00"), 60],
        [timestamp("11:00"), timestamp("12:00"), 60]
    ]);
});
