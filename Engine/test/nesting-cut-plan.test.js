import test from "node:test";
import assert from "node:assert/strict";
import { createPlateCutPlan, paginateNestingCuts } from "../src/nesting/cutPlan.js";

test("Schnittplan übernimmt Reihenfolge, Maße und Richtung der Plattenschnitte", () => {
  const group = { MID: "U960", T: 19, settings: { cutGap: 4 } };
  const plate = {
    placedWidth: 2800,
    placedHeight: 2070,
    cuts: [
      { x: 600, y: 0, width: 4, height: 2070, stripId: "A" },
      { x: 0, y: 720, width: 600, height: 4, stripId: "A" }
    ]
  };

  const plan = createPlateCutPlan(group, plate, 0);

  assert.equal(plan.material, "U960");
  assert.equal(plan.cuts.length, 2);
  assert.deepEqual(
    plan.cuts.map(({ number, direction, position, length, stripId }) => ({ number, direction, position, length, stripId })),
    [
      { number: 1, direction: "vertical", position: 602, length: 2070, stripId: "A" },
      { number: 2, direction: "horizontal", position: 722, length: 600, stripId: "A" }
    ]
  );
});

test("lange Schnittfolgen werden ausgewogen auf Spalten und Seiten verteilt", () => {
  const cuts = Array.from({ length: 47 }, (_, index) => ({ number: index + 1 }));
  const pages = paginateNestingCuts(cuts);

  assert.deepEqual(pages.map((page) => page.cuts.length), [24, 23]);
  assert.deepEqual(pages.map((page) => page.columns.map((column) => column.length)), [
    [12, 12],
    [12, 11]
  ]);
  assert.equal(pages[0].startNumber, 1);
  assert.equal(pages[1].endNumber, 47);
});

const strip = { id: "A", sheet: 2, x: 25, y: 30, placedWidth: 100, placedHeight: 180, plates: [{ id: 1 }, { id: 2 }] };
const sheet = { MID: "U960", settings: { cutGap: 4 }, strips: [strip] };

test("lässt in alten gespeicherten Listen interne Schnitte aus und erhält die Plattengrenzen", () => {
  const plate = { id: 2, width: 300, height: 300, cuts: [
    { x: 25, y: 95, width: 100, height: 4, placementId: "A" },
    { x: 125, y: 0, width: 4, height: 300, stripId: "A" },
    { x: 61, y: 30, width: 4, height: 180 },
    { x: 25, y: 210, width: 100, height: 4, stripId: "A" }
  ] };
  const loaded = JSON.parse(JSON.stringify(plate));
  const { cuts } = createPlateCutPlan(sheet, loaded);
  assert.deepEqual(cuts.map(({ number, direction, position }) => [number, direction, position]), [
    [1, "vertical", 127], [2, "horizontal", 212]
  ]);
  assert.deepEqual(loaded, plate);
  assert.equal(createPlateCutPlan(sheet, { ...loaded, cuts: [plate.cuts[0]] }).cuts.length, 0);
});

test("leitet bei fehlender Schnittliste nur Außenkanten her und respektiert eine leere Schnittliste", () => {
  const plate = { id: 2, width: 300, height: 300, strips: [strip] };
  assert.deepEqual(createPlateCutPlan(sheet, plate).cuts.map(({ direction, position }) => [direction, position]), [["vertical", 127]]);
  assert.equal(createPlateCutPlan(sheet, { ...plate, cuts: [] }).cuts.length, 0);
  const overlapsCut = { ...strip, id: "B", x: 75, y: 230, placedHeight: 35, plates: [{ id: 3 }] };
  const plan = createPlateCutPlan(sheet, { ...plate, strips: [strip, overlapsCut] });
  assert.deepEqual(plan.cuts.map(({ stripId, position }) => [stripId, position]), [["B", 177]]);
});
