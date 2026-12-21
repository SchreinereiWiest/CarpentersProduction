import { isDocumentView } from "../project-pdf/documentPages.js";
import {
  EXPOSE_LANDSCAPE_HEIGHT,
  EXPOSE_LANDSCAPE_WIDTH,
  getDocumentImagePlacement,
  getDocumentImageTransform
} from "../project-pdf/exposeLayout.js";
import { createMeasurementViewSvg, MEASUREMENT_VIEW_SIZE } from "../project-pdf/measurementViewSvgRenderer.js";

export const MEASUREMENT_PRINT_PAGE = Object.freeze({
  widthMm: EXPOSE_LANDSCAPE_WIDTH,
  heightMm: EXPOSE_LANDSCAPE_HEIGHT
});
export const MEASUREMENT_PRINT_FRAME = Object.freeze({ x: 14, y: 29, width: 269, height: 168 });
export const MEASUREMENT_PRINT_QR = Object.freeze({ x: 260, y: 3.5, size: 25 });
export const MEASUREMENT_PRINT_LAYOUTS = { direct: "Direkt an der Maßlinie", legend: "Nummerierte Legende" };
export const MEASUREMENT_PRINT_OUTPUTS = { field: "Ausdruck zum Eintragen", documented: "Vorausgefüllter Ausdruck", both: "Beide Ausgaben" };

const GAP = 7;
const LEGEND_HEADER = 9;
const AREA = MEASUREMENT_PRINT_FRAME;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const numberOr = (value, fallback) => value != null && Number.isFinite(Number(value)) ? Number(value) : fallback;

export const isMeasurementPrintView = view => Boolean(view) && isDocumentView(view);

export function getMeasurementPrintMetrics(options = {}) {
  const fieldWidth = clamp(numberOr(options.measurementFormFieldWidthMm, 32), 20, 80);
  const fieldHeight = clamp(numberOr(options.measurementFormFieldHeightMm, 10), 8, 30);
  const rowHeight = fieldHeight + 3;
  const legendWidth = Math.max(80, fieldWidth + 27);
  return {
    fieldWidth,
    fieldHeight,
    rowHeight,
    legendWidth,
    maxRows: Math.floor((AREA.height - LEGEND_HEADER) / rowHeight),
    labelOffset: numberOr(options.measurementLabelOffsetY, -30),
    labelFontSize: 10 * clamp(numberOr(options.measurementLabelSizePercent, 100) / 100, 0.5, 2)
  };
}

export function getMeasurementViewPrintSettings(view, mode, metrics) {
  const saved = view?.measurementPrintLayouts?.[mode];
  return {
    front: saved?.front,
    legends: saved?.legends ?? {},
    rowsPerLegend: clamp(Math.round(numberOr(saved?.rowsPerLegend, metrics.maxRows)), 1, metrics.maxRows),
    firstPageLegends: clamp(Math.round(numberOr(saved?.firstPageLegends, 1)), 1, 2)
  };
}

function boundedBox(value, fallback, minWidth, minHeight, fixedHeight) {
  const width = clamp(numberOr(value?.width, fallback.width), minWidth, AREA.width);
  const height = fixedHeight ?? clamp(numberOr(value?.height, fallback.height), minHeight, AREA.height);
  return {
    x: clamp(numberOr(value?.x, fallback.x), AREA.x, AREA.x + AREA.width - width),
    y: clamp(numberOr(value?.y, fallback.y), AREA.y, AREA.y + AREA.height - height),
    width,
    height
  };
}

export function constrainMeasurementPrintBlock(block, layout, metrics) {
  if (block.rows) return boundedBox(layout, block.layout, metrics.fieldWidth + 26, 0, block.layout.height);
  return {
    ...boundedBox(layout, block.layout, 25, 20),
    ...getDocumentImageTransform({ ...block.layout, ...layout })
  };
}

function drawingPlacement(box) {
  const placement = getDocumentImagePlacement({
    sourceWidth: MEASUREMENT_VIEW_SIZE.width,
    sourceHeight: MEASUREMENT_VIEW_SIZE.height,
    targetWidth: box.width,
    targetHeight: box.height,
    ...getDocumentImageTransform(box)
  });
  const scale = placement.width / MEASUREMENT_VIEW_SIZE.width;
  return { ...placement, x: box.x + placement.x, y: box.y + placement.y, scale };
}

