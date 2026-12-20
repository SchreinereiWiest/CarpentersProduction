import assert from "node:assert/strict";
import { test } from "node:test";
import { createPlateCutPlan, getNestingCutPlans } from "../src/nesting/cutPlan.js";
import { setCutPartsFinished } from "../src/nesting/cutStatus.js";
import { getPlacedNestingStrips, setNestingStripsFinished } from "../src/nesting/nestingStatus.js";
import { calculateNesting } from "../src/nesting/nestingAlgorythm.js";
import { configureStripPlacement, getStripLayout } from "../src/nesting/placement/manualStripPlacement.js";
import { createIndividualPartPlacement, splitPoolStripIntoIndividualParts } from "../src/nesting/placement/individualPartPlacement.js";
import { validateStripMerge } from "../src/nesting/placement/mergePlacedStrips.js";
import { createEmptyNestingPlate, nestStrips } from "../src/nesting/placement/nestingPlate.js";
import { rebuildStripsAtSavedPositions, saveStripPositions } from "../src/nesting/placement/rebuildStripPositions.js";
import { nestingMaterialKey, resolveNestingSelection, toggleNestingSelection } from "../src/nesting/selection.js";

const settings = { nestingMode: "1d", cutGap: 4, gap: 6, margin: 0, allowRotation: true, defaultSheet: { width: 400, height: 300 } };
const physical = (id, fields = {}) => ({
    id, width: 80, height: 50, color: "#60a5fa", EdgeL: "K1", finished: id === 1,
    original: { PID: "P1", praxisPartNumber: id + 1, MID: "EICHE", T: 19 }, ...fields
});

function individual(id, x, y, part = physical(id), rotation = 0) {
    return {
        ...createIndividualPartPlacement(part, {
            id: `individual:${id}`, rotation, width: (rotation === 90 ? part.height : part.width) + settings.gap,
            height: (rotation === 90 ? part.width : part.height) + settings.gap, cutOrientation: "vertical",
            partGap: settings.gap, cutGap: settings.cutGap
        }), x, y, sheet: 0
    };
}

function fixture(strips, overrides = {}) {
    const options = { ...settings, ...overrides };
    const board = { ...createEmptyNestingPlate(settings.defaultSheet, options, 0), strips, sourceRestId: "rest-1" };
    const other = { ...createEmptyNestingPlate({ width: 500, height: 275 }, options, 1), cuts: [{ x: 122, y: 0, width: 4, height: 275 }] };
    return { MID: "EICHE", T: 19, settings: options, plates: strips.flatMap(strip => strip.plates),
        nestingPlates: [board, other], strips, emptyStrips: [] };
}

const choose = (sheet, entries = sheet.strips.map(strip => ({ stripId: strip.id, partIds: null }))) =>
    ({ material: nestingMaterialKey(sheet), boardId: 0, entries });

function geometry(sheet) {
    return sheet.strips.flatMap(strip => getStripLayout(strip, sheet.settings).items.map(({ plate, x, y, width, height, rotation }) => ({
        id: plate.id, original: plate.original, finished: plate.finished, edge: plate.EdgeL,
        x: x + strip.x, y: y + strip.y, width, height, rotation
    }))).sort((a, b) => a.id - b.id);
}

for (const [mode, horizontal] of [["1d", true], ["2d", false]]) {
    test(`groups a ${horizontal ? "horizontal" : "vertical"} row with unchanged physical parts in ${mode}`, () => {
        const sameRow = [individual(0, 0, 0), individual(1, horizontal ? 90 : 0, horizontal ? 0 : 60)];
        const sheet = fixture(sameRow, { nestingMode: mode });
        const before = structuredClone(sheet);
        const result = validateStripMerge(sheet, choose(sheet));
        assert.equal(result.ok, true, result.reason);
        assert.deepEqual(sheet, before);
        assert.deepEqual(geometry(result.sheet), geometry(sheet));
        assert.equal(result.strip.layoutType, horizontal ? "horizontal" : "vertical");
        assert.equal(result.sheet.strips.length, 1);
        assert.equal(result.sheet.plates, sheet.plates);
        assert.equal(result.sheet.nestingPlates[1], sheet.nestingPlates[1]);
        const [board] = result.sheet.nestingPlates;
        assert.equal(board.sourceRestId, "rest-1");
        assert.equal(board.plates.length, 2);
        assert.ok(board.plates.every(part => part.placementId === result.strip.id));
        assert.ok(board.freeSpaces.length > 0);
        const plan = createPlateCutPlan(result.sheet, board);
        const [inner] = result.strip.cuts;
        assert.ok(plan.cuts.some(cut => cut.stripId === result.strip.id && cut.kerf === 4));
        assert.ok(!board.cuts.some(cut => cut.x === inner.x && cut.y === inner.y && cut.width === inner.width && cut.height === inner.height));
        const reloaded = JSON.parse(JSON.stringify(result.sheet));
        assert.deepEqual(geometry(reloaded), geometry(sheet));
        const rebuilt = rebuildStripsAtSavedPositions(reloaded.nestingPlates, saveStripPositions(reloaded.nestingPlates), reloaded.settings);
        assert.deepEqual(geometry({ ...reloaded, strips: rebuilt.strips }), geometry(sheet));
        assert.equal(rebuilt.strips[0].mergedStrip, true);
        const automatic = nestStrips(structuredClone(reloaded.strips), settings.defaultSheet, reloaded.settings);
        assert.equal(automatic[0].strips[0].mergedStrip, true);

        const pool = { ...reloaded, strips: [], nestingPlates: [], emptyStrips: reloaded.strips };
        const split = splitPoolStripIntoIndividualParts(pool, result.strip.id);
        assert.equal(split.emptyStrips.length, mode === "1d" ? 2 : 1);
        if (mode === "1d") assert.deepEqual(split.emptyStrips.map(strip => strip.plates[0].id), [0, 1]);
    });
}

