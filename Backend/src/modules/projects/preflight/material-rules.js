import { asNumber, EDGE_SIDES, overridesFor } from "./profile.js";

const key = value => String(value ?? "").trim();
const unique = values => [...new Set(values)];

export function materialCatalog(materials) {
  const keys = new Set();
  const byKey = new Map();
  for (const material of materials) {
    for (const value of unique([material.id, key(material.materialNumber), key(material.edgeArticleNumber)]).filter(Boolean)) {
      if (!byKey.has(value)) byKey.set(value, []);
      byKey.get(value).push(material);
    }
  }
  return {
    keys,
    find(value, kind) {
      const term = key(value);
      if (!term) return [];
      keys.add(term);
      return (byKey.get(term) ?? []).filter(material => material.id === term ||
        kind !== "id" && key(material.materialNumber) === term ||
        kind === "edge" && key(material.edgeArticleNumber) === term);
    }
  };
}

const present = material => material ? `${material.name || material.materialNumber || material.id} [${material.id}]` : null;

function checkMaterial(ctx, object, value, target, type) {
  const kind = type === "construction" ? "id" : "plate";
  const expected = ctx.catalog.find(target, "id")[0];
  const matches = ctx.catalog.find(value, kind);
  const title = type === "construction" ? "Material der Konstruktion" : "Material der Partlist";
  if (target && !expected) {
    ctx.add("Materialien", "MAT-01", "notCheckable", object, "Sollmaterial nicht im Katalog", target, null,
      "Soll-Profil oder Materialkatalog aktualisieren.", { blocking: true });
  }
  if (matches.length !== 1) {
    ctx.add("Materialien", "MAT-02", matches.length || !key(value) ? "notCheckable" : "error", object,
      `${title} fehlt, ist unbekannt oder nicht eindeutig`, present(expected) ?? target, value,
      "Eine eindeutige Materialnummer aus dem Katalog zuordnen.", { blocking: true });
    return null;
  }
  const [material] = matches;
  if (expected && material.id !== expected.id) {
    ctx.add("Materialien", "MAT-03", "error", object, `${title} weicht ab`, present(expected), present(material),
      "Materialzuordnung korrigieren oder eine begründete Ausnahme erfassen.");
  }
  return material;
}

function checkEdges(ctx, part, object, defaults, overrides) {
  if (ctx.profile.disabled.includes("edges")) return;
  const combined = typeof part.Kante === "string" ? part.Kante.split(":") : null;
  if (combined && combined.length !== 4) {
    ctx.add("Kanten", "EDGE-01", "error", object, "Kantenangabe hat kein gültiges Seitenformat",
      "Links : Rechts : Oben : Unten", part.Kante, "Kanten im Bauteil neu zuordnen.");
  }
  const expected = Object.assign({}, defaults, ...overrides.map(item => item.edges));
  for (let index = 0; index < EDGE_SIDES.length; index++) {
    const field = EDGE_SIDES[index];
    const side = ["links", "rechts", "oben", "unten"][index];
    const value = part[field] ?? combined?.[index];
    const ref = { ...object, side };
    if (combined?.length === 4 && part[field] != null && key(part[field]) !== key(combined[index])) {
      ctx.add("Kanten", "EDGE-02", "error", ref, "Kantenfelder widersprechen sich",
        combined[index], part[field], "Die Zuordnung dieser Seite im Bauteil korrigieren.");
    }
    const matches = ctx.catalog.find(value, "edge");
    const target = ctx.catalog.find(expected[field], "id")[0];
    if (expected[field] && !target) {
      ctx.add("Kanten", "EDGE-03", "notCheckable", ref, "Sollkante nicht im Materialkatalog",
        expected[field], value, "Kantenmaterial der Konstruktion oder des Soll-Profils korrigieren.", { blocking: true });
    }
    if (key(value) && matches.length !== 1) {
      ctx.add("Kanten", "EDGE-04", matches.length ? "notCheckable" : "error", ref,
        "Kantenmaterial unbekannt oder nicht eindeutig", present(target), value, "Kanten-ID im Katalog und im Bauteil abgleichen.", { blocking: true });
    } else if (target && target.id !== matches[0]?.id || Object.hasOwn(expected, field) && expected[field] === null && key(value)) {
      ctx.add("Kanten", "EDGE-05", "error", ref, key(value) ? "Kantenmaterial weicht ab" : "Kante fehlt",
        present(target) ?? "Ohne Kante", present(matches[0]), "Kantenzuordnung korrigieren oder eine begründete Ausnahme erfassen.");
    }
  }
}

export function checkPartMaterial(ctx, part, object, slot) {
  const role = slot?.materialRole ?? "free";
  const settings = ctx.profile.materials[role] ?? {};
  const overrides = overridesFor(ctx.profile, object);
  const target = overrides.findLast(item => item.materialId)?.materialId ?? settings.materialId ?? slot?.materialId;
  const material = checkMaterial(ctx, object, part.MID, target, "part");
  if (slot?.materialId && overrides.every(item => !item.materialId)) {
    const sourceMaterial = checkMaterial(ctx, object, slot.materialId, settings.materialId, "construction");
    if (sourceMaterial && material && sourceMaterial.id !== material.id && material.id === target) {
      ctx.add("Materialien", "MAT-05", "error", object, "Partlist und Konstruktion verwenden verschiedene Materialien",
        present(sourceMaterial), present(material), "Konstruktion und Partlist auf denselben Materialstand bringen.");
    }
  }
  const expectedThickness = overrides.findLast(item => item.thickness != null)?.thickness ?? settings.thickness;
  if (expectedThickness != null) {
    ctx.measure("Materialien", "MAT-04", object, "Stärke weicht vom Soll-Profil ab", expectedThickness, part.T,
      "Stärke korrigieren oder eine begründete Ausnahme erfassen.");
  } else if (asNumber(material?.thickness) > 0) {
    ctx.measure("Materialien", "MAT-06", object, "Stärke weicht vom Materialkatalog ab",
      material.thickness, part.T, "Stärke in der Partlist und im Materialkatalog abgleichen.");
  } else if (material && role === "free") {
    ctx.add("Materialien", "MAT-07", "notCheckable", object, "Materialstärke fehlt im Katalog",
      "Hinterlegte Materialstärke", null, "Materialstärke im Katalog oder im Soll-Profil hinterlegen.");
  }
  checkEdges(ctx, part, object, { ...slot?.edges, ...settings.edges }, overrides);
}
