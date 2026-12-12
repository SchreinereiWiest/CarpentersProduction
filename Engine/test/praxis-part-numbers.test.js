import test from "node:test";
import assert from "node:assert/strict";
import { numberPraxisNesting, numberPraxisParts } from "../src/nesting/praxisPartNumbers.js";

test("numbers legacy Praxis layouts consistently across physical copies, placement and the pool", () => {
    const root = { PID: "part-a", Anzahl: 2 };
    const child = { PID: "part-b", Anzahl: 1 };
    const removed = { PID: "older-part", Anzahl: 1 };
    const group = { PID: "group", Plattentyp: "KO", Children: [child] };
    const parts = [root, group];

    const first = { id: 0, original: root };
    const second = { id: 1, original: root };
    const third = { id: 2, original: child };
    const old = { id: 3, original: removed };
    const strip = { id: 0, plates: [first, second, third] };
    const stored = [{ plates: [first, second, third, old], strips: [strip],
        nestingPlates: [{ strips: [strip] }],
        emptyStrips: [{ id: 1, plates: [old] }]
    }];

    const [sheet] = numberPraxisNesting(stored, parts);
    assert.deepEqual(sheet.plates.map(plate => plate.original.praxisPartNumber), [1, 1, 2, 3]);
    assert.deepEqual(sheet.nestingPlates[0].strips[0].plates.map(plate => plate.original.praxisPartNumber), [1, 1, 2]);
    assert.equal(sheet.emptyStrips[0].plates[0].original.praxisPartNumber, 3);
    assert.equal(sheet.plates[0].original.PID, "part-a");

    // A group move and a copied row leave existing numbers intact and reserve the old layout's number.
    const [movedGroup, nextPart] = numberPraxisParts(
        [{ ...group, Children: [child, root] }, { ...root, PID: "new-part", praxisPartNumber: 1 }],
        parts, stored
    );
    assert.deepEqual(movedGroup.Children.map(part => part.praxisPartNumber), [2, 1]);
    assert.equal(nextPart.praxisPartNumber, 4);
});
