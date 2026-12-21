import { rasterizeSvg } from "../project-pdf/svgUtils.js";
import {
  buildMeasurementSheetPages,
  createMeasurementSheetDrawing,
  getMeasurementPrintMetrics,
  getMeasurementSheetLabels,
  MEASUREMENT_PRINT_FRAME,
  MEASUREMENT_PRINT_PAGE,
  MEASUREMENT_PRINT_QR
} from "./measurementSheetLayout.js";

export { MEASUREMENT_PRINT_FRAME, MEASUREMENT_PRINT_PAGE };

// `crypto.randomUUID()` is restricted to secure browser contexts. The app is
// also used from local HTTP addresses, while `crypto.getRandomValues()` remains
// available there. Always format the fallback as a real UUID because these IDs
// are persisted in PostgreSQL UUID columns and validated by the backend.
const createId = () => {
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex
    .slice(6, 8)
    .join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
};

function registerField({ entry, field }) {
  const { x, y, width, height } = field;
  return {
    id: createId(),
    objectId: String(entry.object.id),
    kind: entry.object.kind,
    label: entry.label,
    unit: entry.unit,
    originalValue: String(entry.object.value ?? ""),
    xMm: x,
    yMm: y,
    widthMm: width,
    heightMm: height,
    normalized: {
      x: x / MEASUREMENT_PRINT_PAGE.widthMm,
      y: y / MEASUREMENT_PRINT_PAGE.heightMm,
      width: width / MEASUREMENT_PRINT_PAGE.widthMm,
      height: height / MEASUREMENT_PRINT_PAGE.heightMm
    }
  };
}

function registerLayout({ projectId, runId = createId(), sheets }) {
  const pages = sheets.map(sheet => {
    const id = createId();
    const fields = [
      ...sheet.labels.filter(label => label.field),
      ...sheet.legends.flatMap(legend => legend.rows.filter(row => row.entry.open))
    ].map(registerField);
    return {
      id,
      pageNumber: sheet.pageNumber,
      viewId: sheet.viewId,
      label: sheet.label.slice(0, 300),
      widthMm: sheet.width,
      heightMm: sheet.height,
      identifier: `CPM1:${projectId}:${runId}:${id}`,
      fields
    };
  });

  return {
    schemaVersion: 1,
    runId,
    projectId: String(projectId),
    format: "A4",
    orientation: "landscape",
    pageWidthMm: MEASUREMENT_PRINT_PAGE.widthMm,
    pageHeightMm: MEASUREMENT_PRINT_PAGE.heightMm,
    drawingFrame: sheets[0]?.drawing ?? MEASUREMENT_PRINT_FRAME,
    pages
  };
}

/** The saved field geometry is in physical PDF millimetres for the OCR worker. */
export function createMeasurementPrintLayout({ projectId, runId, ...options }) {
  return registerLayout({ projectId, runId, sheets: buildMeasurementSheetPages(options) });
}

const drawOrientationMarkers = (doc) => {
  doc.setFillColor(0, 0, 0);
  [
    [5, 5],
    [MEASUREMENT_PRINT_PAGE.widthMm - 9, 5],
    [5, MEASUREMENT_PRINT_PAGE.heightMm - 9],
    [MEASUREMENT_PRINT_PAGE.widthMm - 9, MEASUREMENT_PRINT_PAGE.heightMm - 9]
  ].forEach(([x, y]) => doc.rect(x, y, 4, 4, "F"));

  doc.setDrawColor(0);
  doc.setLineWidth(0.25);
  doc.line(5, 12, 5, 17);
  doc.line(5, 12, 10, 12);
  doc.line(MEASUREMENT_PRINT_PAGE.widthMm - 5, 12, MEASUREMENT_PRINT_PAGE.widthMm - 5, 17);
  doc.line(MEASUREMENT_PRINT_PAGE.widthMm - 10, 12, MEASUREMENT_PRINT_PAGE.widthMm - 5, 12);
  doc.line(5, MEASUREMENT_PRINT_PAGE.heightMm - 12, 5, MEASUREMENT_PRINT_PAGE.heightMm - 17);
  doc.line(5, MEASUREMENT_PRINT_PAGE.heightMm - 12, 10, MEASUREMENT_PRINT_PAGE.heightMm - 12);
  doc.line(
    MEASUREMENT_PRINT_PAGE.widthMm - 5,
    MEASUREMENT_PRINT_PAGE.heightMm - 12,
    MEASUREMENT_PRINT_PAGE.widthMm - 5,
    MEASUREMENT_PRINT_PAGE.heightMm - 17
  );
  doc.line(
    MEASUREMENT_PRINT_PAGE.widthMm - 10,
    MEASUREMENT_PRINT_PAGE.heightMm - 12,
    MEASUREMENT_PRINT_PAGE.widthMm - 5,
    MEASUREMENT_PRINT_PAGE.heightMm - 12
  );
};

function fitText(doc, value, maxWidth) {
  const text = String(value).replace(/\s+/g, " ").trim();
  if (doc.getTextWidth(text) <= maxWidth) return text;
  let length = text.length - 1;
  while (length > 0 && doc.getTextWidth(text.slice(0, length) + "…") > maxWidth) length--;
  return text.slice(0, length).trimEnd() + "…";
}

