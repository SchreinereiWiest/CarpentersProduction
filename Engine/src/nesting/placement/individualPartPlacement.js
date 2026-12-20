import { getStripLayout } from "./manualStripPlacement.js";

export function createIndividualPartPlacement(part, {
  id = part.id,
  rotation,
  width,
  height,
  cutOrientation,
  partGap,
  cutGap
}) {
  const originalWidth = Number(part.originalWidth ?? part.width) || 0;
  const originalHeight = Number(part.originalHeight ?? part.height) || 0;
  const partWidth = rotation === 90 ? originalHeight : originalWidth;
  const partHeight = rotation === 90 ? originalWidth : originalHeight;

  return {
    id,
    partId: part.id,
    type: "vertical",
    layoutType: "vertical",
    packingMode: "2d",
    individualPart: true,
    partGap,
    cutGap,
    cutOrientation,
    rotation: 0,
    width,
    height,
    placedWidth: width,
    placedHeight: height,
    remainingHeight: 0,
    plates: [{
      ...part,
      originalWidth,
      originalHeight,
      width: partWidth,
      height: partHeight,
      placedWidth: partWidth,
      placedHeight: partHeight,
      rotation,
      nestingRotation: rotation,
      nestingX: 0,
      nestingY: 0,
      nestingFootprintX: 0,
      nestingFootprintY: 0,
      nestingFootprintWidth: width,
      nestingFootprintHeight: height,
      x: (width - partWidth) / 2,
      y: (height - partHeight) / 2
    }],
    cuts: []
  };
}

export function canSplitPoolStrip(strip, settings) {
  return settings.nestingMode === "1d" && strip?.id != null && Array.isArray(strip.plates) && strip.plates.length > 1
    && (strip.packingMode !== "2d" || strip.mergedStrip === true) && !strip.individualPart;
}

export function splitPoolStripIntoIndividualParts(sheet, stripId, settings = sheet?.settings ?? {}) {
  if (!Array.isArray(sheet?.emptyStrips)) return sheet;
  const pool = sheet.emptyStrips;
  const matches = pool.filter(strip => String(strip.id) === String(stripId));
  const strip = matches[0];
  if (matches.length !== 1 || !canSplitPoolStrip(strip, settings) || strip.plates.some(part => part?.id == null)) return sheet;

  const boards = sheet.nestingPlates ?? [];
  const placed = [...(sheet.strips ?? []), ...boards.flatMap(board => board.strips ?? [])];
  if (placed.some(entry => String(entry.id) === String(strip.id))) return sheet;

  const otherStrips = [...placed, ...pool.filter(entry => entry !== strip)];
  const occupiedPartIds = new Set([
    ...otherStrips.flatMap(entry => entry.plates ?? []),
    ...boards.flatMap(board => board.plates ?? [])
  ].map(part => String(part.id)));
  const allocateId = createPlacementIdAllocator(sheet);
  const inventory = new Map((sheet.plates ?? []).map(part => [String(part.id), part]));
  const partGap = Number(strip.partGap ?? settings.gap ??
    Math.max(0, Number(strip.plates[0].width) - Number(strip.plates[0].originalWidth ?? strip.plates[0].width)));
  const cutGap = Number(strip.cutGap ?? settings.cutGap ?? 0);
  const cutOrientation = strip.cutOrientation ?? strip.type ?? "vertical";
  if (![partGap, cutGap].every(value => Number.isFinite(value) && value >= 0)
    || !["vertical", "horizontal"].includes(cutOrientation)) return sheet;

  const layout = getStripLayout(strip, { partGap, cutGap });
  const individuals = [];
  for (const { plate: part, width, height, rotation, footprint } of layout.items) {
    const physicalId = String(part.id);
    if (!physicalId || occupiedPartIds.has(physicalId)
      || ![width, height, footprint.width, footprint.height]
        .every(value => Number.isFinite(value) && value > 0)
      || footprint.width < width || footprint.height < height) return sheet;
    occupiedPartIds.add(physicalId);

    const finished = part.finished ?? inventory.get(physicalId)?.finished;
    individuals.push(createIndividualPartPlacement({
      ...part,
      ...(finished !== undefined && { finished })
    }, {
      id: allocateId(`individual:${physicalId}`),
      rotation,
      width: footprint.width,
      height: footprint.height,
      cutOrientation,
      partGap,
      cutGap
    }));
  }

  return { ...sheet, emptyStrips: pool.flatMap(entry => entry === strip ? individuals : [entry]) };
}


export function createPlacementIdAllocator(sheet) {
  const boards = sheet.nestingPlates ?? [];
  const strips = [...(sheet.emptyStrips ?? []), ...(sheet.strips ?? []), ...boards.flatMap(board => board.strips ?? [])];
  const cuts = [...boards.flatMap(board => board.cuts ?? []), ...strips.flatMap(entry => entry.cuts ?? [])];
  const used = new Set([
    ...strips.map(entry => entry.id),
    ...(sheet.plates ?? []).map(part => part.id),
    ...boards.flatMap(board => (board.plates ?? []).map(part => part.placementId)),
    ...cuts.flatMap(cut => [cut.id, cut.placementId, cut.stripId])
  ].filter(id => id != null).map(String));
  return stem => {
    let id = stem;
    for (let suffix = 2; used.has(id); suffix++) id = `${stem}:${suffix}`;
    used.add(id);
    return id;
  };
}
