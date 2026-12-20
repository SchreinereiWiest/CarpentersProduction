import test from "node:test";
import assert from "node:assert/strict";
import { createPlateCutPlan } from "../src/nesting/cutPlan.js";
import { countUnplacedParts, isPlacedCutPart, setCutPartFinished } from "../src/nesting/cutStatus.js";
import { migrateNestingPartIdentities } from "../src/nesting/partIdentity.js";
import { numberPraxisNesting } from "../src/nesting/praxisPartNumbers.js";
import { splitPoolStripIntoIndividualParts } from "../src/nesting/placement/individualPartPlacement.js";
import {
  canPlaceIndividualPartInSpace, configureStripPlacement, findFreeSpaceAt, findNearestFreeSpace, getStripLayout
} from "../src/nesting/placement/manualStripPlacement.js";
import { createEmptyNestingPlate, nestStrips } from "../src/nesting/placement/nestingPlate.js";
import { placeStrip } from "../src/nesting/placement/placeStrip.js";
import { rebuildStripsAtSavedPositions, saveStripPositions } from "../src/nesting/placement/rebuildStripPositions.js";

const settings = { nestingMode: "1d", margin: 0, gap: 6, cutGap: 4, allowRotation: true };
const boardSize = { width: 400, height: 260 };

function parts(count, offset = 0) {
  return Array.from({ length: count }, (_, index) => ({
    id: offset + index,
    originalWidth: 40 + index,
    originalHeight: 55 + index,
    width: 46 + index,
    height: 61 + index,
    thickness: 19,
    material: "U960",
    EdgeL: "ABS",
    color: "#123456",
    finished: index === 1,
    original: { PID: "000042-L", Objektname: "Boden", MID: "U960", CNC: { operations: [] } }
  }));
}

const makeStrip = (id, plates, options = {}) => configureStripPlacement({
  id, type: "horizontal", partGap: 6, cutGap: 4, plates, ...options
}, {}, settings);

for (const count of [2, 3, 10]) {
  test(`löst ${count} Teile auf und erhält Ausrichtung, Metadaten und stabile Platzierungs-IDs`, () => {
    const sourceParts = parts(count, 20);
    const original = makeStrip(0, sourceParts, { rotation: count === 3 ? 90 : 0 });
    const otherPoolStrip = makeStrip("individual:20", parts(1, 200));
    const otherBoard = { ...createEmptyNestingPlate(boardSize, settings), cuts: [{ stripId: "individual:20:2" }] };
    const sheet = {
      settings, plates: sourceParts, strips: [], nestingPlates: [otherBoard], emptyStrips: [otherPoolStrip, original]
    };
    const before = structuredClone(sheet);
    const split = splitPoolStripIntoIndividualParts(sheet, "0");
    assert.deepEqual(sheet, before);
    assert.equal(split.plates, sheet.plates);
    assert.equal(split.strips, sheet.strips);
    assert.equal(split.nestingPlates, sheet.nestingPlates);
    assert.equal(split.emptyStrips[0], otherPoolStrip);
    const splitParts = split.emptyStrips.slice(1);
    assert.equal(splitParts.length, count);
    assert.equal(splitParts[0].id, "individual:20:3");
    assert.equal(new Set(splitParts.map(strip => strip.id)).size, count);
    assert.ok(splitParts.every(strip => strip.individualPart && strip.packingMode === "2d" && strip.id !== strip.partId));
    assert.deepEqual(splitParts.map(strip => String(strip.partId)), sourceParts.map(part => String(part.id)));
    assert.deepEqual(splitPoolStripIntoIndividualParts(sheet, 0), split);

    getStripLayout(original).items.forEach((previous, index) => {
      const strip = splitParts[index];
      const next = getStripLayout(strip).items[0];
      assert.deepEqual([next.width, next.height], [previous.width, previous.height]);
      assert.equal(strip.plates[0].original, sourceParts[index].original);
      assert.equal(strip.plates[0].finished, sourceParts[index].finished);
      assert.equal(strip.plates[0].EdgeL, "ABS");
      assert.equal(strip.plates[0].nestingRotation, count === 3 ? 0 : 90);
      assert.equal(strip.cutGap, 4);
      assert.equal(strip.placedWidth - next.width, 6);
      assert.equal(strip.placedHeight - next.height, 6);
      assert.equal(strip.cutOrientation, "horizontal");
    });
  });
}

