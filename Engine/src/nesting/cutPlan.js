import { getStripLayout, PLACEMENT_EPSILON as EPSILON } from "./placement/manualStripPlacement.js";

const finite = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const rounded = (value) => Math.round(finite(value) * 10) / 10;

const cutKey = (cut) => [
  cut.direction,
  rounded(cut.position),
  rounded(cut.start),
  rounded(cut.length)
].join(":");

const normalizeCut = (cut, sourceIndex) => {
  const width = Math.max(0, finite(cut?.width));
  const height = Math.max(0, finite(cut?.height));
  if (width <= 0 || height <= 0) return null;

  const direction = cut.direction === "vertical" || cut.direction === "horizontal"
    ? cut.direction : height >= width ? "vertical" : "horizontal";
  const position = direction === "vertical"
    ? finite(cut.x) + width / 2
    : finite(cut.y) + height / 2;
  const start = direction === "vertical" ? finite(cut.y) : finite(cut.x);
  const length = direction === "vertical" ? height : width;

  return {
    direction,
    position: rounded(position),
    start: rounded(start),
    length: rounded(length),
    kerf: rounded(direction === "vertical" ? width : height),
    stripId: cut.stripId ?? cut.placementId ?? null,
    sourceIndex
  };
};

const placedStrips = (group, plate) => plate?.strips ?? (group?.strips ?? []).filter(strip =>
  plate?.id != null && strip.sheet != null && String(strip.sheet) === String(plate.id)
);

function stripBounds(strip, settings) {
  const layout = strip.placedWidth != null && strip.placedHeight != null ? strip : getStripLayout(strip, settings);
  const x = finite(strip.x);
  const y = finite(strip.y);
  return { x, y, right: x + finite(layout.placedWidth), bottom: y + finite(layout.placedHeight) };
}

export function getPlateSeparationCuts(group, plate) {
  if (!Array.isArray(plate?.cuts)) return inferredCuts(group, plate, group?.settings ?? {});
  const { cuts } = plate;
  if (!cuts.length) return [];
  const groupedBounds = placedStrips(group, plate).filter(strip => strip.plates?.length > 1)
    .map(strip => stripBounds(strip, group?.settings));
  if (!groupedBounds.length) return cuts.slice();

  // Older mixed layouts also stored the kerfs between parts on the master board.
  return cuts.filter(cut => {
    const x = finite(cut?.x);
    const y = finite(cut?.y);
    const right = x + finite(cut?.width);
    const bottom = y + finite(cut?.height);
    return !groupedBounds.some(strip =>
      x >= strip.x - EPSILON && y >= strip.y - EPSILON && right <= strip.right + EPSILON && bottom <= strip.bottom + EPSILON &&
      ((x > strip.x + EPSILON && right < strip.right - EPSILON) || (y > strip.y + EPSILON && bottom < strip.bottom - EPSILON))
    );
  });
}

function inferredCuts(group, plate, settings) {
  const plateWidth = Math.max(1, finite(
    plate?.width ?? plate?.placedWidth ?? settings.defaultSheet?.width,
    1
  ));
  const plateHeight = Math.max(1, finite(
    plate?.height ?? plate?.placedHeight ?? settings.defaultSheet?.height,
    1
  ));
  const kerf = finite(settings.cutGap ?? 4);
  if (kerf <= 0) return [];
  const strips = placedStrips(group, plate).map(strip => ({ strip, ...stripBounds(strip, settings) }));
  const result = [];

  for (const { strip, right, bottom } of strips) {
    const primary = String(
      strip.cutOrientation ?? strip.layoutType ?? strip.type ?? "vertical"
    ).toLowerCase();

    if (primary === "horizontal") {
      if (bottom + kerf <= plateHeight + EPSILON) {
        result.push({
          x: 0,
          y: bottom,
          width: plateWidth,
          height: kerf,
          direction: "horizontal",
          stripId: strip.id
        });
      }
    } else if (right + kerf <= plateWidth + EPSILON) {
      result.push({
        x: right,
        y: 0,
        width: kerf,
        height: plateHeight,
        direction: "vertical",
        stripId: strip.id
      });
    }
  }

  return result.filter(cut => !strips.some(strip =>
    cut.x < strip.right - EPSILON && cut.x + cut.width > strip.x + EPSILON &&
    cut.y < strip.bottom - EPSILON && cut.y + cut.height > strip.y + EPSILON
  ));
}

export function createPlateCutPlan(group, plate, plateIndex = 0) {
  const settings = group?.settings ?? {};
  const rawCuts = getPlateSeparationCuts(group, plate);
  const unique = new Map();

  rawCuts.forEach((cut, sourceIndex) => {
    const normalized = normalizeCut(cut, sourceIndex);
    if (!normalized) return;
    const key = cutKey(normalized);
    if (!unique.has(key)) unique.set(key, normalized);
  });

  const cuts = [...unique.values()].map((cut, index) => ({
    ...cut,
    number: index + 1,
    directionLabel: cut.direction === "vertical" ? "Vertikal" : "Horizontal",
    measureLabel: cut.direction === "vertical"
      ? `X ${cut.position} mm · Länge ${cut.length} mm`
      : `Y ${cut.position} mm · Länge ${cut.length} mm`
  }));
  const material = String(
    group?.MID || group?.storageMaterialName || settings.defaultSheet?.material || "Material"
  );
  const thickness = group?.T == null ? null : finite(group.T);
  const width = Math.max(1, finite(
    plate?.placedWidth ?? plate?.width ?? settings.defaultSheet?.width,
    1
  ));
  const height = Math.max(1, finite(
    plate?.placedHeight ?? plate?.height ?? settings.defaultSheet?.height,
    1
  ));

  return {
    material,
    thickness,
    plateIndex,
    plateNumber: plateIndex + 1,
    width,
    height,
    cuts
  };
}

export function getNestingCutPlans(nesting) {
  return (nesting ?? []).flatMap((group, groupIndex) =>
    (group.nestingPlates ?? []).map((plate, plateIndex) => ({
      group,
      groupIndex,
      plate,
      plateIndex,
      plan: createPlateCutPlan(group, plate, plateIndex)
    }))
  );
}

export function paginateNestingCuts(
  cuts,
  { singleColumnCapacity = 15, doubleColumnCapacity = 30 } = {}
) {
  const source = Array.isArray(cuts) ? cuts : [];
  const pageCount = Math.max(1, Math.ceil(source.length / doubleColumnCapacity));
  const basePageSize = Math.floor(source.length / pageCount);
  const remainder = source.length % pageCount;
  let offset = 0;

  return Array.from({ length: pageCount }, (_, pageIndex) => {
    const pageSize = basePageSize + (pageIndex < remainder ? 1 : 0);
    const pageCuts = source.slice(offset, offset + pageSize);
    offset += pageSize;
    const columnCount = pageCuts.length > singleColumnCapacity ? 2 : 1;
    const firstColumnSize = Math.ceil(pageCuts.length / columnCount);
    const columns = columnCount === 1
      ? [pageCuts]
      : [pageCuts.slice(0, firstColumnSize), pageCuts.slice(firstColumnSize)];

    return {
      cuts: pageCuts,
      columns,
      columnCount,
      pageIndex,
      pageCount,
      totalCuts: source.length,
      startNumber: pageCuts[0]?.number ?? 0,
      endNumber: pageCuts.at(-1)?.number ?? 0
    };
  });
}
