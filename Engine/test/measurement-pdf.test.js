import assert from "node:assert/strict";
import test from "node:test";

import {
  createMeasurementPrintLayout,
  MEASUREMENT_PRINT_PAGE
} from "../browser/measurement-pdf/createMeasurementPDF.js";
import { buildMeasurementSheetPages } from "../browser/measurement-pdf/measurementSheetLayout.js";

test("Aufmaß-Drucklayout speichert offene Felder in physischen Seitenkoordinaten", () => {
  const layout = createMeasurementPrintLayout({
    projectId: "project-1",
    runId: "run-1",
    views: [
      { id: "front", label: "Frontansicht", type: "elevation" },
      { id: "three", label: "3D", type: "three" }
    ],
    objects: [
      {
        id: "measure-1",
        viewId: "front",
        kind: "measurement",
        status: "pending",
        label: "Raumbreite",
        unit: "mm",
        points: [{ x: 100, y: 100 }, { x: 900, y: 100 }]
      },
      {
        id: "measure-2",
        viewId: "front",
        kind: "measurement",
        status: "measured",
        value: "800",
        points: [{ x: 100, y: 200 }, { x: 900, y: 200 }]
      }
    ]
  });

  assert.equal(layout.pages.length, 1);
  assert.equal(layout.pages[0].fields.length, 1);
  assert.equal(layout.pages[0].fields[0].objectId, "measure-1");
  assert.equal(layout.pages[0].fields[0].widthMm, 32);
  assert.equal(layout.pages[0].fields[0].heightMm, 10);
  assert.ok(layout.pages[0].fields[0].xMm >= 0);
  assert.ok(
    layout.pages[0].fields[0].xMm + layout.pages[0].fields[0].widthMm <=
      MEASUREMENT_PRINT_PAGE.widthMm
  );
  assert.equal(
    layout.pages[0].identifier,
    `CPM1:project-1:run-1:${layout.pages[0].id}`
  );
});

test("Aufmaß-Drucklayout übernimmt die konfigurierte Formularfeldgröße", () => {
  const layout = createMeasurementPrintLayout({
    projectId: "project-1",
    runId: "run-1",
    measurementFormFieldWidthMm: 26,
    measurementFormFieldHeightMm: 9,
    views: [{ id: "front", label: "Frontansicht", type: "elevation" }],
    objects: [{
      id: "measure-1",
      viewId: "front",
      kind: "measurement",
      status: "pending",
      points: [{ x: 100, y: 100 }, { x: 900, y: 100 }]
    }]
  });

  assert.equal(layout.pages[0].fields[0].widthMm, 26);
  assert.equal(layout.pages[0].fields[0].heightMm, 9);
});

test("Aufmaß-Drucklayout erzeugt auch ohne vorgegebene IDs gültige UUIDs", () => {
  const layout = createMeasurementPrintLayout({
    projectId: "64f14598-27f8-4c52-a89a-f66960a0feb7",
    views: [{ id: "front", label: "Frontansicht", type: "elevation" }],
    objects: [
      {
        id: "measure-1",
        viewId: "front",
        kind: "measurement",
        status: "pending",
        points: [{ x: 100, y: 100 }, { x: 900, y: 100 }]
      }
    ]
  });
  const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  assert.match(layout.runId, uuidV4);
  assert.match(layout.pages[0].id, uuidV4);
  assert.match(layout.pages[0].fields[0].id, uuidV4);
});

test("Aufmaßdruck erstellt keine QR-Seiten für Exposés und andere Sonderansichten", () => {
  const layout = createMeasurementPrintLayout({
    projectId: "project-1",
    views: [
      { id: "expose", type: "expose" },
      { id: "images", type: "images" },
      { id: "three", type: "three" },
      { id: 12, label: "Front mit Foto", type: "elevation", imageFileId: "photo" }
    ],
    objects: [{
      id: "height",
      viewId: "12",
      kind: "measurement",
      points: [{ x: 100, y: 100 }, { x: 100, y: 540 }]
    }]
  });
  assert.deepEqual(layout.pages.map(page => page.viewId), ["12"]);
  assert.deepEqual(layout.pages[0].fields.map(field => field.objectId), ["height"]);
});