function drawHeader(doc, { projectName, page, variant }) {
  doc.setTextColor("#18222a");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text(fitText(doc, page.label, 240), 14, 13);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.text(fitText(doc, projectName || "Projekt", 240), 14, 18);
  doc.setTextColor("#505a62");
  doc.text(
    variant === "field" ? "Aufmaßblatt – handschriftlich ausfüllen" : "Aufmaß – dokumentierte Ansicht",
    14,
    22
  );
  doc.setFontSize(6.5);
  doc.text(`Seite ${page.pageNumber} · ${page.identifier}`, 14, MEASUREMENT_PRINT_PAGE.heightMm - 5);
}

function drawBox(doc, { box, text, color = "#000000", fontSize = 9, field = false }) {
  doc.setFillColor(255);
  doc.setDrawColor(color);
  doc.setLineWidth(field ? 0.5 : 0.28);
  if (field) {
    doc.rect(box.x, box.y, box.width, box.height, "FD");
    return;
  }
  doc.roundedRect(box.x, box.y, box.width, box.height, 1, 1, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(fontSize);
  doc.setTextColor("#18222a");
  doc.text(fitText(doc, text, box.width - 2), box.x + box.width / 2, box.y + box.height / 2, {
    align: "center",
    baseline: "middle"
  });
}

function drawLegend(doc, legend, variant) {
  const { x, y, width, height } = legend.layout;
  doc.setFillColor(255);
  doc.setDrawColor("#70808a");
  doc.setLineWidth(0.28);
  doc.rect(x, y, width, height, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor("#18222a");
  doc.text(legend.heading, x + 3, y + 6);
  for (const { entry, field } of legend.rows) {
    const middle = field.y + field.height / 2;
    drawBox(doc, {
      box: { x: x + 2, y: middle - 2.6, width: 7, height: 5.2 },
      text: entry.code,
      color: entry.color,
      fontSize: 8
    });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    const label = `${entry.label} (${entry.unit})`;
    doc.text(fitText(doc, label, field.x - x - 12), x + 10, middle, { baseline: "middle" });
    drawBox(doc, {
      box: field,
      field: variant === "field" && entry.open,
      text: entry.value || "—",
      color: entry.color
    });
  }
}

function createDocument(jsPDF, projectName, layout, variant) {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  doc.setProperties({
    title: `${projectName || "Projekt"} – Aufmaß ${variant === "field" ? "Formular" : "Dokumentation"}`,
    subject: `CarpentersProduction Aufmaß ${layout.runId}`,
    creator: "CarpentersProduction"
  });
  return doc;
}

export async function createMeasurementPrintDocuments({
  jsPDF,
  encodeQr,
  projectId,
  projectName,
  runId,
  output = "both",
  views = [],
  objects = [],
  planPages = {},
  dxfLayers = {},
  ...options
}) {
  if (typeof jsPDF !== "function") throw new TypeError("jsPDF constructor is required");
  const sheets = buildMeasurementSheetPages({ views, objects, ...options });
  if (!sheets.length) throw new Error("Keine druckbare Aufmaßansicht vorhanden.");

  const layout = registerLayout({ projectId, runId, sheets });
  const metrics = getMeasurementPrintMetrics(options);
  const documents = {};
  if (output !== "field") documents.documented = createDocument(jsPDF, projectName, layout, "documented");
  if (output !== "documented") documents.field = createDocument(jsPDF, projectName, layout, "field");

  for (const [index, sheet] of sheets.entries()) {
    const page = layout.pages[index];
    let drawingImage;
    if (sheet.drawing) {
      const view = views.find(candidate => String(candidate?.id) === sheet.viewId);
      const artwork = createMeasurementSheetDrawing({
        view,
        objects,
        planPage: planPages[sheet.viewId],
        dxf: dxfLayers[sheet.viewId]
      });
      const frame = sheet.front.layout;
      const drawing = sheet.drawing;
      const pixelsPerMm = 12;
      drawingImage = await rasterizeSvg(artwork.svg, {
        width: frame.width * pixelsPerMm,
        height: frame.height * pixelsPerMm,
        placement: {
          x: (drawing.x - frame.x) * pixelsPerMm,
          y: (drawing.y - frame.y) * pixelsPerMm,
          width: drawing.width * pixelsPerMm,
          height: drawing.height * pixelsPerMm
        }
      });
    }
    const qr = typeof encodeQr === "function" ? await encodeQr(page.identifier) : null;

    for (const [variant, doc] of Object.entries(documents)) {
      if (index > 0) doc.addPage("a4", "landscape");
      drawOrientationMarkers(doc);
      drawHeader(doc, { projectName, page, variant });
      if (drawingImage) {
        const { x, y, width, height } = sheet.front.layout;
        doc.addImage(drawingImage.dataUrl, "PNG", x, y, width, height, `drawing-${index}`, "FAST");
      }
      getMeasurementSheetLabels(sheet, variant, metrics).forEach(label => drawBox(doc, label));
      sheet.legends.forEach(legend => drawLegend(doc, legend, variant));
      if (qr) {
        const { x, y, size } = MEASUREMENT_PRINT_QR;
        doc.addImage(qr, "PNG", x, y, size, size, `qr-${index}`, "FAST");
      }
    }
  }
  return { layout, documented: documents.documented, fieldSheet: documents.field };
}
