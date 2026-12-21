import { getCncPrograms } from "./cncProgramSvgRenderer.js";
import { normalizeCabinetsPerPage, normalizeExpose } from "./exposeConfig.js";
import { isExposePageEnabled, normalizeExposeTemplateId } from "./exposeLayout.js";
import { createNestingPlateSvg, getNestingPlateEntries } from "./nestingSvgRenderer.js";
import { paginateNestingCuts } from "../../src/nesting/cutPlan.js";

export const DOCUMENT_CHAPTERS = {
  cover: "Titelblatt",
  contents: "Inhaltsverzeichnis",
  perspectives: "Perspektiven",
  measurement: "Aufmaßansichten",
  materials: "Materialübersicht",
  cabinets: "Korpusblätter",
  partsList: "Teileliste",
  cnc: "CNC",
  nesting: "Nesting",
  manual: "Eigene Seiten"
};

const landscape = { width: 297, height: 210 };
const portrait = { width: 210, height: 297 };
const pageMaps = ["pageLayouts", "pageTemplates", "customBlocks", "imageOverrides", "viewOverrides"];

export const isPerspectivePhoto = photo =>
  !["production-attachment", "measurement-image"].includes(photo.category);
export const isDocumentView = view => !["three", "images", "expose"].includes(view.type);

export const getDocumentVisualSourceKey = (pageId, blockId) =>
  blockId === "image2" ? `${pageId}:gallery` : pageId;

export function getDocumentVisualSource(expose, page, blockId) {
  const key = getDocumentVisualSourceKey(page.id, blockId);
  if (expose.viewOverrides?.[key] != null) return { kind: "view", id: String(expose.viewOverrides[key]), overridden: true };
  if (expose.imageOverrides?.[key] != null) return { kind: "image", id: String(expose.imageOverrides[key]), overridden: true };
  const id = blockId === "image2" ? page.galleryAssetId : page.assetId;
  return { kind: page.visualKind, id, overridden: false };
}

// Keep persisted page keys short even when a page contains dozens of rows or cuts.
export function documentContentKey(content) {
  let hash = 0xcbf29ce484222325n;
  for (const character of JSON.stringify(content)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(character.codePointAt(0))) * 0x100000001b3n);
  }
  return hash.toString(36);
}

const groupPageId = (kind, members) => `${kind}:items:${documentContentKey(members)}`;

function migratePageReferences(expose, pages) {
  const aliases = new Map(pages.filter(page => page.legacyId).map(page => [page.legacyId, page.id]));
  const resolve = id => aliases.get(id) ?? id;
  const hasLegacyReferences = [expose.activePageId, ...expose.disabledPageIds, ...expose.pageOrder,
    ...expose.manualPages.map(page => page.afterPageId),
    ...pageMaps.flatMap(key => Object.keys(expose[key]))].some(id => aliases.has(id));
  if (!hasLegacyReferences) return expose;

  const migrated = {
    ...expose,
    activePageId: resolve(expose.activePageId),
    disabledPageIds: [...new Set(expose.disabledPageIds.map(resolve))],
    pageOrder: [...new Set(expose.pageOrder.map(resolve))],
    manualPages: expose.manualPages.map(page => ({ ...page, afterPageId: resolve(page.afterPageId) }))
  };
  for (const key of pageMaps) {
    const source = expose[key];
    migrated[key] = Object.fromEntries(Object.entries(source)
      .filter(([id]) => !aliases.has(id) || !Object.hasOwn(source, resolve(id)))
      .map(([id, value]) => [resolve(id), value]));
  }
  return migrated;
}

