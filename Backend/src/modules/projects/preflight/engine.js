import { exceptionFromFinding, findingConfirmation, findingExceptionKey } from "../../../../../Engine/src/contracts/project/preflight-exceptions.js";
import { asNumber, MATERIAL_ROLES, overridesFor } from "./profile.js";
import { checkFrontGeometry, checkWorkspace } from "./geometry-rules.js";
import { cabinetParts, checkPartList } from "./part-rules.js";
import { materialCatalog } from "./material-rules.js";

export const PREFLIGHT_ENGINE_VERSION = "1.2.0";

export function runPreflight({ cabinets, partList, workspace, profile, materials, cncConfig }) {
  const findings = [];
  const summary = { error: 0, warning: 0, exception: 0, information: 0, notCheckable: 0, passed: 0, blocking: 0 };
  const catalog = materialCatalog(materials);
  const confirmedFindings = new Map(profile.exceptions.filter(item => item.finding).map(item =>
    [findingExceptionKey(item.finding), item]
  ));
  const seenConfirmable = new Set();
  const add = (group, ruleId, severity, object, title, expected, actual, hint, details = {}) => {
    const finding = { ruleId, group, severity, object, title, expected: expected ?? null, actual: actual ?? null,
      hint, exceptions: overridesFor(profile, object).map(item => item.reason), ...details };
    const candidate = exceptionFromFinding(finding);
    if (candidate) {
      const key = findingExceptionKey(candidate.finding);
      // Repeated rows for the same object and measurement are one confirmable finding.
      if (seenConfirmable.has(key)) return;
      seenConfirmable.add(key);
    }
    const confirmation = candidate && findingConfirmation(finding, confirmedFindings);
    if (confirmation) {
      findings.push({ ...finding, severity: "exception", originalSeverity: severity, exceptionReason: confirmation.reason, blocking: false });
      summary.exception++;
      return;
    }
    findings.push(finding);
    summary[severity]++;
    if (severity === "error" || details.blocking) summary.blocking++;
  };
  const ctx = {
    add, catalog, profile, fronts: new Map(),
    measure(group, ruleId, object, title, expected, actual, hint, severity = "error", details) {
      const measurement = { tolerance: profile.tolerance, unit: "mm", ...details };
      const desired = asNumber(expected);
      const measured = asNumber(actual);
      if (desired === null || measured === null) {
        add(group, ruleId, "notCheckable", object, title, expected, actual, hint, measurement);
      } else if (Math.abs(desired - measured) > profile.tolerance + 1e-8) {
        add(group, ruleId, severity, object, title, desired, measured, hint, measurement);
      } else {
        summary.passed++;
      }
    }
  };
  for (const role of MATERIAL_ROLES) {
    const key = profile.materials[role]?.materialId;
    if (key) catalog.find(key, "id");
    for (const edge of Object.values(profile.materials[role]?.edges ?? {})) catalog.find(edge, "id");
  }
  for (const exception of profile.exceptions) {
    catalog.find(exception.materialId, "id");
    for (const edge of Object.values(exception.edges ?? {})) catalog.find(edge, "id");
  }

  if (!Array.isArray(cabinets)) {
    const referencesCabinet = rows => Array.isArray(rows) && rows.some(part =>
      part?._cabinetId || part?.Source || referencesCabinet(part?.Children));
    add("Grundlagen", "DATA-01", "notCheckable", {},
      "Konstruktion fehlt oder ist nicht lesbar", "Gespeichertes Cabinet-Dokument", null,
      "Konstruktion im Editor speichern oder bewusst freie Projektbauteile bestätigen.",
      { blocking: !Array.isArray(partList) || !partList.length || referencesCabinet(partList) });
  }
  if (!Array.isArray(partList) || !partList.length) add("Grundlagen", "DATA-02", "notCheckable", {},
    "Partlist fehlt oder ist leer", "Gespeicherte Stückliste mit Bauteilen", null, "Partlist erstellen und speichern.", { blocking: true });

  const models = [];
  const unique = new Set();
  const exterior = new Map();
  for (const cabinet of Array.isArray(cabinets) ? cabinets : []) {
    if (!cabinet?.id || unique.has(cabinet.id)) {
      add("Grundlagen", "DATA-03", "error", { cabinetId: cabinet?.id }, "Korpus-ID fehlt oder ist doppelt",
        "Eindeutige Korpus-ID", cabinet?.id, "Konstruktion mit eindeutigen IDs speichern.");
      continue;
    }
    unique.add(cabinet.id);
    for (const dimension of ["width", "height", "depth", "thickness"]) {
      const actual = asNumber(cabinet[dimension]);
      if (!(actual > 0)) add("Konstruktion", "CAB-01", "error", { cabinetId: cabinet.id, cabinetName: cabinet.name },
        "Korpusmaß ungültig", "Positives Maß in mm", { [dimension]: actual }, "Korpusmaße im Editor korrigieren.");
    }
    let model;
    try {
      model = cabinetParts(cabinet, typeof cncConfig === "function" ? cncConfig(cabinet) : cncConfig, catalog);
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof RangeError)) throw error;
      add("Grundlagen", "DATA-04", "notCheckable", { cabinetId: cabinet.id, cabinetName: cabinet.name },
        "Front- oder Section-Daten sind nicht lesbar", "Gültige Baumstruktur", null, "Korpus im Editor überprüfen.", { blocking: true });
      continue;
    }
    models.push(model);
    ctx.fronts.set(cabinet.id, model.fronts);
    exterior.set(cabinet.id, checkFrontGeometry(ctx, cabinet, model.fronts));
  }
  checkWorkspace(ctx, models.map(model => model.cabinet), workspace, exterior);
  if (Array.isArray(partList)) checkPartList(ctx, partList, models);
  return { findings, summary, materialKeys: [...catalog.keys].sort() };
}