function visibleLineMiddle(start, end, frame) {
  let first = 0;
  let last = 1;
  for (const [axis, size] of [["x", "width"], ["y", "height"]]) {
    const delta = end[axis] - start[axis];
    const min = frame[axis];
    const max = min + frame[size];
    if (delta === 0) {
      if (start[axis] < min || start[axis] > max) return null;
      continue;
    }
    const a = (min - start[axis]) / delta;
    const b = (max - start[axis]) / delta;
    first = Math.max(first, Math.min(a, b));
    last = Math.min(last, Math.max(a, b));
    if (first > last) return null;
  }
  const t = (first + last) / 2;
  return { x: start.x + t * (end.x - start.x), y: start.y + t * (end.y - start.y) };
}

function sheetEntryPositions(entries, drawing, frame, labelOffset) {
  const isCropped = drawing.width > frame.width + 0.001 || drawing.height > frame.height + 0.001;
  const toSheet = point => ({ x: drawing.x + Number(point.x) * drawing.scale, y: drawing.y + Number(point.y) * drawing.scale });
  return entries.flatMap(entry => {
    const center = toSheet(entry.anchor);
    if (!isCropped) return [{ entry, center }];

    const [start, end, third] = entry.object.points;
    const a = toSheet(start);
    const b = toSheet(end);
    const angle = entry.object.kind === "angle";
    const inside = point => point.x >= frame.x && point.x <= frame.x + frame.width
      && point.y >= frame.y && point.y <= frame.y + frame.height;
    const middle = angle && inside(a) ? a : visibleLineMiddle(a, b, frame)
      ?? (angle && third ? visibleLineMiddle(a, toSheet(third), frame) : null);
    if (!middle) return [];
    return [{
      entry,
      center: {
        x: middle.x,
        y: clamp(middle.y + (angle ? -28 : labelOffset) * drawing.scale, frame.y, frame.y + frame.height)
      }
    }];
  });
}

function measurementEntries(objects, labelOffset) {
  return objects.filter(object => {
    const [start, end] = object.points ?? [];
    return ["measurement", "angle"].includes(object.kind)
      && start && end
      && [start.x, start.y, end.x, end.y].every(value => value != null && Number.isFinite(Number(value)));
  }).map((object, index) => {
    const [start, end] = object.points;
    const angle = object.kind === "angle";
    const unit = object.unit || (angle ? "°" : "mm");
    const value = String(object.value ?? "").trim();
    return {
      object,
      code: String(index + 1),
      label: object.label || object.type || "Maß",
      unit,
      value: value ? (unit === "°" ? value + unit : `${value} ${unit}`) : "",
      color: object.status === "measured" ? "#227a5b" : "#af6a19",
      open: object.status !== "measured",
      anchor: {
        x: angle ? Number(start.x) : (Number(start.x) + Number(end.x)) / 2,
        y: (angle ? Number(start.y) : (Number(start.y) + Number(end.y)) / 2) + (angle ? -28 : labelOffset)
      }
    };
  });
}

function centeredBox(center, width, height) {
  return boundedBox({
    x: center.x - width / 2,
    y: center.y - height / 2,
    width,
    height
  }, AREA, 0, 0);
}

function makeLegend(entries, index, right, metrics, settings) {
  const id = `legend-${index + 1}`;
  const layout = boundedBox(settings.legends[id], {
    x: right - metrics.legendWidth,
    y: AREA.y,
    width: metrics.legendWidth,
    height: LEGEND_HEADER + entries.length * metrics.rowHeight
  }, metrics.fieldWidth + 26, 0, LEGEND_HEADER + entries.length * metrics.rowHeight);
  return {
    id,
    label: `Legende ${index + 1}`,
    heading: entries.length === 1
      ? `Maß ${entries[0].code}`
      : `Maße ${entries[0].code}–${entries.at(-1).code}`,
    layout,
    rows: entries.map((entry, rowIndex) => ({
      entry,
      field: {
        x: layout.x + layout.width - metrics.fieldWidth - 2,
        y: layout.y + LEGEND_HEADER + rowIndex * metrics.rowHeight,
        width: metrics.fieldWidth,
        height: metrics.fieldHeight
      }
    }))
  };
}

