import { isPartGroup, visiblePartList } from "../../../../../Engine/src/shared/part-list.js";
import { flattenTree } from "../../../../../Engine/src/shared/tree.js";
import { getLegraboxInsetFronts } from "../../../../../Engine/src/cabinet/sektions/front/frontAttachments.js";
import { getBackMaterialOverride, getFrontMaterialId } from "../../../../../Engine/src/cabinet/partList/materials.js";
import { asNumber } from "./profile.js";
import { checkPartMaterial } from "./material-rules.js";

const values = input => Array.isArray(input) ? input.filter(item => item && typeof item === "object") : [];
const number = (value, fallback = null) => value == null ? fallback : asNumber(value);
const typeOf = part => {
  const source = part.Source ?? {};
  if (source.type === "front") return "front";
  if (source.type === "legrabox") return `drawer-${source.role}`;
  if (source.role) return source.role;
  return { Seite: "side", Boden: "horizontalPanel", Back: "back", Rückwand: "back", Front: "front", Fächer: "shelf", Mittelwand: "middleWall" }[part.Plattentyp];
};
const partsWithParent = (parts, parent = null) =>
  visiblePartList(values(parts)).flatMap(part => [{ part, parent }, ...partsWithParent(part.Children, part)]);
const rootGroup = part => isPartGroup(part) || part._generatedId?.endsWith?.(":root");
const dimensionMatches = (part, slot, tolerance) => ["L", "B", "T"].every(axis =>
  slot[axis] == null || number(part[axis]) !== null && Math.abs(number(part[axis]) - slot[axis]) <= tolerance + 1e-8);

