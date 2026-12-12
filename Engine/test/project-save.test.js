import assert from "node:assert/strict";
import test from "node:test";
import { deletePartListPosition, getManualPartOrigin, mergeManualPartList, prepareProjectPartList, reconcilePartList } from "../src/cabinet/projectSave.js";
import { resizePartQuantity, visiblePartList } from "../src/shared/part-list.js";
import { expandCncMachiningVariants, updateCncMachiningVariantHeader } from "../src/cnc/machiningVariants.js";
import { flattenPartList } from "../src/cnc/flattenPartList.js";
import { createPlateList } from "../src/nesting/createPlates.js";
import { isNestingStale } from "../src/nesting/partListFreshness.js";

test("keeps a manually changed legacy part and skips its generated duplicate", () => {
  const generated = [{
    PID: "1",
    _generatedId: "cabinet:root",
    _cabinetId: "cabinet",
    Objektname: "Korpus",
    Plattentyp: "KO",
    Children: [
      { PID: "2", _generatedId: "cabinet:part:1", _cabinetId: "cabinet", Objektname: "Seiten", Plattentyp: "Seite", L: 700 },
      { PID: "3", _generatedId: "cabinet:part:2", _cabinetId: "cabinet", Objektname: "Rückwand", Plattentyp: "Back", MID: "generated" }
    ]
  }];
  const manualBack = {
    PID: "legacy-back",
    _cabinetId: "cabinet",
    Objektname: "Rückwand manuell",
    Plattentyp: "Back",
    MID: "legacy-manual",
    manual: true,
    _manualOrigin: {
      _generatedId: "cabinet:part:2",
      _cabinetId: "cabinet",
      Objektname: "Rückwand",
      Plattentyp: "Back"
    }
  };
  const existing = [{
    PID: "old-root",
    _cabinetId: "cabinet",
    Objektname: "Korpus",
    Plattentyp: "KO",
    Children: [manualBack]
  }];

  const [root] = mergeManualPartList(generated, existing);
  assert.equal(root.Children.length, 2);
  assert.equal(root.Children.filter(part => part.Plattentyp === "Back").length, 1);
  assert.deepEqual(root.Children.find(part => part.Plattentyp === "Back"), manualBack);
});

test("behält Gruppenidentität, gelöschte Positionen und manuell verschobene Bauteile beim Update", () => {
    const cut = (PID, name) => ({
        PID, _sourceSystem: "cabinet", _sourceId: name, Plattentyp: "plate", Objektname: name,
        Anzahl: 2, L: 600, B: 400, T: 19, MID: "PL-19", ETID: "EDGE-A"
    });
    const moved = cut("2", "Blende");
    const removed = cut("3", "Sockel");
    const root = { PID: "1", _generatedId: "cabinet:root", Plattentyp: "KO", Objektname: "Korpus", Anzahl: 1, Children: [moved, removed] };
    const manualGroup = { PID: "4", _partListType: "group", Objektname: "Nacharbeit", Anzahl: 1, Children: [], manual: true, _manualAdded: true };
    const anotherEmptyGroup = { ...manualGroup, PID: "5", Objektname: "Leere Gruppe" };
    const existing = deletePartListPosition([
        { ...root, Children: [] },
        { ...manualGroup, Children: [{
            ...moved, Objektname: "Blende manuell", ETID: "EDGE-B", manual: true,
            _manualPlacement: true, _manualOrigin: getManualPartOrigin(moved)
        }] },
        anotherEmptyGroup
    ], removed, false, root);
    const generated = [{
        ...root, PID: "8", Children: [{ ...moved, PID: "9", L: 620 }, removed, cut("2", "Neu")]
    }];

    const { parts, conflicts } = reconcilePartList(generated, existing);
    const [savedRoot, savedManualGroup, savedEmptyGroup] = visiblePartList(parts);
    assert.equal(savedRoot.PID, "1");
    assert.deepEqual(savedRoot.Children.map(part => part.Objektname), ["Neu"]);
    assert.notEqual(savedRoot.Children[0].PID, "2");
    assert.equal(savedManualGroup.Children[0].PID, "2");
    assert.equal(savedManualGroup.Children[0].ETID, "EDGE-B");
    assert.deepEqual(savedEmptyGroup, anotherEmptyGroup);
    assert.deepEqual(conflicts, [{ name: "Blende manuell", missing: false }]);
    assert.deepEqual(createPlateList(parts).flatMap(sheet => sheet.plates).map(plate => plate.original.Objektname).sort(),
        ["Blende manuell", "Blende manuell", "Neu", "Neu"]);
    assert.deepEqual(flattenPartList(parts).map(part => part.PID).sort(), ["1", "2", "4", "5", savedRoot.Children[0].PID].sort());
});