export function buildMeasurementSheetPages({
  views = [],
  objects = [],
  layoutMode = "direct",
  ...options
} = {}) {
  const metrics = getMeasurementPrintMetrics(options);
  const pages = [];
  const byView = new Map();
  for (const object of objects) {
    if (!object) continue;
    const id = String(object.viewId);
    if (!byView.has(id)) byView.set(id, []);
    byView.get(id).push(object);
  }
  views.filter(isMeasurementPrintView).forEach((view, index) => {
    const viewId = String(view.id);
    const viewObjects = byView.get(viewId) ?? [];
    const legendMode = layoutMode === "legend";
    const settings = getMeasurementViewPrintSettings(view, layoutMode, metrics);
    const entries = measurementEntries(viewObjects, metrics.labelOffset);
    const right = AREA.x + AREA.width;
    const slotsOnFirstPage = legendMode
      ? Math.min(settings.firstPageLegends, Math.ceil(entries.length / settings.rowsPerLegend))
      : 0;
    const front = {
      id: "front",
      label: "Zeichnung",
      layout: {
        ...boundedBox(settings.front, {
          ...AREA,
          width: AREA.width - slotsOnFirstPage * (metrics.legendWidth + GAP)
        }, 25, 20),
        ...getDocumentImageTransform(settings.front)
      }
    };
    const drawing = drawingPlacement(front.layout);
    const positions = sheetEntryPositions(entries, drawing, front.layout, metrics.labelOffset);
    const visibleEntries = positions.map(({ entry }) => entry);
    const label = String(view.label || `Ansicht ${index + 1}`);
    const sheets = [{
      viewId, label, front, drawing,
      legends: [],
      croppedMeasurements: entries.length - positions.length,
      labels: positions.map(({ entry, center }) => ({
        entry,
        box: legendMode
          ? centeredBox(center, Math.max(7, entry.code.length * 2.2 + 3), 6)
          : null,
        center,
        field: legendMode || !entry.open ? null
          : centeredBox(center, metrics.fieldWidth, metrics.fieldHeight)
      }))
    }];

    if (legendMode) {
      const activeFirstPageSlots = Math.min(slotsOnFirstPage, Math.ceil(visibleEntries.length / settings.rowsPerLegend));
      const slotsPerContinuation = Math.floor((AREA.width + GAP) / (metrics.legendWidth + GAP));
      for (let offset = 0, group = 0; offset < visibleEntries.length; offset += settings.rowsPerLegend, group++) {
        const continuationIndex = group - activeFirstPageSlots;
        const sheetIndex = continuationIndex < 0 ? 0 : 1 + Math.floor(continuationIndex / slotsPerContinuation);
        const slot = continuationIndex < 0 ? activeFirstPageSlots - group - 1
          : slotsPerContinuation - continuationIndex % slotsPerContinuation - 1;
        sheets[sheetIndex] ??= {
          viewId,
          label: `${label} · Legende ${sheetIndex + 1}`,
          front: null,
          drawing: null,
          labels: [],
          legends: []
        };
        sheets[sheetIndex].legends.push(makeLegend(
          visibleEntries.slice(offset, offset + settings.rowsPerLegend),
          group,
          right - slot * (metrics.legendWidth + GAP),
          metrics,
          settings
        ));
      }
    }
    sheets.forEach((sheet, sheetIndex) => pages.push({
      ...sheet,
      key: `${viewId}:${sheetIndex}`,
      pageNumber: pages.length + 1,
      width: MEASUREMENT_PRINT_PAGE.widthMm,
      height: MEASUREMENT_PRINT_PAGE.heightMm
    }));
  });
  return pages;
}

export function getMeasurementSheetLabels(page, variant, metrics) {
  return page.labels.map(({ entry, box, field, center }) => {
    if (box) return { box, text: entry.code, color: entry.color, fontSize: 9 };
    if (variant === "field" && field) return { box: field, field: true };
    const text = entry.value || entry.object.label || "Maß offen";
    const fontSize = metrics.labelFontSize;
    const width = clamp(text.length * fontSize * 0.20 + 6, 18, 110);
    return {
      box: centeredBox(center, width, Math.max(7, fontSize * 0.3528 + 3.2)),
      text,
      fontSize,
      color: entry.color
    };
  });
}

export function createMeasurementSheetDrawing({ view, objects, planPage, dxf }) {
  return createMeasurementViewSvg({
    view,
    objects,
    planPage,
    dxf,
    showMeasurementLabels: false,
    clipToPlan: false
  });
}
