import test from "node:test";
import assert from "node:assert/strict";
import { runPreflight } from "../src/modules/projects/preflight/engine.js";
import { DEFAULT_PROFILE, normalizeProfile } from "../src/modules/projects/preflight/profile.js";
import { buildPartList } from "../../Engine/src/cabinet/partList/buildPartList.js";
import { classifyPreflight, revisionHash } from "../src/modules/projects/preflight/revision.js";
import { DEFAULT_CABINET } from "../../Engine/src/cabinet/cabinetDefaults.js";

const materials = [
  { id: "corpus", materialNumber: "WHITE", name: "Weiß", thickness: 19, edgeArticleNumber: "EDGE-WHITE" },
  { id: "front", materialNumber: "OAK", name: "Eiche", thickness: 19 },
  { id: "back", materialNumber: "BACK", name: "Rückwand", thickness: 8 },
  { id: "edge", materialNumber: "EDGE", name: "Sichtkante" }
];
const profileInput = {
  ...DEFAULT_PROFILE,
  materials: { corpus: { materialId: "corpus" }, front: { materialId: "front" }, back: { materialId: "back" } }
};
const profile = normalizeProfile(profileInput, materials);
const cabinet = (gap = 4) => ({
  ...structuredClone(DEFAULT_CABINET),
  id: "cab-1", name: "Unterschrank",
  materialId: "corpus", frontMaterialId: "front", frontGap: 4, frontGrainDirection: "vertical",
  backPanel: { construction: "butt", thickness: 8, materialId: "back", materialSource: "legacy" },
  fronts: [
    { id: "f1", width: 298, height: 720, x: 0, y: 0, attachment: { type: "door", hingeSide: "left" } },
    { id: "f2", width: 600 - 298 - gap, height: 720, x: 298 + gap, y: 0, attachment: { type: "door", hingeSide: "right" } }
  ]
});
const rows = list => list.flatMap(root => root.Children ?? []);
const check = (cabinets, partList, options = {}) => runPreflight({ cabinets, partList, materials, profile, ...options });

test("Tatsächliche Frontfugen statt gespeichertem Fugenparameter prüfen", async () => {
  for (const gap of [4, 3.9, 3]) {
    const source = cabinet(gap);
    const list = await buildPartList([source], materials);
    const result = check([source], list);
    const findings = result.findings.filter(item => item.ruleId === "FRONT-04");
    if (gap === 3) {
      assert.deepEqual(findings.map(({ expected, actual }) => ({ expected, actual })), [{ expected: 4, actual: 3 }]);
      assert.equal(findings[0].object.frontId, "f1");
    } else {
      assert.deepEqual(result.findings, []);
      assert.ok(result.summary.passed > 0);
    }
  }
});

test("Zusammengefasste Fronten und horizontale Platten behalten ihre Stückzahl", async () => {
  const source = cabinet();
  source.quantity = 3;
  source.fronts = source.fronts.map(({ attachment: _attachment, ...front }) => front);
  const list = await buildPartList([source], materials);
  const front = rows(list).find(item => item.Source?.type === "front");
  assert.equal(front.Anzahl, 6);
  assert.deepEqual(front._partInstances.map(item => item.quantity), [3, 3]);
  assert.equal(check([source], list).summary.blocking, 0);
  for (const row of rows(list)) delete row._partInstances;
  assert.equal(check([source], list).summary.blocking, 0);
});

test("Breite für durchgehende Seiten und für durchgehende Böden getrennt prüfen", async () => {
  for (const continuous of ["side", "bottom"]) {
    const source = { ...cabinet(), continuous };
    const list = await buildPartList([source], materials);
    const bottom = rows(list).find(item => item.Source?.role === "horizontalPanel");
    assert.equal(bottom.L, continuous === "side" ? 562 : 600);
    assert.equal(check([source], list).summary.blocking, 0);
    bottom.L = 570;
    const finding = check([source], list).findings.find(item => item.ruleId === "PART-08-L");
    assert.equal(finding.object.pid, bottom.PID);
    assert.equal(finding.expected, continuous === "side" ? 562 : 600);
    assert.equal(finding.actual, 570);
  }
});

test("Falsches Material, Stärke, Seite und begründete Kantenausnahme", async () => {
  const source = cabinet();
  const list = await buildPartList([source], materials);
  const front = rows(list).find(item => item.Source?.type === "front");
  front.MID = "WHITE";
  front.T = 17;
  front.ELID = "EDGE";
  front.Kante = "EDGE:OAK:OAK:OAK";
  front.ETID = "UNKNOWN";
  front.Kante = "EDGE:OAK:UNKNOWN:OAK";
  const findings = check([source], list).findings.filter(item => item.object.pid === front.PID);
  assert.ok(findings.some(item => item.ruleId === "MAT-03" && item.object.frontId === "f1" && item.expected.includes("Eiche")));
  assert.ok(findings.some(item => item.ruleId === "PART-08-T"));
  assert.ok(findings.some(item => item.ruleId === "EDGE-04" && item.object.side === "oben"));
  assert.ok(findings.some(item => item.ruleId === "EDGE-05" && item.object.side === "links"));

  const exception = { scope: "part", id: front.PID, reason: "Sichtseite", edges: { ELID: "edge" } };
  const allowed = check([source], list, { profile: normalizeProfile({ ...profileInput, exceptions: [exception] }, materials) });
  assert.ok(!allowed.findings.some(item => item.ruleId === "EDGE-05" && item.object.side === "links"));
  assert.ok(allowed.findings.some(item => item.exceptions.includes("Sichtseite")));
});