export function cabinetParts(cabinet, cncConfig, catalog) {
  const sections = flattenTree(cabinet.sections ?? []);
  const fronts = flattenTree(cabinet.fronts ?? []).filter(front => !front.children?.length);
  const inset = getLegraboxInsetFronts(cabinet, cncConfig);
  const quantity = Math.max(1, Math.floor(number(cabinet.quantity, 1) ?? 1));
  const aliases = [...new Set([cabinet.id, ...(cabinet.variantInstanceIds ?? [])])];
  const slots = [];
  const object = { cabinetId: cabinet.id, cabinetName: cabinet.name };
  const slot = (role, L, B, T, options = {}) => slots.push({
    role, L, B, T, materialRole: "corpus", materialId: cabinet.materialId,
    object: { ...object, ...options.object }, aliases,
    ...Object.fromEntries(Object.entries(options).filter(([field]) => field !== "object")),
    remaining: (options.count ?? 1) * quantity
  });
  const w = number(cabinet.width);
  const h = number(cabinet.height);
  const d = number(cabinet.depth);
  const t = number(cabinet.thickness);
  const top = cabinet.topExists ?? true;
  const bottom = cabinet.bottomExists ?? true;
  const continuous = String(cabinet.continuous ?? "side").toLowerCase();
  const knowsConstruction = ["side", "bottom"].includes(continuous);
  const horizontal = continuous === "bottom";
  const frontEdge = cabinet.frontEdgeMaterialId || undefined;
  const sideHeight = h !== null && t !== null && knowsConstruction
    ? h - (horizontal && top ? t + (number(cabinet.topOffset, 0) ?? 0) : 0) -
          (horizontal && bottom ? t + (number(cabinet.bottomOffset, 0) ?? 0) : 0)
    : null;
  slot("side", sideHeight, d, t, { count: 2, edges: {
    ERID: frontEdge, ETID: !horizontal && cabinet.edgeTopMaterialId || undefined, EBID: !horizontal && cabinet.edgeBottomMaterialId || undefined
  } });
  if (top || bottom) {
    slot("horizontalPanel", w !== null && t !== null && knowsConstruction ? (horizontal ? w : w - 2 * t) : null, d, t,
      { count: Number(top) + Number(bottom), edges: { ERID: frontEdge, ETID: horizontal && cabinet.edgeTopMaterialId || undefined, EBID: horizontal && cabinet.edgeBottomMaterialId || undefined } });
  }
  const cuts = { butt: [0, 0], rabbet: [12, 12], groove: [21, 21], grooveOpen: [10, 21] };
  const cut = cuts[cabinet.backPanel?.construction ?? "butt"];
  const backMaterialId = getBackMaterialOverride(cabinet);
  slot("back", cut && h !== null ? h - cut[0] : null, cut && w !== null ? w - cut[1] : null,
    number(cabinet.backPanel?.thickness, 8), {
      materialRole: "back", materialId: backMaterialId ?? cabinet.materialId, inheritedBackMaterial: !backMaterialId
    });
  const frontMaterialId = getFrontMaterialId(cabinet);
  const frontMaterial = catalog?.find(frontMaterialId, "id")[0];
  const frontThickness = asNumber(frontMaterial?.thickness);
  const expectedFrontThickness = number(cabinet.frontThickness ?? (frontThickness > 0 ? frontThickness : cabinet.thickness));
  for (const front of [...fronts, ...inset].filter(item => !item.isRemoved)) {
    const vertical = front.attachment?.type === "door" || cabinet.frontGrainDirection !== "horizontal";
    slot("front", number(vertical ? front.height : front.width), number(vertical ? front.width : front.height),
      expectedFrontThickness, {
        materialRole: "front", materialId: frontMaterialId,
        edges: Object.fromEntries(["ELID", "ERID", "ETID", "EBID"].map(side => [side, cabinet.frontMaterialId || undefined])),
        object: { frontId: front.id, frontName: front.name }
      });
  }
  for (const section of sections) {
    for (const func of values(section.functionConfig)) {
      const options = { object: { sectionId: section.id, functionId: func.id } };
      if (func.type === "shelf") {
        const count = Math.max(0, Math.ceil(number(func.compartmentCount, 1) ?? 1) - 1);
        const offset = Math.max(0, number(func.shelfFrontOffset, 0) ?? 0);
        if (count) slot("shelf", number(section.width), d === null ? null : d - offset, t,
          { ...options, materialRole: "shelf", count, edges: { ERID: cabinet.materialId || undefined } });
      }
      if (func.type === "middleWall" && ["horizontal", "vertical"].includes(func.orientation ?? "horizontal")) {
        slot("middleWall", number(func.orientation === "vertical" ? section.height : section.width), d, t,
          { ...options, edges: { ERID: frontEdge } });
      }
      if (func.type === "legrabox") {
        const width = number(section.width);
        const depth = number(func.drawerDepth);
        const type = func.materialColor === "gray" ? "grayMaterialId" : "whiteMaterialId";
        const materialId = cncConfig?.legrabox?.materials?.[type] || cabinet.materialId;
        if (width > 35 && (depth ?? d) > 10) {
          slot("drawer-bottom", width - 35, depth === null ? null : depth - 10, null, { ...options, materialRole: "drawer", materialId });
        }
        if (width > 38) slot("drawer-rear", width - 38, null, null, { ...options, materialRole: "drawer", materialId });
      }
    }
  }
  return { cabinet, aliases, slots, fronts, quantity, knowsConstruction };
}

function slotMatchesSource(slot, source) {
  return ["frontId", "sectionId", "functionId"].every(field => slot.object[field] == null || slot.object[field] === (source?.[field] ?? (field === "functionId" ? source?.wallId : undefined)));
}

function compareRow(ctx, part, slot, object) {
  for (const [axis, label] of [["L", "Länge"], ["B", "Breite"], ["T", "Stärke"]]) {
    if (slot[axis] == null) continue;
    ctx.measure("Partlist", `PART-08-${axis}`, object, `${label} gemäß Konstruktion (${part.Objektname ?? part.Plattentyp})`,
      slot[axis], part[axis], "Konstruktionsmaße und gespeicherte Partlist abgleichen.");
  }
  if (part.Source?.type === "front" && part.Source.frontId === slot.object.frontId) {
    const front = ctx.fronts.get(slot.object.cabinetId)?.find(item => item.id === slot.object.frontId);
    if (front) for (const axis of ["x", "y"]) {
      ctx.measure("Partlist", `PART-11-${axis}`, object, `Frontposition ${axis.toUpperCase()}`,
        front[axis], part.Position?.[axis], "Partlist aus dem aktuellen Frontstand erzeugen.");
    }
  }
  checkPartMaterial(ctx, part, object, slot);
}

