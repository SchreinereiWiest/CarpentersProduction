import test from "node:test";
import assert from "node:assert/strict";
import { runPreflight } from "../src/modules/projects/preflight/engine.js";
import { DEFAULT_PROFILE, normalizeProfile } from "../src/modules/projects/preflight/profile.js";
import { exceptionFromFinding } from "../../Engine/src/contracts/project/preflight-exceptions.js";
import { buildPartList } from "../../Engine/src/cabinet/partList/buildPartList.js";
import { suggestProfile } from "../src/modules/projects/preflight/profile-suggestion.js";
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
  innerGap: 4, outerGaps: { left: 0, right: 0, top: 0, bottom: 0 },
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
      assert.deepEqual(findings[0].anchor, { x: 299.5, y: 0, x2: 299.5, y2: 720 });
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
  front.materialId = "corpus";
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
  const overlap = check([source], list).findings.find(item => item.ruleId === "FRONT-03");
  assert.ok(overlap.anchor && Number.isFinite(overlap.anchor.x));
  assert.equal(exceptionFromFinding(overlap), null);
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


function adjacentCabinets(firstGap = 1.5, secondGap = 1.5) {
  const cabinets = [cabinet(), { ...cabinet(), id: "cab-2" }];
  for (const [index, source] of cabinets.entries()) {
    source.frontGap = 3;
    source.frontGapLeft = index === 0 ? 3 : secondGap;
    source.frontGapRight = index === 0 ? firstGap : 3;
    source.fronts = [{
      id: `front-${source.id}`, x: source.frontGapLeft, y: 0, height: 720,
      width: 600 - source.frontGapLeft - source.frontGapRight
    }];
  }
  return {
    cabinets,
    workspace: { version: 2, placements: {
      "cab-1": { pageId: "wall", x: 0, y: 0 },
      "cab-2": { pageId: "wall", x: 600, y: 0 }
    } }
  };
}

test("Zwei 1,5-mm-Kanten am Korpusstoß bilden eine gemeinsame Fuge von 3 mm", async () => {
  for (const [firstGap, secondGap] of [[1.5, 1.5], [1, 2], [3, 3]]) {
    const { cabinets, workspace } = adjacentCabinets(firstGap, secondGap);
    const list = await buildPartList(cabinets, materials);
    const profile = normalizeProfile({
      ...profileInput, outerGaps: { left: 3, right: 3, top: 0, bottom: 0 }
    }, materials);
    const result = check(cabinets, list, { workspace, profile });
    assert.ok(!result.findings.some(finding => finding.ruleId === "FRONT-05"));
    const joint = result.findings.find(finding => finding.ruleId === "FRONT-06");
    if (firstGap === 3) {
      assert.equal(joint.actual, 6);
      assert.equal(joint.expected, 3);
    } else assert.equal(joint, undefined);

    workspace.placements["cab-2"].pageId = "other-page";
    const separate = check(cabinets, list, { workspace, profile });
    assert.ok(!separate.findings.some(finding => finding.ruleId === "FRONT-06"));
    if (firstGap !== 3) assert.equal(separate.findings.filter(finding => finding.ruleId === "FRONT-05").length, 2);
  }
});

test("Außenfugen werden auf dem unbedeckten Teil einer versetzten Korpuskante weiter geprüft", async () => {
  const { cabinets, workspace } = adjacentCabinets();
  workspace.placements["cab-2"].y = 120;
  const list = await buildPartList(cabinets, materials);
  const profile = normalizeProfile({
    ...profileInput, outerGaps: { left: 3, right: 3, top: 0, bottom: 0 }
  }, materials);
  const result = check(cabinets, list, { workspace, profile });
  assert.equal(result.findings.filter(finding => finding.ruleId === "FRONT-05").length, 2);
  assert.ok(result.findings.some(finding => finding.ruleId === "FRONT-07"));
  assert.ok(!result.findings.some(finding => finding.ruleId === "FRONT-06"));
});

test("Vorschläge übernehmen Außenmaße aus dem Editor und behandeln geerbte Rückwände sowie Fachböden gesondert", async () => {
  const { cabinets, workspace } = adjacentCabinets();
  const catalog = [
    ...materials, { id: "corpus16", materialNumber: "WHITE", name: "Weiß", thickness: 16 }
  ];
  for (const source of cabinets) {
    source.backPanel = { construction: "butt", materialId: "corpus" };
    source.frontEdgeMaterialId = "front";
    source.sections = [{ id: "section", width: 562, height: 680, functionConfig: [{ id: "shelf", type: "shelf", compartmentCount: 2 }] }];
  }
  const suggested = suggestProfile({ cabinets, workspace, materials: catalog, cncConfig: () => ({}) });
  assert.deepEqual(suggested.profile.outerGaps, { left: 3, right: 3, top: 0, bottom: 0 });
  assert.equal(suggested.profile.jointGap, 3);
  assert.equal(suggested.profile.materials.corpus.materialId, "corpus");
  assert.equal(suggested.profile.materials.corpus.edges.ERID, "front");
  assert.equal(suggested.profile.materials.shelf.edges.ERID, "corpus");
  assert.deepEqual(suggested.profile.materials.back, { thickness: 8 });
  const list = await buildPartList(cabinets, catalog);
  // Ältere Partlists enthalten bei gleichem Dekor nur die Materialnummer.
  for (const row of rows(list)) delete row.materialId;
  assert.deepEqual(check(cabinets, list, { workspace, materials: catalog, profile: suggested.profile }).findings, []);
  const side = rows(list).find(row => row.Source.role === "side");
  side.T = 16;
  const inaccurate = check(cabinets, list, { workspace, materials: catalog, profile: suggested.profile });
  assert.ok(inaccurate.findings.some(f => f.ruleId === "MAT-03" && f.object.pid === side.PID && f.actual.includes("16 mm")));

  cabinets[1].materialId = "corpus16";
  const mixed = suggestProfile({ cabinets, workspace, materials: catalog, cncConfig: () => ({}) });
  assert.equal(mixed.profile.materials.corpus.materialId, undefined);
  assert.deepEqual(mixed.sources.corpus, ["corpus", "corpus16"]);
});

