import { getCabinetDocumentDetails, createCabinetFrontSvg } from "./cabinetSvgRenderer.js";

export const DATA_BLOCK_TYPES = {
  materials: "Materialübersicht",
  cabinetInfo: "Korpusinformation",
  front: "Front-/Ansichtszeichnung"
};
export const isDocumentDataBlock = block => Object.hasOwn(DATA_BLOCK_TYPES, block.type);
export const isDocumentTextBlock = block => ["text", "note"].includes(block.type);

const findMaterial = (materials, ref) => {
  const id = ref?.id ?? ref?.materialId ?? ref?.materialNumber ?? ref?.MID ?? ref;
  if (id == null || id === "") return null;
  const matches = candidate => candidate != null && String(candidate).toLowerCase() === String(id).toLowerCase();
  return materials.find(item => [item.id, item._id, item.materialId, item.materialNumber, item.MID].some(matches));
};

const MATERIAL_FIELDS = [
  ["Korpus", "materialId"], ["Front", "frontMaterialId"], ["Arbeitsplatte", "worktopMaterialId"]
];

export function resolveDocumentBlock(block, { cabinets = [], viewAssets = [], materials = [], profileId } = {}) {
  const ref = block.sourceRef;
  const customer = profileId === "customer";
  const label = DATA_BLOCK_TYPES[block.type];
  if (block.type === "materials") {
    const selected = ref?.id ? cabinets.filter(cabinet => String(cabinet.id) === String(ref.id)) : cabinets;
    const items = new Map();
    for (const cabinet of selected) {
      for (const [category, field] of MATERIAL_FIELDS) {
        const id = cabinet[field] ?? (field === "worktopMaterialId" ? cabinet.countertopMaterialId : null);
        const material = findMaterial(materials, id);
        const name = material?.name ?? material?.materialName ?? material?.description ?? material?.Bezeichnung;
        if (name) items.set(`${category}: ${name}`, true);
        else if (id) items.set(`${category}: Material nicht verfügbar`, false);
      }
    }
    const lines = [...items.keys()];
    if (!lines.length) return { label, warning: "Keine Materialangaben verfügbar." };
    return { label, lines, warning: [...items.values()].includes(false) ? "Mindestens eine Materialreferenz fehlt." : undefined };
  }
  if (block.type === "front" && ref?.kind === "view") {
    const view = viewAssets.find(item => String(item.id) === String(ref.id));
    if (view?.dataUrl && !view.missingSource) return { label: view.label, image: view };
    return { label, warning: "Die referenzierte Aufmaßansicht ist nicht verfügbar." };
  }
  const cabinet = cabinets.find(item => ref?.id != null && String(item.id) === String(ref.id));
  if (!cabinet) return { label, warning: "Der referenzierte Korpus ist nicht verfügbar." };
  if (block.type === "cabinetInfo") {
    const detail = customer ? "overview" : "detail";
    const { information, functions } = getCabinetDocumentDetails(cabinet, materials, detail);
    const lines = information
      .filter(([name]) => !customer || name === "Außenmaße")
      .map(([name, value]) => `${name}: ${value}`);
    if (functions.length) lines.push("Funktionen / Innenausbau", ...functions);
    return { label: cabinet.name || label, lines };
  }
  const graphic = createCabinetFrontSvg(cabinet);
  return graphic
    ? { label: cabinet.name || label, image: { ...graphic, format: "SVG", dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(graphic.svg)}` } }
    : { label, warning: "Für diesen Korpus ist keine Frontgeometrie vorhanden." };
}

export function getDocumentBlocks(expose, page) {
  const saved = Array.isArray(expose.customBlocks[page.id]) ? expose.customBlocks[page.id] : [];
  return [...(page.defaultBlocks ?? []), ...saved];
}