test("Aufmaßdruck nummeriert Legenden fortlaufend und registriert verschobene Felder auf der richtigen Seite", () => {
  const view = {
    id: "front",
    label: "Front",
    measurementPrintLayouts: {
      legend: {
        rowsPerLegend: 1,
        legends: { "legend-2": { x: 18, y: 40, width: 82 } }
      }
    }
  };
  const objects = Array.from({ length: 5 }, (_, index) => ({
    id: `measure-${index + 1}`,
    viewId: view.id,
    kind: "measurement",
    status: index === 2 ? "measured" : "pending",
    value: index === 2 ? 300 : "",
    points: [{ x: 100, y: 100 + 50 * index }, { x: 800, y: 100 + 50 * index }]
  }));
  const options = { projectId: "project-1", views: [view], objects, layoutMode: "legend" };
  const sheets = buildMeasurementSheetPages(options);
  const layout = createMeasurementPrintLayout(options);

  assert.deepEqual(sheets[0].labels.map(label => label.entry.code), ["1", "2", "3", "4", "5"]);
  assert.deepEqual(sheets.map(sheet => sheet.legends.flatMap(legend => legend.rows.map(row => row.entry.code))), [
    ["1"], ["2", "3", "4"], ["5"]
  ]);
  assert.equal(sheets[1].front, null);
  assert.deepEqual(layout.pages.map(page => page.fields.map(field => field.objectId)), [
    ["measure-1"], ["measure-2", "measure-4"], ["measure-5"]
  ]);

  const field = layout.pages[1].fields[0];
  assert.equal(field.xMm, 18 + 82 - field.widthMm - 2);
  assert.equal(field.yMm, 49);
  assert.equal(field.normalized.y, field.yMm / MEASUREMENT_PRINT_PAGE.heightMm);
});

test("Direkte Eingabefelder folgen der skalierten Zeichnung", () => {
  const view = {
    id: "front",
    measurementPrintLayouts: { direct: { front: { x: 70, y: 60, width: 150, height: 97.5 } } }
  };
  const [page] = buildMeasurementSheetPages({
    views: [view],
    objects: [{
      id: "width",
      viewId: view.id,
      kind: "measurement",
      points: [{ x: 100, y: 200 }, { x: 900, y: 200 }]
    }]
  });
  const [label] = page.labels;

  assert.equal(page.drawing.scale, 0.15);
  assert.equal(label.center.x, 145);
  assert.equal(label.center.y, 85.5);
  assert.equal(label.field.x + label.field.width / 2, label.center.x);
  assert.equal(label.field.y + label.field.height / 2, label.center.y);
});

test("Ein vergrößerter Bildausschnitt behält nur sichtbare Maße und aktualisiert die OCR-Feldposition", () => {
  const view = {
    id: "front",
    measurementPrintLayouts: { direct: { front: {
      x: 40, y: 45, width: 100, height: 65, zoom: 2, cropX: 100, cropY: 0
    } } }
  };
  const makeMeasurement = (id, x1, x2) => ({
    id, viewId: view.id, kind: "measurement",
    points: [{ x: x1, y: 150 }, { x: x2, y: 150 }]
  });
  const options = {
    projectId: "project-1",
    views: [view],
    objects: [
      makeMeasurement("outside", 100, 300),
      makeMeasurement("visible", 400, 800)
    ]
  };
  const [sheet] = buildMeasurementSheetPages(options);
  assert.equal(sheet.croppedMeasurements, 1);
  assert.deepEqual(sheet.drawing, { x: -60, y: 45, width: 200, height: 130, scale: 0.2 });
  assert.deepEqual(sheet.labels.map(label => label.center), [{ x: 70, y: 69 }]);
  assert.deepEqual(createMeasurementPrintLayout(options).pages[0].fields.map(field => ({
    id: field.objectId, x: field.xMm, y: field.yMm
  })), [{ id: "visible", x: 54, y: 64 }]);
});