export function buildDocumentPages({
  expose: value, images = [], viewAssets = [], cabinets = [], partsList = [],
  partsPages = [], nesting = [], materials = []
} = {}) {
  const config = normalizeExpose(value);
  const generated = [{ id: "cover", kind: "cover", chapter: "cover", label: "Titelseite" }];
  const addVisual = (assets, visualKind, chapter, selectedIds, section, heading, fallbackBody) => {
    const selection = new Set(selectedIds);
    assets.forEach((asset, index) => {
      const assetId = String(asset.id);
      const defaultTitle = asset.label || (visualKind === "image" ? `Perspektive ${index + 1}` : `Ansicht ${index + 1}`);
      generated.push({
        id: `${visualKind}:${assetId}`, kind: "visual", chapter, visualKind, assetId, asset,
        label: String(config.assetText[assetId]?.title ?? "").trim() || defaultTitle,
        defaultTitle, source: asset.dataUrl ?? asset.url,
        placeholderIcon: asset.placeholderIcon, defaultEnabled: !selection.size || selection.has(assetId),
        section, heading, fallbackBody, index, total: assets.length,
        galleryAssetId: assets.length > 1 ? String(assets[(index + 1) % assets.length].id) : null
      });
    });
  };
  addVisual(images, "image", "perspectives", config.selectedImageIds, "01 / PROJEKTEXPOSÉ",
    config.text.perspectivesHeading, config.text.perspectivesBody);
  addVisual(viewAssets, "view", "measurement", config.selectedViewIds, "02 / AUFMASS & PLANUNG",
    config.text.measurementHeading, config.text.measurementBody);

  if (config.materialSummary && cabinets.some(cabinet =>
    cabinet.materialId || cabinet.frontMaterialId || cabinet.worktopMaterialId || cabinet.countertopMaterialId
  )) {
    generated.push({
      id: "material-summary", kind: "data", chapter: "materials", label: "Materialübersicht",
      defaultBlocks: [{
        id: "materials:project", type: "materials", sourceRef: { kind: "project" },
        layout: { x: 16, y: 34, width: 265, height: 155, fontSize: 11 }
      }]
    });
  }

  const cabinetKey = cabinet => cabinet.id ?? cabinet._id ?? documentContentKey(cabinet);
  for (let index = 0, pageIndex = 0; index < cabinets.length; pageIndex += 1) {
    const anchor = groupPageId("cabinet-start", [cabinetKey(cabinets[index])]);
    const override = config.cabinetPageSizes[anchor];
    const count = override == null ? config.cabinetsPerPage : normalizeCabinetsPerPage(override);
    const group = cabinets.slice(index, index + count);
    generated.push({
      id: groupPageId("cabinet", group.map(cabinetKey)),
      legacyId: `cabinet:${pageIndex}`, kind: "cabinet", chapter: "cabinets", index, anchor,
      cabinetsPerPage: config.cabinetsPerPage, cabinetDetail: config.cabinetDetail,
      cabinetPageSize: override,
      label: `Korpusblätter ${index + 1}–${index + group.length}`,
      cabinets: group, section: "03 / EINZELBAUTEILE"
    });
    index += count;
  }
  partsPages.forEach((page, index) => generated.push({
    ...portrait,
    id: page.id ?? `parts:${index}`, legacyId: page.id ? `parts:${index}` : undefined,
    kind: "parts", chapter: "partsList", index, label: `Teileliste ${index + 1}`,
    source: page.dataUrl, previewFailed: page.previewFailed, section: "04 / FERTIGUNGSSTÜCKLISTE"
  }));
  const programs = getCncPrograms(partsList);
  const programsPerPage = config.cncProgramsPerPage;
  for (let index = 0; index < programs.length; index += programsPerPage) {
    const group = programs.slice(index, index + programsPerPage);
    generated.push({
      id: groupPageId("cnc", group.map(program => program.key)),
      legacyId: `cnc:${index / programsPerPage}`, kind: "cnc", chapter: "cnc",
      label: `CNC-Programme ${index + 1}–${index + group.length}`,
      programs: group, programsPerPage, section: "05 / CNC-PROGRAMME"
    });
  }
  getNestingPlateEntries(nesting).forEach(entry => {
    const workshop = config.nestingStyle === "workshop";
    const drawing = createNestingPlateSvg(entry, { print: true, monochrome: config.printColor === "mono" });
    if (!drawing) return;
    const { plan } = drawing;
    const strips = entry.plate.strips ?? (entry.group.strips ?? []).filter(strip => String(strip.sheet) === String(entry.plate.id));
    const nestedParts = strips.length ? strips.flatMap(strip => strip.plates ?? []) : entry.plate.plates ?? [];
    const members = nestedParts.map(part => part.original?._generatedId ?? part._generatedId ??
      [part.original?.PID ?? part.PID ?? part.id, part.original?.Objektname ?? part.Objektname]);
    const plateId = [entry.group.MID, plan.thickness, entry.plate.id ?? entry.plateIndex, members];
    const plateLabel = `${entry.group.storageMaterialName || plan.material} · Platte ${plan.plateNumber}`;
    const base = {
      kind: "nesting", chapter: "nesting", section: "06 / ZUSCHNITT & NESTING",
      nestingSvg: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawing.svg)}`, drawing, plan,
      nestingStyle: workshop ? "workshop" : "compact"
    };
    if (workshop) generated.push({
      ...base, id: groupPageId("nesting-plan", plateId), nestingSheet: "plan", label: `${plateLabel} · Werkstattplan`
    });
    if (!workshop || plan.cuts.length) paginateNestingCuts(plan.cuts, workshop ? {
      singleColumnCapacity: 18, doubleColumnCapacity: 36
    } : undefined).forEach(cutPage => {
      generated.push({
        ...base,
        id: groupPageId(workshop ? "nesting-cuts" : "nesting", [...plateId, cutPage.cuts.map(({ number, ...cut }) => cut)]),
        legacyId: workshop ? undefined : `nesting:${entry.groupIndex}:${entry.plateIndex}:${cutPage.pageIndex}`,
        label: `${plateLabel}${workshop ? " · Schnittfolge" : ""}${cutPage.pageCount > 1 ? ` · Folge ${cutPage.pageIndex + 1}/${cutPage.pageCount}` : ""}`,
        nestingSheet: workshop ? "cuts" : "compact", cutPage
      });
    });
  });

  // Preserve separate pages if a source contains repeated entries without unique IDs.
  const occurrences = new Map();
  for (const page of generated) {
    const count = (occurrences.get(page.id) ?? 0) + 1;
    occurrences.set(page.id, count);
    if (count > 1) page.id += `:${count}`;
  }
  const expose = migratePageReferences(config, generated);
  const manual = expose.manualPages.map((item, index) => ({
    ...(item.orientation === "portrait" ? portrait : landscape),
    id: String(item.id ?? `manual:${index}`), kind: "manual", chapter: "manual",
    label: item.label || `Eigene Seite ${index + 1}`, manual: item
  }));
  const ordered = new Map();
  const byAnchor = Map.groupBy(manual, page => page.manual.afterPageId);
  const append = page => {
    if (ordered.has(page.id)) return;
    ordered.set(page.id, page);
    (byAnchor.get(page.id) ?? []).forEach(append);
  };
  [...generated, ...manual].forEach(append);
  const pages = [...new Set([...expose.pageOrder, ...ordered.keys()])].flatMap(id => {
    const page = ordered.get(id);
    if (!page) return [];
    const fallback = { visual: page.visualKind === "image" ? expose.visualTemplate : null, cover: "title", cabinet: "cabinet-standard", manual: "title" }[page.kind] ?? "info";
    return [{
      ...landscape, ...page, optional: true,
      templateId: ["parts", "nesting", "data"].includes(page.kind) ? null
        : normalizeExposeTemplateId(expose.pageTemplates[id] ?? page.manual?.templateId, fallback),
      enabled: expose.sections[page.chapter] !== false &&
        isExposePageEnabled(expose, id, page.defaultEnabled !== false)
    }];
  });
  const selectedPages = pages.filter(page => page.enabled);
  const coverIndex = selectedPages.findIndex(page => page.id === "cover");
  if (expose.documentMetadata?.tableOfContents && selectedPages.some(page => page.chapter !== "cover")) {
    const entries = [];
    selectedPages.forEach((page, index) => {
      if (page.chapter === "cover" || (index > 0 && selectedPages[index - 1].chapter === page.chapter)) return;
      entries.push({ chapter: page.chapter, pageId: page.id, start: index + 1 });
    });
    const insertAfter = coverIndex >= 0 ? coverIndex + 1 : 0;
    const contents = [];
    for (let index = 0; index < entries.length; index += 18) {
      const group = entries.slice(index, index + 18);
      const id = groupPageId("contents", group.map(entry => entry.pageId));
      contents.push({
        ...landscape, id, kind: "contents", chapter: "contents", optional: true,
        label: index ? `Inhaltsverzeichnis · Folge ${index / 18 + 1}` : "Inhaltsverzeichnis",
        entries: group,
        enabled: expose.sections.contents !== false && isExposePageEnabled(expose, id)
      });
    }
    const selectedContents = contents.filter(page => page.enabled);
    for (const page of contents) {
      page.entries = page.entries.map(entry => ({
        ...entry,
        label: DOCUMENT_CHAPTERS[entry.chapter],
        pageNumber: entry.start + (entry.start > insertAfter ? selectedContents.length : 0)
      }));
    }
    selectedPages.splice(insertAfter, 0, ...selectedContents);
    const editorIndex = pages.findIndex(page => page.id === "cover") + 1;
    pages.splice(editorIndex, 0, ...contents);
  }
  const printPages = selectedPages.map((page, index) => ({ ...page, pageNumber: index + 1 }));
  return { expose, pages, printPages, sources: { cabinets, viewAssets, materials, profileId: expose.profileId }, migrated: expose !== config };
}