test("weist platzierte, doppelte oder ungültige Gruppen und Auflösen im 2D-Modus ab", () => {
  const valid = makeStrip(1, parts(2));
  for (const sheet of [
    { settings, emptyStrips: [], strips: [valid] },
    { settings, emptyStrips: [valid], nestingPlates: [{ strips: [valid] }] },
    { settings, emptyStrips: [valid, { ...valid }] },
    { settings, emptyStrips: [valid, { id: 2, plates: [valid.plates[1]] }] },
    { settings, emptyStrips: [{ ...valid, plates: valid.plates.slice(0, 1) }] },
    { settings, emptyStrips: [{ ...valid, plates: [valid.plates[0], { ...valid.plates[1], width: -5 }] }] },
    { settings: { ...settings, nestingMode: "2d" }, emptyStrips: [valid] }
  ]) {
    assert.equal(splitPoolStripIntoIndividualParts(sheet, 1), sheet);
  }
});

test("erhält bei gesperrter Maserung die physische Drehung auch beim Wechsel der Schnittlage", () => {
  const original = makeStrip(3, parts(2));
  const locked = { ...settings, allowRotation: false };
  const split = splitPoolStripIntoIndividualParts({ settings: locked, emptyStrips: [original] }, 3);
  const individual = split.emptyStrips[0];
  const configured = configureStripPlacement(individual, { rotation: 90, cutOrientation: "vertical" }, locked);
  assert.equal(configured.cutOrientation, "vertical");
  assert.equal(configured.plates[0].nestingRotation, 90);
  assert.equal(configured.rotation, 0);
  assert.equal(configured.placedWidth, individual.placedWidth);
  assert.equal(configured.placedHeight, individual.placedHeight);
});

test("mischt Einzelteile und Strips auf Rest- und Masterplatten, erhält Schnittplan und Fertigstatus", () => {
  const group = makeStrip(0, parts(2, 100), { type: "vertical" });
  const pooled = makeStrip(1, parts(2, 200));
  const boards = [createEmptyNestingPlate({ width: 270, height: 220 }, settings, 2), createEmptyNestingPlate(boardSize, settings, 4)];
  const put = (strip, board, x, y) => {
    // Simulate older saved layouts that allowed positions inside a free rectangle.
    const space = board.freeSpaces.find(candidate => canPlaceIndividualPartInSpace(candidate, strip, x, y, settings.cutGap));
    assert.ok(space);
    placeStrip(strip, { x, y, space }, boards, board.freeSpaces, settings);
  };
  put(group, boards[0], 0, 0);
  const sheet = { MID: "U960", settings, strips: [group], nestingPlates: boards, emptyStrips: [pooled],
    plates: [...group.plates, ...pooled.plates] };
  const split = splitPoolStripIntoIndividualParts(sheet, pooled.id);
  const [first, second] = split.emptyStrips.map(strip => structuredClone(strip));
  put(first, boards[0], 100, 40);
  put(second, boards[1], 120, 35);

  const mixed = { ...split, strips: [group, first, second], emptyStrips: [] };
  assert.equal(countUnplacedParts([mixed]), 0);
  assert.ok(isPlacedCutPart(mixed, second.partId));
  assert.equal(boards[0].plates.length, 3);
  assert.equal(boards[0].plates.find(part => part.id === first.partId).placementId, first.id);
  assert.equal(boards[1].plates[0].finished, true);
  assert.ok(boards.every(board => board.freeSpaces.every(space => space.sheet === board.id)));

  const plan = createPlateCutPlan(mixed, boards[0]);
  assert.ok(plan.cuts.some(cut => cut.stripId === first.id));
  const internalY = group.plates[0].height;
  assert.ok(!boards[0].cuts.some(cut => cut.stripId === group.id && cut.x === group.x && cut.y === internalY));
  assert.ok(!plan.cuts.some(cut => cut.stripId === group.id && cut.direction === "horizontal"
    && cut.position === internalY + settings.cutGap / 2));
  assert.ok(boards[0].cuts.filter(cut => cut.stripId === group.id).every(cut => cut.placementId === group.id));

  const [reloaded] = migrateNestingPartIdentities(JSON.parse(JSON.stringify(setCutPartFinished([mixed], 0, first.partId, true))));
  assert.equal(reloaded.strips[1].plates[0].finished, true);
  const [numbered] = numberPraxisNesting([reloaded], [{ PID: "000042-L", praxisPartNumber: 8 }]);
  assert.equal(numbered.nestingPlates[0].plates.find(part => part.id === first.partId).original.praxisPartNumber, 8);
  assert.equal(numbered.strips[1].partId, first.partId);

  const fixed = rebuildStripsAtSavedPositions(reloaded.nestingPlates, saveStripPositions(reloaded.nestingPlates, group.id), settings);
  assert.deepEqual(fixed.strips.map(({ id, sheet, x, y }) => [id, sheet, x, y]), [[first.id, 2, 100, 40], [second.id, 4, 120, 35]]);
  assert.ok(fixed.nestingPlates.every(board => board.plates.length === 1 && board.plates[0].finished));
  const repacked = nestStrips(fixed.strips, boardSize, settings, fixed.nestingPlates);
  assert.deepEqual(repacked.slice(0, 2).map(board => [board.id, board.width]), [[2, 270], [4, 400]]);
  assert.deepEqual(repacked.flatMap(board => board.strips).map(strip => strip.id).sort(), [first.id, second.id].sort());
  assert.ok(repacked.flatMap(board => board.strips).every(strip => strip.individualPart && strip.plates.length === 1));
});