test("Fehlende, doppelte, verwaiste und freie Teile unterscheiden", async () => {
  const source = cabinet();
  const list = await buildPartList([source], materials);
  const [root] = list;
  const front = root.Children.find(item => item.Source?.type === "front");
  const side = root.Children.find(item => item.Source?.role === "side");
  root.Children = root.Children.filter(item => item !== side);
  root.Children.push(structuredClone(front), { PID: "orphan", _cabinetId: "old", Plattentyp: "Seite", L: 10, B: 10, T: 19, Anzahl: 1, MID: "WHITE" });
  list.push({ PID: "free", Plattentyp: "plate", L: 10, B: 10, T: 19, Anzahl: 1, MID: "WHITE", manual: true });
  const result = check([source], list);
  for (const rule of ["PART-02", "PART-05", "PART-09", "PART-10"]) assert.ok(result.findings.some(item => item.ruleId === rule), rule);
  assert.deepEqual(result.findings.filter(item => item.object.pid === "free").map(item => item.severity), ["information"]);
});

test("Fehlende Geometrie, Kollisionen und nicht prüfbare Grundlagen sind sichtbar", async () => {
  const source = cabinet();
  const list = await buildPartList([source], materials);
  source.fronts[1].x = 297;
  assert.ok(check([source], list).findings.some(item => item.ruleId === "FRONT-03"));
  source.fronts[1].width = -5;
  assert.ok(check([source], list).findings.some(item => item.ruleId === "FRONT-01" && item.severity === "error"));
  source.fronts[1].x = null;
  assert.ok(check([source], list).findings.some(item => item.ruleId === "FRONT-01" && item.severity === "notCheckable" && item.blocking));
  const missing = check(null, null);
  assert.equal(missing.summary.passed, 0);
  assert.equal(missing.summary.notCheckable, 2);
  assert.equal(missing.summary.blocking, 2);
});

test("Ein fremdes oder fehlendes Material kann nicht als Soll gespeichert werden", () => {
  assert.throws(() => normalizeProfile({
    ...profileInput, materials: { ...profileInput.materials, front: { materialId: "other-tenant" } }
  }, materials), /eigenen Katalog/);
  assert.throws(() => normalizeProfile({ ...profileInput, innerGap: "" }, materials), /Zwischenfuge/);
  const withBlankEdge = normalizeProfile({ ...profileInput, materials: {
    ...profileInput.materials, front: { materialId: "front", edges: { ERID: "none" } }
  } }, materials);
  assert.deepEqual(normalizeProfile(withBlankEdge, materials), withBlankEdge);
});

test("Kompakte Korpusvarianten behalten die Referenzen ihrer physischen Instanzen", async () => {
  const first = cabinet();
  const second = cabinet();
  first.linkedCabinetGroupId = second.linkedCabinetGroupId = "variants";
  second.id = "cab-2";
  second.fronts = second.fronts.map(front => ({ ...front, id: `variant-${front.id}` }));
  const compact = { ...first, quantity: 2, variantInstanceIds: [first.id, second.id] };
  const list = await buildPartList([first, second], materials);
  const recent = check([compact], list);
  assert.deepEqual(recent.findings.filter(item => item.severity === "error"), []);
  for (const row of rows(list)) delete row._partInstances;
  const legacy = check([compact], list);
  assert.deepEqual(legacy.findings.filter(item => item.severity === "error"), []);
});

test("Frontlinien werden ausschließlich zwischen Korpussen mit gemeinsamem Bezug verglichen", async () => {
  const first = cabinet();
  const second = { ...cabinet(), id: "cab-2", height: 730 };
  const list = await buildPartList([first, second], materials);
  const workspace = { version: 2, placements: {
    "cab-1": { pageId: "wall", x: 0, y: 0 },
    "cab-2": { pageId: "wall", x: 600, y: 0 }
  } };
  assert.ok(check([first, second], list, { workspace }).findings.some(item => item.ruleId === "FRONT-07"));
  workspace.placements["cab-2"].pageId = "different-wall";
  assert.ok(!check([first, second], list, { workspace }).findings.some(item => item.ruleId === "FRONT-07"));
});

test("Eine Freigabe gilt für genau eine Dateirevision, ein Soll-Profil und eine Engine-Version", () => {
  const values = { profile: { innerGap: 4, tolerance: 0.1 }, files: [{ id: "cabinet.json", serverVersion: 1 }] };
  const equivalent = { files: [{ serverVersion: 1, id: "cabinet.json" }], profile: { tolerance: 0.1, innerGap: 4 } };
  const run = { revision: revisionHash(values), engineVersion: "1", acknowledgedAt: new Date(), summary: { blocking: 0 } };
  assert.equal(classifyPreflight(run, revisionHash(equivalent), "1", true), "released");
  values.files[0].serverVersion++;
  assert.equal(classifyPreflight(run, revisionHash(values), "1", true), "stale");
  values.files[0].serverVersion--;
  values.profile.innerGap = 3;
  assert.equal(classifyPreflight(run, revisionHash(values), "1", true), "stale");
  assert.equal(classifyPreflight(run, run.revision, "2", true), "stale");
  assert.equal(classifyPreflight({ ...run, summary: { blocking: 1 } }, run.revision, "1", true), "failed");
});
