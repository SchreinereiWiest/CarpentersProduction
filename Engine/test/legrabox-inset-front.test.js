import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_CABINET } from "../src/cabinet/cabinetDefaults.js";
import { DEFAULT_CNC } from "../src/cabinet/cnc/cncDefaults.js";
import { buildPartList } from "../src/cabinet/partList/buildPartList.js";
import { getLegraboxInsetFronts } from "../src/cabinet/sektions/front/frontAttachments.js";

const drawer = { id: "drawer", type: "legrabox", variant: "C", positionFromBottom: 80, createInsetFront: true };
const section = { id: "section", x: 19, y: 19, width: 562, height: 682, functionConfig: [drawer] };
const cabinet = { ...DEFAULT_CABINET, id: "cabinet", sections: [section] };

test("generates a Legrabox front with 5 mm clearance on each side and the corrected CNC pattern", async t => {
    t.mock.method(console, "log", () => {});

    const [front] = getLegraboxInsetFronts(cabinet, DEFAULT_CNC);
    assert.equal(front.x - section.x, 5);
    assert.equal(section.x + section.width - (front.x + front.width), 5);
    assert.equal(front.height, 200);
    assert.equal(front.y + front.height, 658.5);

    const config = { ...DEFAULT_CNC, legrabox: { ...DEFAULT_CNC.legrabox, insetFrontDrillOffset: 2 } };
    const [partList] = await buildPartList([cabinet], [], config);
    const part = partList.Children.find(item => item.Source?.frontId === front.id);
    assert.equal(part.B, 552);
    const holes = part.CNC.operations.filter(operation => operation.intentId === "front.drawerMount");
    assert.deepEqual(holes.map(({ x, y }) => [x, y]), [[149.5, 11], [149.5, 541], [57.5, 11], [57.5, 541]]);
});

test("only generates configured fronts and preserves an existing inset front for the same drawer", () => {
    const secondDrawer = { ...drawer, id: "drawer-2", positionFromBottom: 300, variant: "M" };
    const storedFront = {
        id: "stored-front",
        attachment: { type: "insetDrawer", sectionId: section.id, functionId: drawer.id }
    };
    const existing = {
        ...cabinet,
        fronts: [storedFront],
        sections: [{
            ...section,
            functionConfig: [drawer, secondDrawer, { ...drawer, id: "drawer-3", createInsetFront: false }]
        }]
    };

    const fronts = getLegraboxInsetFronts(existing, DEFAULT_CNC);
    assert.equal(fronts.length, 1);
    assert.equal(fronts[0].attachment.functionId, secondDrawer.id);
    assert.equal(fronts[0].y + fronts[0].height, 438.5);
});