test("nutzt für Einzelteile und vollständige Strips dieselben Fangpunkte und prüft freie Flächen", () => {
  const grouped = makeStrip(0, parts(2));
  const [individual] = splitPoolStripIntoIndividualParts({ settings, emptyStrips: [grouped] }, 0).emptyStrips;
  const board = createEmptyNestingPlate(boardSize, settings);
  const first = board.freeSpaces[0];
  for (const strip of [grouped, individual]) {
    assert.equal(findFreeSpaceAt(board, strip, 145, 55, settings.cutGap), undefined);
    assert.equal(findFreeSpaceAt(board, strip, 0, 0, settings.cutGap), first);
    assert.deepEqual(findNearestFreeSpace(board, strip, { x: 145, y: 55 }, settings.cutGap), {
      space: first, x: 0, y: 0, distanceSquared: 145 ** 2 + 55 ** 2
    });
  }
  const placed = { ...grouped, x: 0, y: 0 };
  const right = { ...first, x: placed.placedWidth + settings.cutGap, width: first.width - placed.placedWidth - settings.cutGap };
  const occupied = { ...board, strips: [placed], freeSpaces: [first, right] };
  assert.equal(findFreeSpaceAt(occupied, individual, 0, 0, settings.cutGap), undefined);
  assert.equal(findNearestFreeSpace(occupied, individual, { x: 60, y: 70 }, settings.cutGap)?.space, right);
});

test("erhält Platzierungen am Rand und berücksichtigt einen Rest genau in Sägefugenstärke", () => {
  const [individual] = splitPoolStripIntoIndividualParts({
    settings, emptyStrips: [makeStrip(0, parts(2))]
  }, 0).emptyStrips;
  const trimmedBoard = createEmptyNestingPlate({ width: individual.placedWidth + 2, height: individual.placedHeight }, settings);
  const corner = findNearestFreeSpace(trimmedBoard, individual, { x: 0, y: 0 }, settings.cutGap);
  assert.ok(corner);
  placeStrip({ ...individual }, corner, [trimmedBoard], trimmedBoard.freeSpaces, settings);
  const rebuilt = rebuildStripsAtSavedPositions([trimmedBoard], saveStripPositions([trimmedBoard]), settings);
  assert.deepEqual(rebuilt.strips.map(({ x, y }) => [x, y]), [[0, 0]]);

  const board = createEmptyNestingPlate({ width: individual.placedWidth + 4, height: individual.placedHeight }, settings);
  const space = board.freeSpaces[0];
  assert.equal(canPlaceIndividualPartInSpace(space, individual, 2, 0, 4), false);
  assert.equal(canPlaceIndividualPartInSpace(space, individual, 0, 0, 4), true);
  placeStrip({ ...individual }, { x: 0, y: 0, space }, [board], board.freeSpaces, settings);
  assert.equal(board.freeSpaces.length, 0);
  assert.equal(board.cuts[0]?.width, 4);
  assert.equal(board.cuts[0]?.placementId, individual.id);
});