test("prepares the exported cut plan for an automatically nested 2D board with rotated parts", () => {
    const [sheet] = calculateNesting([
        { PID: "P1", Objektname: "Seite", MID: "EICHE", T: 19, B: 80, L: 50, Anzahl: 2, ELID: "K1" }
    ], [{ ...settings, nestingMode: "2d" }], [{ materialNumber: "EICHE", thickness: 19, width: 176, height: 86, maser: true }]);
    const result = validateStripMerge(sheet, choose(sheet));
    assert.equal(result.ok, true, result.reason);
    assert.ok(geometry(sheet).every(part => part.rotation === 90));
    assert.deepEqual(geometry(result.sheet), geometry(sheet));
    const [{ plan, plate }] = getNestingCutPlans([JSON.parse(JSON.stringify(result.sheet))]);
    assert.equal(plan.cuts.at(-1).stripId, result.strip.id);
    assert.deepEqual(plan.cuts.map(cut => [cut.direction, cut.position, cut.length]), [["vertical", 118, 86]]);
    assert.deepEqual(plate.freeSpaces, [{ sheet: 0, x: 120, y: 0, width: 56, height: 86 }]);
});

test("keeps the cut direction when the cut is shorter than the kerf", () => {
    const narrow = id => ({ ...individual(id, id * 90, 0, physical(id, { height: 2 })), placedHeight: 2, height: 2 });
    const strips = [narrow(0), narrow(1)];
    for (const strip of strips) strip.plates[0].nestingFootprintHeight = 2;
    const settings = { gap: 0, nestingMode: "2d" };
    const sheet = fixture(strips, settings);
    const result = validateStripMerge(sheet, choose(sheet));
    assert.equal(result.ok, true, result.reason);
    assert.deepEqual(createPlateCutPlan(result.sheet, result.sheet.nestingPlates[0]).cuts.at(-1), {
        direction: "vertical", position: 178, start: 0, length: 2, kerf: 4, stripId: result.strip.id,
        sourceIndex: 1, number: 2, directionLabel: "Vertikal", measureLabel: "X 178 mm · Länge 2 mm"
    });
});

test("keeps leftover parts when only part of a former strip joins a new strip", () => {
    const group = configureStripPlacement({
        id: "old", type: "vertical", plates: [physical(0), physical(1)].map(part => ({
            ...part, originalWidth: part.width, originalHeight: part.height, width: part.width + 6, height: part.height + 6
        }))
    }, {}, settings);
    const right = individual(2, 0, 120);
    const sheet = fixture([{ ...group, x: 0, y: 0, sheet: 0 }, right]);
    let selection = toggleNestingSelection(null, sheet, 0, sheet.strips[0], null);
    selection = toggleNestingSelection(selection, sheet, 0, sheet.strips[0], sheet.strips[0].plates[0]);
    selection = toggleNestingSelection(selection, sheet, 0, right, right.plates[0]);
    assert.deepEqual(resolveNestingSelection(sheet, selection).groups.map(group => group.parts.map(({ id }) => id)), [[1], [2]]);
    const result = validateStripMerge(sheet, selection);
    assert.equal(result.ok, true, result.reason);
    assert.deepEqual(result.strip.plates.map(part => part.id), [1, 2]);
    assert.equal(result.sheet.strips.find(strip => !strip.mergedStrip).plates[0].id, 0);
    assert.deepEqual(geometry(result.sheet), geometry(sheet));
    assert.equal(new Set(result.sheet.strips.map(strip => strip.id)).size, 2);
});