export function checkPartList(ctx, partList, models) {
  const modelsById = new Map(models.flatMap(model => model.aliases.map(alias => [alias, model])));
  const slots = models.flatMap(model => model.slots);
  const ids = new Set();
  const generatedIds = new Set();
  const roots = new Map();
  const inferredGroups = new Set();
  const entries = partsWithParent(partList);
  for (const { part, parent } of entries) {
    const pid = part.PID == null ? null : String(part.PID);
    const cabinetId = part._cabinetId ?? part._manualOrigin?._cabinetId ?? parent?._cabinetId;
    const model = modelsById.get(cabinetId);
    const object = { pid, cabinetId, cabinetName: model?.cabinet.name, partName: part.Objektname };
    if (!pid || ids.has(pid) || part._generatedId && generatedIds.has(part._generatedId)) {
      ctx.add("Partlist", pid ? "PART-02" : "PART-01", "error", object,
        pid ? "Doppelte Partlist-Position" : "Bauteil hat keine PID", "Eindeutige Referenz", pid,
        "PID und erzeugte Referenz der Position korrigieren.");
    }
    if (pid) ids.add(pid);
    if (part._generatedId) generatedIds.add(part._generatedId);
    if (rootGroup(part)) {
      const linked = [...new Set(part._cabinetIds ?? [cabinetId])].filter(Boolean);
      for (const id of linked) {
        const owner = modelsById.get(id);
        if (!owner || roots.has(id)) ctx.add("Partlist", "PART-12", "error", { ...object, cabinetId: id },
          "Korpusgruppe ist doppelt oder verwaist", "Ein vorhandener Korpus pro Referenz", id, "Korpusgruppen in der Partlist korrigieren.");
        roots.set(id, part);
      }
      if (linked.length) {
        const expected = [...new Set(linked.map(id => modelsById.get(id)).filter(Boolean))].reduce((sum, item) => sum + item.quantity, 0);
        if (expected > 0 && expected !== number(part.Anzahl)) ctx.add("Partlist", "PART-13", "error", object,
          "Korpusstückzahl weicht ab", expected, part.Anzahl, "Mengen der Korpusgruppe abgleichen.");
      }
      continue;
    }

    const count = number(part.Anzahl);
    if (!Number.isSafeInteger(count) || count <= 0) ctx.add("Partlist", "PART-04", "error", object,
      "Ungültige Bauteilmenge", "Positive Stückzahl", part.Anzahl, "Stückzahl in der Partlist korrigieren.");
    const size = Object.fromEntries(["L", "B", "T"].map(axis => [axis, number(part[axis])]));
    if (Object.values(size).some(value => value === null || value <= 0)) ctx.add("Partlist", "PART-03", "error", object,
      "Ungültige Bauteilmaße", "Positive L/B/T in mm", size, "Abmessungen in der Partlist korrigieren.");

    const role = typeOf(part);
    if (cabinetId && !model) {
      ctx.add("Partlist", "PART-05", "error", object, "Bauteil verweist auf einen fehlenden Korpus",
        "Vorhandene Korpus-ID", cabinetId, "Verknüpfung in der Konstruktion und der Partlist korrigieren.");
    }
    if (!cabinetId) {
      const isFree = !part.Source && (!part._generatedId || part.manual);
      ctx.add("Partlist", isFree ? "PART-06" : "PART-05", isFree ? "information" : "error", object,
        isFree ? "Freies Projektbauteil" : "Erzeugtes Bauteil hat keine Korpusreferenz",
        isFree ? null : "Korpus-ID", null, isFree ? "Projektbezogene Position." : "Verknüpfung zur Konstruktion wiederherstellen.");
    }
    if (!model || !role || count <= 0 || !Number.isSafeInteger(count)) {
      checkPartMaterial(ctx, part, object);
      continue;
    }

    const lineage = values(part._partInstances);
    const rows = lineage.length ? lineage : [{ cabinetId, source: part.Source, quantity: count }];
    if (lineage.length && rows.reduce((sum, entry) => sum + (number(entry.quantity) ?? 0), 0) !== count) {
      ctx.add("Partlist", "PART-09", "error", object, "Menge stimmt nicht mit den Bauteilinstanzen überein",
        rows.reduce((sum, entry) => sum + (number(entry.quantity) ?? 0), 0), count, "Menge oder Zuordnung der Instanzen korrigieren.");
    }
    let compared = false;
    for (const row of rows) {
      const owner = modelsById.get(row.cabinetId);
      const ref = { ...object, cabinetId: owner?.cabinet.id ?? row.cabinetId,
        cabinetName: owner?.cabinet.name ?? object.cabinetName, frontId: row.source?.frontId, sectionId: row.source?.sectionId, functionId: row.source?.functionId ?? row.source?.wallId };
      let remaining = number(row.quantity) ?? 0;
      const candidates = owner?.slots.filter(slot => slot.role === role) ?? [];
      const precise = candidates.filter(slot => slotMatchesSource(slot, row.source));
      const compactAlias = owner && owner.cabinet.id !== row.cabinetId;
      if (!precise.length && !compactAlias && (row.source || lineage.length)) {
        ctx.add("Partlist", "PART-07", "error", ref, "Front-, Section- oder Funktionsreferenz stimmt nicht",
          "Gültige Referenz für diese Bauteilrolle", row.source ?? row.cabinetId, "Betroffene Verknüpfung im Editor wiederherstellen.");
        continue;
      }
      const ownerGroup = model.cabinet.linkedCabinetGroupId;
      const separateGroup = parent?._generatedId?.startsWith?.("group:") && !parent._cabinetId;
      const allowed = lineage.length ? candidates : slots.filter(slot => slot.role === role && (
        candidates.includes(slot) || (separateGroup || ownerGroup && modelsById.get(slot.object.cabinetId)?.cabinet.linkedCabinetGroupId === ownerGroup)
      ));
      const eligible = [...new Set([
        ...precise.filter(slot => dimensionMatches(part, slot, ctx.profile.tolerance)),
        ...(!lineage.length || compactAlias ? allowed.filter(slot => dimensionMatches(part, slot, ctx.profile.tolerance)) : []),
        ...precise
      ])];
      if (!eligible.length && candidates.length && !row.source) {
        ctx.add("Partlist", "PART-14", "notCheckable", ref, "Ältere Partlist-Position ohne eindeutige Referenz",
          "Bauteilreferenz", null, "Partlist im Korpus-Editor neu erzeugen.");
      }
      for (const slot of eligible) {
        if (remaining <= 0 || slot.remaining <= 0) continue;
        const assigned = Math.min(remaining, slot.remaining);
        remaining -= assigned;
        slot.remaining -= assigned;
        compared = true;
        if (!lineage.length && slot !== precise[0] && (allowed.length > precise.length)) inferredGroups.add(pid);
        compareRow(ctx, part, slot, { ...ref, ...slot.object });
      }
      if (remaining > 0 && eligible.length) ctx.add("Partlist", "PART-09", "error", ref,
        "Nicht zuordenbare zusätzliche Bauteile", count - remaining, count, "Stückzahl oder doppelte Zeilen in der Partlist korrigieren.");
    }
    if (!compared) checkPartMaterial(ctx, part, object);
  }

  for (const { cabinet, aliases, knowsConstruction } of models) {
    if (!aliases.some(id => roots.has(id))) ctx.add("Partlist", "PART-15", "error", { cabinetId: cabinet.id, cabinetName: cabinet.name },
      "Korpus fehlt in der Partlist", cabinet.id, null, "Partlist aus allen Korpussen erzeugen.");
    if (!knowsConstruction) ctx.add("Partlist", "PART-16", "notCheckable", { cabinetId: cabinet.id, cabinetName: cabinet.name },
      "Bauart der horizontalen Verbindung unbekannt", "Bekannte Seiten- oder Bodenkonstruktion", cabinet.continuous,
      "Bauart prüfen und Geometrie bei Bedarf manuell abgleichen.");
  }
  for (const slot of slots) {
    if (slot.remaining <= 0) continue;
    ctx.add("Partlist", "PART-10", "error", slot.object,
      `Erwartete Bauteile fehlen (${{ side: "Seite", horizontalPanel: "Boden/Deckel", front: "Front", back: "Rückwand",
        middleWall: "Mittelwand", shelf: "Fachboden", "drawer-bottom": "Schubkastenboden", "drawer-rear": "Schubkastenrückwand" }[slot.role]})`,
      slot.remaining, 0, "Fehlende Instanzen in der Partlist ergänzen oder die Partlist neu erzeugen.");
  }
  for (const pid of inferredGroups) ctx.add("Partlist", "PART-17", "information", { pid },
    "Sammelposition über Maße und Stückzahl zugeordnet", null, null,
    "Bei Bedarf die Partlist neu erzeugen, um die Einzelreferenzen mitzuspeichern.");
}
