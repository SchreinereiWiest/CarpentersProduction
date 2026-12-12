import { asNumber, EDGE_SIDES, overridesFor } from "./profile.js";

const key = value => String(value ?? "").trim();
const unique = values => [...new Set(values)];

const edgeSku = material => key(material?.edgeMaterial ? material.edgeMaterial.edgeArticleNumber : material?.edgeArticleNumber);

export function materialCatalog(materials) {
  const keys = new Set();
  const byKey = new Map();
  for (const material of materials) {
    for (const value of unique([material.id, key(material.materialNumber), edgeSku(material)]).filter(Boolean)) {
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
      const candidates = (byKey.get(term) ?? []).filter(material => kind !== "plate" || material.kind !== "edge");
      const exact = candidates.find(material => material.id === term);
      if (exact) return [exact];
      if (kind === "id") return [];
      if (kind === "edge") {
        const standalone = candidates.filter(material => material.kind === "edge" && key(material.materialNumber) === term);
        if (standalone.length) return standalone;
        const articles = candidates.filter(material => edgeSku(material) === term);
        if (articles.length) return articles;
        const assignedEdges = candidates.filter(material => key(material.materialNumber) === term &&
          (edgeSku(material) || material.edgeMaterialId));
        if (assignedEdges.length) return assignedEdges;
      }
      return candidates.filter(material => key(material.materialNumber) === term);
    }
  };
}

const thicknessOf = material => {
  const thickness = asNumber(material?.thickness);
  return thickness > 0 ? thickness : null;
};
const edgeCode = material => edgeSku(material) || key(material?.edgeMaterialId) ||
  key(material?.materialNumber) || key(material?.id);
const present = material => material
  ? `${material.name || material.materialNumber || material.id}${thicknessOf(material) != null ? ` · ${material.thickness} mm` : ""} [${material.id}]`
  : null;

function partMaterials(ctx, part, object, slot, source) {
  const number = part.MID;
  const byNumber = ctx.catalog.find(number, "plate");
  if (part.materialId) {
    const byId = ctx.catalog.find(part.materialId, "id")[0];
    if (!byId || byId.kind === "edge" || key(number) && !byNumber.some(material => material.id === byId.id)) {
      ctx.add("Materialien", "MAT-08", "error", object, "Material-ID und Materialnummer der Partlist passen nicht zusammen",
        present(byId) ?? part.materialId, number, "Material in der Partlist erneut zuordnen.");
      return null;
    }
    return [byId];
  }
  if (byNumber.length <= 1) return byNumber;
  const thickness = asNumber(part.T);
  const matchingThickness = thickness === null ? [] : byNumber.filter(material =>
    thicknessOf(material) !== null && Math.abs(thicknessOf(material) - thickness) < 1e-8);
  if (matchingThickness.length) return matchingThickness;
  // Eine geerbte Rückwand übernimmt das Dekor des Korpus. Ihre Stärke stammt
  // aus der Rückwandkonstruktion, auch wenn es keinen gleich starken Lagerartikel gibt.
  if (slot?.inheritedBackMaterial && source && byNumber.some(material => material.id === source.id)) return [source];
  return byNumber;
}

function checkMaterial(ctx, object, value, matches, expected, title) {
  if (matches.length !== 1) {
    ctx.add("Materialien", "MAT-02", matches.length || !key(value) ? "notCheckable" : "error", object,
      `${title} fehlt, ist unbekannt oder nicht eindeutig`, present(expected), value,
      "Material-ID, Materialnummer und Stärke im Katalog und in der Partlist abgleichen.", { blocking: true });
    return;
  }
  if (expected && matches[0].id !== expected.id) {
    ctx.add("Materialien", "MAT-03", "error", object, `${title} weicht ab`, present(expected), present(matches[0]),
      "Materialzuordnung korrigieren oder eine begründete Ausnahme erfassen.");
  }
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
    const articles = new Set(matches.map(edgeCode));
    if (key(value) && articles.size !== 1) {
      ctx.add("Kanten", "EDGE-04", matches.length ? "notCheckable" : "error", ref,
        "Kantenmaterial unbekannt oder nicht eindeutig", edgeCode(target) || null, value, "Kantenartikel im Katalog und im Bauteil abgleichen.", { blocking: true });
    } else if (target && !articles.has(edgeCode(target)) || Object.hasOwn(expected, field) && expected[field] === null && key(value)) {
      ctx.add("Kanten", "EDGE-05", "error", ref, key(value) ? "Kantenmaterial weicht ab" : "Kante fehlt",
        edgeCode(target) || "Ohne Kante", value, "Kantenzuordnung korrigieren oder eine begründete Ausnahme erfassen.");
    }
  }
}

export function checkPartMaterial(ctx, part, object, slot) {
  const role = slot?.materialRole ?? "free";
  const settings = ctx.profile.materials[role] ?? {};
  const overrides = overridesFor(ctx.profile, object);
  const explicit = overrides.findLast(item => item.materialId)?.materialId ?? settings.materialId;
  const source = ctx.catalog.find(slot?.materialId, "id")[0];
  const targetId = explicit ?? slot?.materialId;
  const target = explicit ? ctx.catalog.find(explicit, "id")[0] : source;
  if (targetId && !target) {
    ctx.add("Materialien", "MAT-01", "notCheckable", object, "Sollmaterial nicht im Katalog", targetId, null,
      "Soll-Profil oder Materialkatalog aktualisieren.", { blocking: true });
  }
  const matches = partMaterials(ctx, part, object, slot, source);
  if (matches) checkMaterial(ctx, object, part.MID || part.materialId, matches, target, "Material der Partlist");
  if (slot?.materialId && explicit && !overrides.some(item => item.materialId)) {
    checkMaterial(ctx, object, slot.materialId, source ? [source] : [], target, "Material der Konstruktion");
  }

  const actualMaterial = matches?.length === 1 ? matches[0] : null;
  const exceptionThickness = overrides.findLast(item => item.thickness != null)?.thickness;
  const catalogThickness = explicit || !slot?.inheritedBackMaterial
    ? thicknessOf(target ?? actualMaterial)
    : null;
  const expectedThickness = exceptionThickness ?? catalogThickness ?? settings.thickness ?? (slot?.inheritedBackMaterial ? slot.T : null);
  if (expectedThickness != null) {
    const fromCatalog = exceptionThickness == null && catalogThickness != null;
    ctx.measure("Materialien", fromCatalog ? "MAT-06" : "MAT-04", object,
      fromCatalog ? "Stärke weicht vom Materialkatalog ab" : "Stärke weicht vom Sollwert ab",
      expectedThickness, part.T, "Stärke in Konstruktion, Partlist und Materialkatalog abgleichen.");
  } else if (actualMaterial && role === "free") {
    ctx.add("Materialien", "MAT-07", "notCheckable", object, "Materialstärke fehlt im Katalog",
      "Hinterlegte Materialstärke", null, "Materialstärke im Katalog oder im Soll-Profil hinterlegen.");
  }
  checkEdges(ctx, part, object, { ...slot?.edges, ...settings.edges }, overrides);
}