test("rejects geometry, materials and cross-board references without changing the layout", () => {
    const top = individual(0, 0, 0);
    const cases = [
        [fixture([top, individual(1, 90, 12)]), /keine gerade Reihe/],
        [fixture([top, individual(1, 90, 0, physical(1, { height: 54 }))]), /keine gerade Reihe/],
        [fixture([top, individual(1, 92, 0)]), /Sägefuge/],
        [fixture([top, individual(1, 83, 0)]), /überlappen/],
        [fixture([top, individual(1, 7, 7, physical(1, { width: 15, height: 12 }))]), /überlappen/],
        [fixture([top, individual(1, 90, 0, physical(1, { original: { MID: "BUCHE", T: 19 } }))]), /Materialien oder Stärken/],
        [fixture([top, individual(1, 90, 0, physical(1, { original: { MID: "EICHE", T: 20 } }))]), /Materialien oder Stärken/],
        [fixture([top, individual(1, 90, 0, physical(1, { height: 80, width: 50 }), 90)], { allowRotation: false }), /Maserung/],
        [fixture([top, individual(1, 90, 0), individual(2, 86, 0, physical(2, { width: 1, height: 1 }))]), /nicht ausgewähltes Bauteil/],
        [fixture([top, individual(1, 90, 0), individual(2, 181, 0)]), /Guillotine/]
    ];
    for (const [sheet, reason] of cases) {
        const before = structuredClone(sheet);
        assert.match(validateStripMerge(sheet, choose(sheet, choose(sheet).entries.slice(0, 2))).reason, reason);
        assert.deepEqual(sheet, before);
    }
    const sheet = fixture([top, individual(1, 90, 0)]);
    const selection = choose(sheet);
    assert.match(validateStripMerge(sheet, { ...selection, boardId: 1 }).reason, /derselben Masterplatte/);
    assert.match(validateStripMerge(sheet, { ...selection, material: "BUCHE" }).reason, /im selben Material/);
    assert.match(validateStripMerge(sheet, selection, { ...settings, cutGap: 0 }).reason, /positive Sägefuge/);
    sheet.nestingPlates[0].cuts = [{ x: 30, y: 0, width: 4, height: 300 }];
    assert.match(validateStripMerge(sheet, selection).reason, /kreuzt ein ausgewähltes Bauteil/);
});

test("persists a batch in all copies and leaves unrelated instances untouched", () => {
    const sheet = fixture([individual(0, 0, 0), individual(1, 90, 0), individual(2, 180, 0)]);
    const { sheet: merged } = validateStripMerge(sheet, choose(sheet, choose(sheet).entries.slice(0, 2)));
    const updated = setCutPartsFinished([merged], 0, [0, 1], true);
    assert.deepEqual(updated[0].plates.map(part => part.finished), [true, true, false]);
    assert.deepEqual(updated[0].strips[0].plates.map(part => part.finished), [true, true]);
    assert.deepEqual(updated[0].nestingPlates[0].plates.map(part => part.finished), [true, true, false]);
    assert.deepEqual(updated[0].nestingPlates[0].strips[0].plates.map(part => part.finished), [true, true]);
    assert.equal(updated[0].nestingPlates[1], merged.nestingPlates[1]);
    assert.equal(merged.plates[0].finished, false);
    assert.equal(setCutPartsFinished(updated, 0, [0, 1], true), updated);
});

test("keeps Nesting completion on the complete group through layout changes and separate from Cut", () => {
    const sheet = fixture([individual(0, 0, 0), individual(1, 90, 0), individual(2, 180, 0)]);
    const { sheet: merged, strip: group } = validateStripMerge(sheet, choose(sheet, choose(sheet).entries.slice(0, 2)));
    const [updated] = setNestingStripsFinished([merged], 0, [group], true);
    assert.equal(getPlacedNestingStrips(updated).get(group.id).nestingFinished, true);
    assert.equal(updated.strips[0].nestingFinished, true);
    assert.equal(updated.strips[1].nestingFinished, undefined);
    assert.deepEqual(updated.strips[0].plates.map(part => part.finished), [false, true]);
    const [cut] = setCutPartsFinished([updated], 0, [1], false);
    assert.equal(cut.strips[0].nestingFinished, true);
    assert.deepEqual(cut.strips[0].plates.map(part => part.finished), [false, false]);

    const previous = [sheet];
    assert.equal(setNestingStripsFinished(previous, 0, [group], true), previous);
    const pool = [{ ...merged, strips: [], nestingPlates: [], emptyStrips: [{ ...group, id: "old-id" }] }];
    const [updatedPool] = setNestingStripsFinished(pool, 0, [group], true);
    assert.equal(updatedPool.emptyStrips[0].nestingFinished, true);
    assert.equal(getPlacedNestingStrips(updatedPool).size, 0);
});