test("Neue Partlist-Zeilen behalten die Material-ID und die Frontstärke aus dem Katalog", async () => {
  const source = cabinet();
  const catalog = materials.map(material => material.id === "front" ? { ...material, thickness: 22 } : material);
  const list = await buildPartList([source], catalog);
  const front = rows(list).find(row => row.Source.type === "front");
  assert.equal(front.materialId, "front");
  assert.equal(front.T, 22);
  assert.equal(check([source], list, { materials: catalog }).summary.blocking, 0);
  front.MID = "WHITE";
  assert.ok(check([source], list, { materials: catalog }).findings.some(f => f.ruleId === "MAT-08"));
});


test("Bestätigte Befunde bleiben als erkannte Ausnahmen mit Soll, Ist und Begründung im Bericht", async () => {
  const source = cabinet();
  const partList = await buildPartList([source], materials);
  const bottom = rows(partList).find(part => part.Source.role === "horizontalPanel");
  bottom.L = 570;
  bottom.B = 520;
  const before = check([source], partList);
  const length = before.findings.find(item => item.ruleId === "PART-08-L");
  const width = before.findings.find(item => item.ruleId === "PART-08-B");
  const exception = { ...exceptionFromFinding(length), reason: "Zusätzliche Breite für die Anpassung vor Ort" };
  assert.equal(exception.id, bottom.PID);

  const withOne = normalizeProfile({ ...profileInput, exceptions: [exception] }, materials);
  const checked = check([source], partList, { profile: withOne });
  const accepted = checked.findings.find(item => item.severity === "exception");
  assert.deepEqual({
    rule: accepted.ruleId, originalSeverity: accepted.originalSeverity, expected: accepted.expected,
    actual: accepted.actual, reason: accepted.exceptionReason, blocking: accepted.blocking
  }, {
    rule: "PART-08-L", originalSeverity: "error", expected: 562,
    actual: 570, reason: exception.reason, blocking: false
  });
  assert.equal(checked.summary.exception, 1);
  assert.equal(checked.summary.blocking, 1);
  assert.ok(checked.findings.some(item => item.ruleId === "PART-08-B" && item.severity === "error"));

  const withBoth = normalizeProfile({ ...profileInput, exceptions: [
    exception, { ...exceptionFromFinding(width), reason: "Geplante kürzere Tiefe" }
  ] }, materials);
  const both = check([source], partList, { profile: withBoth });
  assert.equal(both.summary.exception, 2);
  assert.equal(both.summary.blocking, 0);

  bottom.L = 580;
  const changed = check([source], partList, { profile: withBoth });
  assert.ok(changed.findings.some(item => item.ruleId === "PART-08-L" && item.severity === "error"));
  assert.equal(changed.summary.exception, 1);
  assert.equal(changed.summary.blocking, 1);
});

test("Frontbefunde können ohne Begründung akzeptiert werden, Sollwert-Ausnahmen brauchen eine", async () => {
  const source = cabinet(3);
  const partList = await buildPartList([source], materials);
  const deviation = check([source], partList).findings.find(item => item.ruleId === "FRONT-04");
  const accepted = { ...exceptionFromFinding(deviation), reason: " " };
  assert.equal(accepted.scope, "front");
  assert.equal(accepted.id, "f1");
  assert.equal(accepted.finding.object.relatedFrontId, "f2");
  assert.throws(() => normalizeProfile({
    ...profileInput, exceptions: [{ scope: "front", id: "f1", reason: " ", innerGap: 3 }]
  }, materials), /Begründung/);
  assert.throws(() => normalizeProfile({
    ...profileInput, exceptions: [{ ...accepted, finding: { ...accepted.finding, ruleId: "FRONT-03" } }]
  }, materials), /kann nicht als Ausnahme bestätigt werden/);
  const confirmed = normalizeProfile({ ...profileInput, exceptions: [accepted] }, materials);
  const result = check([source], partList, { profile: confirmed });
  assert.equal(result.summary.blocking, 0);
  assert.equal(result.summary.exception, 1);
  assert.equal(result.findings.find(item => item.ruleId === "FRONT-04").exceptionReason, "");
  const changedTolerance = check([source], partList, { profile: { ...confirmed, tolerance: 0.2 } });
  assert.equal(changedTolerance.summary.blocking, 1);

  const { tolerance: _tolerance, ...legacyFinding } = accepted.finding;
  const legacy = normalizeProfile({ ...profileInput, exceptions: [{ ...accepted, finding: legacyFinding, reason: "Altbestand" }] }, materials);
  assert.equal(check([source], partList, { profile: legacy }).findings.find(item => item.ruleId === "FRONT-04").exceptionReason, "Altbestand");
});
