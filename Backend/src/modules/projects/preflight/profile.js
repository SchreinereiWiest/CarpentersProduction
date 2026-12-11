export const EDGE_SIDES = ["ELID", "ERID", "ETID", "EBID"];
export const OUTER_SIDES = ["left", "right", "top", "bottom"];
export const MATERIAL_ROLES = ["corpus", "front", "back", "drawer", "free"];
export const OPTIONAL_RULES = ["frontGaps", "workspace", "edges"];
export const DEFAULT_PROFILE = {
  innerGap: 4, outerGaps: { left: 0, right: 0, top: 0, bottom: 0 },
  tolerance: 0.1, materials: {}, disabled: [], exceptions: []
};

export function preflightError(message, status = 400, code = "PREFLIGHT_INVALID") {
  return Object.assign(new Error(message), { status, statusCode: status, code });
}

export function asNumber(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function mm(value, label, min, max = 5000) {
  const number = asNumber(value);
  if (number === null || number < min || number > max) {
    throw preflightError(`${label}: Bitte einen Wert zwischen ${min} und ${max} mm eingeben.`);
  }
  return number;
}

function validateMaterial(id, knownIds, label) {
  if (!id || !knownIds.has(id)) throw preflightError(`${label}: Bitte ein Material aus dem eigenen Katalog wählen.`);
  return id;
}

function settings(value, knownIds) {
  const result = {};
  if (value.materialId) result.materialId = validateMaterial(value.materialId, knownIds, "Sollmaterial");
  if (value.thickness != null && value.thickness !== "") result.thickness = mm(value.thickness, "Sollstärke", 0.001);
  const edges = EDGE_SIDES.flatMap(side => {
    const id = value.edges?.[side];
    if (id === undefined || id === "") return [];
    return [[side, id === "none" || id === null ? null : validateMaterial(id, knownIds, "Kantenmaterial")]];
  });
  if (edges.length) result.edges = Object.fromEntries(edges);
  return result;
}

export function normalizeProfile(input, catalog) {
  const value = input ?? {};
  const knownIds = new Set(catalog.map(material => material.id));
  const materials = Object.fromEntries(MATERIAL_ROLES.map(role => [role, settings(value.materials?.[role] ?? {}, knownIds)]));
  for (const role of ["corpus", "front"]) validateMaterial(materials[role].materialId, knownIds, role === "corpus" ? "Korpusmaterial" : "Frontmaterial");

  if (!Array.isArray(value.exceptions) || value.exceptions.length > 200) {
    throw preflightError("Maximal 200 projektspezifische Ausnahmen sind möglich.");
  }
  const exceptions = value.exceptions.map(exception => {
    const id = typeof exception?.id === "string" ? exception.id.trim() : "";
    const reason = typeof exception?.reason === "string" ? exception.reason.trim() : "";
    if (!["cabinet", "front", "part"].includes(exception?.scope) || !id || id.length > 200 || !reason || reason.length > 500) {
      throw preflightError("Jede Ausnahme benötigt einen Objektbezug und eine Begründung.");
    }
    const overrides = settings(exception, knownIds);
    if (exception.innerGap != null && exception.innerGap !== "") overrides.innerGap = mm(exception.innerGap, "Zwischenfuge", 0);
    const outerGaps = OUTER_SIDES.flatMap(side => {
      const gap = exception.outerGaps?.[side];
      return gap == null || gap === "" ? [] : [[side, mm(gap, "Außenfuge", -100)]];
    });
    if (outerGaps.length) overrides.outerGaps = Object.fromEntries(outerGaps);
    if (!Object.keys(overrides).length) throw preflightError("Jede Ausnahme benötigt mindestens einen Sollwert.");
    return { scope: exception.scope, id, reason, ...overrides };
  });

  if (new Set(exceptions.map(item => `${item.scope}:${item.id}`)).size !== exceptions.length) {
    throw preflightError("Pro Objekt kann eine Ausnahme mit mehreren Sollwerten erfasst werden.");
  }

  return {
    innerGap: mm(value.innerGap, "Zwischenfuge", 0),
    outerGaps: Object.fromEntries(OUTER_SIDES.map(side => [
      side, mm(value.outerGaps?.[side], "Außenfuge / Überstand", -100)
    ])),
    tolerance: mm(value.tolerance, "Maßtoleranz", 0, 10),
    materials,
    disabled: OPTIONAL_RULES.filter(rule => Array.isArray(value.disabled) && value.disabled.includes(rule)),
    exceptions
  };
}

export function overridesFor(profile, object) {
  return [["cabinet", object.cabinetId], ["front", object.frontId], ["part", object.pid]]
    .flatMap(([scope, id]) => id == null ? [] : profile.exceptions.filter(item => item.scope === scope && item.id === String(id)));
}