test("gleicht eine festgesetzte Position mit geänderter automatischer Gruppierung ab", () => {
    const single = (PID, name) => ({
        PID, _sourceId: name, _generatedId: name,
        Objektname: name, L: 600, B: 400, T: 19, Anzahl: 1,
        _partInstances: [{ sourceId: name, generatedId: name, quantity: 1 }]
    });
    const left = single("2", "links");
    const right = single("3", "rechts");
    const combined = { ...left, Anzahl: 2, _partInstances: [...left._partInstances, ...right._partInstances] };
    const root = { PID: "1", Plattentyp: "KO", _generatedId: "root", Children: [] };
    const locked = part => ({ ...part, MID: "manuell", manual: true, _manualOrigin: getManualPartOrigin(part) });

    const [split] = mergeManualPartList([{ ...root, Children: [left, right] }], [{ ...root, Children: [locked(combined)] }]);
    assert.deepEqual(split.Children.map(part => [part.Objektname, part.Anzahl, part.MID]), [["links", 2, "manuell"]]);

    const [joined] = mergeManualPartList([{ ...root, Children: [combined] }], [{ ...root, Children: [locked(left), right] }]);
    assert.deepEqual(joined.Children.map(part => [part.PID, part._sourceId, part.Anzahl, part.MID]), [
        ["2", "links", 1, "manuell"],
        ["3", "rechts", 1, undefined]
    ]);
});

test("erkennt ein veraltetes Nesting anhand der physischen Bauteile", () => {
    const part = { PID: "P", Plattentyp: "plate", Anzahl: 2, L: 600, B: 400, T: 19, MID: "PL-19", ELID: "EDGE-A" };
    const original = [part, { PID: "empty", Plattentyp: "KO", Children: [] }];
    const nesting = createPlateList(original);
    assert.equal(isNestingStale(original, nesting), false);
    assert.equal(isNestingStale([{ ...part, ELID: "EDGE-B" }], nesting), true);
    assert.equal(isNestingStale([{ ...part, Anzahl: 1 }], nesting), true);
});

test("behält die Seitenprogramme bei einer Mengenänderung und trennt gleiche Seitenkennungen", () => {
    const part = {
        PID: "P", Anzahl: 3,
        CNC: {
            machiningVariants: [
                { id: "left", side: "left", quantity: 1 },
                { id: "right", side: "right", quantity: 1 },
                { id: "left", side: "left", quantity: 1 }
            ]
        }
    };
    const physical = expandCncMachiningVariants(part);
    assert.deepEqual(physical.map(item => item.PID), ["P-L", "P-R", "P-L-2"]);
    const selected = physical[2]._cncMachiningVariant.id;
    const updated = updateCncMachiningVariantHeader(part, selected, { sy: true });
    assert.equal(updated.CNC.machiningVariants[0].cnc, undefined);
    assert.equal(updated.CNC.machiningVariants[2].cnc.header.sy, true);
    assert.equal(expandCncMachiningVariants(resizePartQuantity(part, 1)).length, 1);
    assert.deepEqual(expandCncMachiningVariants(resizePartQuantity(resizePartQuantity(part, 1), 3)).map(item => item.PID),
        physical.map(item => item.PID));
});

test("überschreibt manuelle Ergänzungen nur bei ausdrücklich gesetzter Option", async () => {
    const manual = { PID: "manual", Plattentyp: "plate", Objektname: "Manuelle Platte", manual: true, _manualAdded: true };
    const options = { cabinets: [], existingData: [manual] };
    assert.deepEqual(await prepareProjectPartList(options), [manual]);
    assert.deepEqual(await prepareProjectPartList({ ...options, overwriteManual: true }), []);
});
