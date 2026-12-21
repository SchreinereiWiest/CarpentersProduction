import { getDocumentMetadata, getProjectDocumentUrl } from "@EngineBrowser/project-pdf/documentMetadata.js";
import { resolveDocumentBlock } from "@EngineBrowser/project-pdf/documentBlocks.js";
import { getDocumentWarnings } from "@EngineBrowser/project-pdf/documentValidation.js";
import { getDocumentImagePlacement } from "@EngineBrowser/project-pdf/exposeLayout.js";
import { getExposeProfile, resetExposeProfile, saveExposeProfile } from "@EngineBrowser/project-pdf/exposeProfiles.js";
import { buildDocumentPages } from "@EngineBrowser/project-pdf/documentPages.js";
import { describe, expect, it } from "vitest";
import { ensureWorkspaceViews } from "../src/features/projects/measurement/config/defaults.js";
import { getDocumentAssetUsage } from "../src/features/projects/measurement/expose/documentAssets.js";
import { normalizeExpose } from "../src/features/projects/measurement/expose/exposeDefaults.js";
import { normalizeCompanySettings } from "../src/shared/settings/company-settings.js";
import {
  COVER_BLOCK_LAYOUTS,
  getCabinetImageLayouts,
  getExposeBlockLayout,
  getVisualTemplateLayouts,
  isExposePageEnabled,
  VISUAL_BLOCK_LAYOUTS
} from "@EngineBrowser/project-pdf/exposeLayout.js";

describe("Projekt-Exposé", () => {
  it("ergänzt bestehende Aufmaßdaten idempotent um den Exposé-Block neben Bilder", () => {
    const legacyViews = [
      { id: "front", type: "elevation" },
      { id: "images", type: "images" }
    ];
    const migrated = ensureWorkspaceViews(legacyViews);

    expect(migrated.map((view) => view.type)).toEqual(["expose", "images", "three"]);
    expect(ensureWorkspaceViews(migrated)).toBe(migrated);
  });

  it("entfernt leere Zeichenansichten, behält aber Ansichten mit Bild oder Objekten", () => {
    const views = [
      { id: "empty", label: "Leere Front", type: "elevation" },
      { id: "photo", label: "Fotofront", type: "elevation", imageFileId: "photo-1" },
      { id: "measured", label: "Aufmaßfront", type: "elevation" }
    ];

    const normalized = ensureWorkspaceViews(views, [{ id: "object-1", viewId: "measured" }]);

    expect(normalized.map(view => view.id)).not.toContain("empty");
    expect(normalized.map(view => view.id)).toEqual(expect.arrayContaining([
      "photo",
      "measured",
      "three",
      "images",
      "expose"
    ]));
    expect(normalized[0].type).toBe("expose");
  });

  it("behält editierte Texte und ergänzt fehlende Druckbereiche mit Standardwerten", () => {
    const expose = normalizeExpose({
      cover: { title: "Küche Honold" },
      sections: { nesting: false }
    });

    expect(expose.cover.title).toBe("Küche Honold");
    expect(expose.cover.eyebrow).toBe("PROJEKTMAPPE");
    expect(expose.sections.nesting).toBe(false);
    expect(expose.sections.partsList).toBe(true);
    expect(expose.sections.cnc).toBe(true);
    expect(expose.cncProgramsPerPage).toBe(4);
  });

  it("normalisiert explizit leere Titeltexte ohne sie zu verwerfen", () => {
    const expose = normalizeExpose({
      coverTextOverrides: { title: "" },
      assetText: { "photo-1": { title: "", text: "" } }
    });

    expect(expose.coverTextOverrides).toHaveProperty("title", "");
    expect(expose.assetText["photo-1"]).toEqual({ title: "", text: "" });
  });

  it("normalisiert neue Seiten auf ein explizites A4-Seitenformat", () => {
    const expose = normalizeExpose({
      manualPages: [
        { id: "manual:landscape" },
        { id: "manual:portrait", orientation: "portrait" },
        { id: "manual:invalid", orientation: "square" }
      ]
    });

    expect(expose.manualPages.map((page) => page.orientation)).toEqual([
      "landscape",
      "portrait",
      "landscape"
    ]);
  });

  it("bewahrt frei platzierte Objekte und Bildersetzungen", () => {
    const block = {
      id: "custom:text-1",
      type: "text",
      text: "Hinweis",
      layout: { x: 10, y: 20, width: 60, height: 25 }
    };
    const expose = normalizeExpose({
      customBlocks: { cover: [block] },
      imageOverrides: { "view:front": "photo-2" },
      pageTemplates: { "view:front": "standard" },
      pageOrder: ["view:front", "cover"]
    });

    expect(expose.customBlocks.cover).toEqual([block]);
    expect(expose.imageOverrides["view:front"]).toBe("photo-2");
    expect(expose.pageTemplates["view:front"]).toBe("info");
    expect(expose.pageOrder).toEqual(["view:front", "cover"]);
  });

  it("bewahrt Seitenwahl, Position und Bildausschnitt des Live-Editors", () => {
    const expose = normalizeExpose({
      disabledPageIds: ["image:foto-2"],
      pageLayouts: {
        "image:foto-1": {
          blocks: {
            image: { x: 18, y: 42, width: 190, height: 140, cropX: 75, cropY: 20, zoom: 1.6 }
          }
        }
      }
    });
    const layout = getExposeBlockLayout(
      expose,
      "image:foto-1",
      "image",
      VISUAL_BLOCK_LAYOUTS.image
    );

    expect(expose.version).toBe(2);
    expect(isExposePageEnabled(expose, "image:foto-1")).toBe(true);
    expect(isExposePageEnabled(expose, "image:foto-2")).toBe(false);
    expect(layout).toMatchObject({
      x: 18,
      y: 42,
      width: 190,
      height: 140,
      cropX: 75,
      cropY: 20,
      zoom: 1.6
    });
  });

  it("ordnet die Standardtexte ohne überlappende Textblöcke an", () => {
    const overlaps = (first, second) =>
      first.x < second.x + second.width &&
      first.x + first.width > second.x &&
      first.y < second.y + second.height &&
      first.y + first.height > second.y;

    expect(overlaps(COVER_BLOCK_LAYOUTS.leftTitle, COVER_BLOCK_LAYOUTS.subtitle)).toBe(false);
    expect(overlaps(COVER_BLOCK_LAYOUTS.rightTitle, COVER_BLOCK_LAYOUTS.customer)).toBe(false);
    expect(overlaps(VISUAL_BLOCK_LAYOUTS.title, VISUAL_BLOCK_LAYOUTS.body)).toBe(false);
  });

  it("positioniert Inhalte abhängig von der gewählten Seitenvorlage", () => {
    const info = getVisualTemplateLayouts("info");
    const horizontal = getVisualTemplateLayouts("info-horizontal");
    const minimal = getVisualTemplateLayouts("minimal");

    expect(info.image.width).toBeLessThan(horizontal.image.width);
    expect(horizontal.image.height).toBeLessThan(minimal.image.height);
    expect(horizontal.body.y).toBeGreaterThan(horizontal.image.y + horizontal.image.height);
  });

  it("liefert editierbare Korpusgrafik-Bereiche passend zur Seitenvorlage", () => {
    const standard = getCabinetImageLayouts("cabinet-standard", 2);
    const horizontal = getCabinetImageLayouts("info-horizontal", 2);

    expect(standard).toHaveLength(2);
    expect(standard[0]).toEqual({ x: 16, y: 56, width: 58, height: 133 });
    expect(standard[1].x).toBeGreaterThan(standard[0].x + standard[0].width);
    expect(horizontal[0].height).toBeLessThan(standard[0].height);
  });

  it("übernimmt nur PNG- und JPG-Daten als Unternehmenslogo", () => {
    const png = normalizeCompanySettings({
      branding: {
        logoDataUrl: "data:image/png;base64,AAAA",
        logoFileName: "logo.png",
        logoMimeType: "image/png",
        logoWidth: 400,
        logoHeight: 160
      }
    });
    const svg = normalizeCompanySettings({
      branding: {
        logoDataUrl: "data:image/svg+xml;base64,AAAA",
        logoMimeType: "image/svg+xml"
      }
    });

    expect(png.branding.logoDataUrl).toContain("image/png");
    expect(png.branding.logoWidth).toBe(400);
    expect(svg.branding.logoDataUrl).toBe("");
  });
});

describe("Gemeinsames Exposé-Seitenmanifest", () => {
  const cabinets = ["a", "b", "c"].map(id => ({ id }));
  const programs = [100, 200, 300].map(L => ({
    PID: `part-${L}`, Objektname: "Seite", L, B: 100, CNC: { operations: [{ type: "BO", x: 10, y: 10 }] }
  }));
  const nesting = [{ MID: "Eiche", T: 19, nestingPlates: [{ id: "p1", width: 800, height: 600 }] }];

  it("filtert alle Seitentypen und nummeriert die endgültige Reihenfolge", () => {
    const { printPages } = buildDocumentPages({
      images: [{ id: "render" }],
      viewAssets: [{ id: "front" }],
      cabinets, partsList: programs, nesting,
      partsPages: [{ id: "parts:items:test" }],
      expose: {
        sections: { nesting: false },
        disabledPageIds: ["cover", "view:front", "cabinet:0", "parts:0", "cnc:0"],
        manualPages: [{ id: "manual:note", orientation: "portrait", afterPageId: "cover" }],
        pageOrder: ["image:render", "manual:note"]
      }
    });
    expect(printPages.map(({ kind, pageNumber }) => [kind, pageNumber])).toEqual([
      ["visual", 1], ["manual", 2], ["cabinet", 3]
    ]);
    expect(printPages[1]).toMatchObject({ width: 210, height: 297 });
    expect(printPages[2].cabinets).toEqual([{ id: "c" }]);
  });

  it("ordnet Alt-Layouts einmalig zu und behält sie bei einer Neu-Paginierung am ursprünglichen Inhalt", () => {
    const original = buildDocumentPages({
      cabinets, partsList: programs,
      expose: {
        cncProgramsPerPage: 2,
        pageTemplates: { "cabinet:0": "minimal", "cnc:0": "info-horizontal" },
        pageLayouts: { "cabinet:0": { blocks: { "cabinetImage:0": { x: 25 } } } }
      }
    });
    const firstCabinet = original.pages.find(page => page.kind === "cabinet");
    const firstProgramPage = original.pages.find(page => page.kind === "cnc");
    expect(firstCabinet.templateId).toBe("minimal");
    expect(firstProgramPage.templateId).toBe("info-horizontal");

    const repaginated = buildDocumentPages({
      cabinets: [{ id: "new" }, ...cabinets], partsList: programs,
      expose: { ...original.expose, cncProgramsPerPage: 1 }
    });
    expect(repaginated.pages.some(page => page.id === firstCabinet.id || page.id === firstProgramPage.id)).toBe(false);
    expect(repaginated.expose.pageLayouts[firstCabinet.id].blocks["cabinetImage:0"].x).toBe(25);
    expect(buildDocumentPages({ cabinets, partsList: programs, expose: original.expose })
      .pages.find(page => page.id === firstProgramPage.id).templateId).toBe("info-horizontal");
  });
});

describe("Druckprofile", () => {
  it("speichert die Auswahl unabhängig je Profil und setzt nur das gewählte Profil zurück", () => {
    let document = { cover: { title: "Altbestand" }, activePrintProfile: "customer" };
    const customer = getExposeProfile(document);
    const production = getExposeProfile(document, "production");
    const cutting = getExposeProfile(document, "cutting");
    expect(customer.sections).toMatchObject({ perspectives: true, cabinets: false, cnc: false, nesting: false });
    expect(production.sections).toMatchObject({ perspectives: false, cabinets: true, cnc: true, nesting: false });
    expect(cutting.sections).toMatchObject({ perspectives: false, cabinets: false, cnc: true, nesting: true });

    document = saveExposeProfile(document, "customer", { ...customer, disabledPageIds: ["image:1"] });
    document = saveExposeProfile(document, "production", { ...production, pageOrder: ["cover"] });
    document = JSON.parse(JSON.stringify(document));
    expect(getExposeProfile(document).disabledPageIds).toEqual(["image:1"]);
    expect(getExposeProfile(document, "default").cover.title).toBe("Altbestand");
    expect(getExposeProfile(document, "production").pageOrder).toEqual(["cover"]);
    expect(getExposeProfile(resetExposeProfile(document, "customer")).disabledPageIds).toEqual([]);
    expect(getExposeProfile(resetExposeProfile(document, "customer"), "production").pageOrder).toEqual(["cover"]);
  });
});

describe("Korpusblätter", () => {
  const cabinets = Array.from({ length: 5 }, (_, i) => ({ id: `cabinet-${i}`, name: `Korpus ${i + 1}` }));
  it.each([[1, 5], [2, 3], [3, 2], [4, 2]])("verteilt fünf Korpusse bei %i pro Blatt auf %i Seiten", (cabinetsPerPage, expected) => {
    const pages = buildDocumentPages({ expose: { cabinetsPerPage }, cabinets }).pages.filter(page => page.kind === "cabinet");
    expect(pages).toHaveLength(expected);
    expect(pages.flatMap(page => page.cabinets)).toEqual(cabinets);
  });
  it("verwendet die Ausnahme nur für das Blatt mit dem passenden Startkorpus", () => {
    const initial = buildDocumentPages({ cabinets }).pages.filter(page => page.kind === "cabinet");
    const expose = { cabinetPageSizes: { [initial[1].anchor]: 1 }, pageTemplates: { [initial[1].id]: "minimal" } };
    const pages = buildDocumentPages({ expose, cabinets }).pages.filter(page => page.kind === "cabinet");
    expect(pages.map(page => page.cabinets.length)).toEqual([2, 1, 2]);
    expect(pages[1].templateId).toBe("cabinet-standard");
  });
});

it("berechnet denselben Beschnitt für hochformatige Quellen in Vorschau und PDF", () => {
  const { image } = getVisualTemplateLayouts("full-bleed");
  expect(image).toMatchObject({ width: 297, height: 210, fit: "cover" });
  expect(getDocumentImagePlacement({
    sourceWidth: 100, sourceHeight: 200, targetWidth: image.width, targetHeight: image.height, fit: image.fit, cropY: 100
  })).toEqual({ x: 0, y: -384, width: 297, height: 594 });
  expect(getDocumentImagePlacement({
    sourceWidth: 100, sourceHeight: 200, targetWidth: image.width, targetHeight: image.height
  })).toEqual({ x: 96, y: 0, width: 105, height: 210 });
});

it("meldet fehlende Bilder und ungültige Textfelder mit Seiten- und Blockbezug", () => {
  const manifest = buildDocumentPages({ images: [{ id: "missing" }], expose: {
    customBlocks: { cover: [{ id: "note", type: "text", text: "Langer Hinweis", layout: { x: -1, y: 1, width: 10, height: 3 } }] }
  }});
  expect(getDocumentWarnings(manifest)).toEqual(expect.arrayContaining([
    expect.objectContaining({ pageId: "cover", blockId: "note", message: expect.stringContaining("Position") }),
    expect.objectContaining({ pageId: "image:missing", blockId: "image", message: expect.stringContaining("Bildquelle") })
  ]));
});

it("lädt die ausgetauschte Ansicht für den Druck auch bei abgewählter Quellseite", () => {
  const viewAssets = [
    { id: "front", dataUrl: "front-drawing" },
    { id: "side", dataUrl: "side-drawing" }
  ];
  const manifest = buildDocumentPages({ viewAssets, expose: {
    disabledPageIds: ["view:side"],
    viewOverrides: { "view:front": "side" }
  } });

  expect(manifest.printPages.map(page => page.id)).toEqual(["cover", "view:front"]);
  expect([...getDocumentAssetUsage(manifest).views]).toEqual(["side"]);
  expect(getDocumentWarnings(manifest)).toEqual([]);
});

it("löst Material und Frontzeichnungen aus aktuellen Quelldaten auf", () => {
  const block = { type: "materials", sourceRef: { kind: "project" } };
  const materials = [{ id: "m1", name: "Eiche" }, { id: "m2", name: "Birke" }];
  const cabinet = { id: "c1", materialId: "m1", width: 600, height: 700,
    fronts: [{ x: 15, y: 20, width: 570, height: 660 }] };
  expect(resolveDocumentBlock(block, { cabinets: [cabinet], materials }).lines).toEqual(["Korpus: Eiche"]);
  expect(resolveDocumentBlock(block, { cabinets: [{ ...cabinet, materialId: "m2" }], materials }).lines).toEqual(["Korpus: Birke"]);
  const front = { type: "front", sourceRef: { kind: "cabinet", id: "c1" } };
  expect(resolveDocumentBlock(front, { cabinets: [cabinet] }).image.svg).toContain('x="15" y="20"');
  expect(resolveDocumentBlock(front, { cabinets: [] }).warning).toContain("Korpus");
});

it("nummeriert das Inhaltsverzeichnis anhand der ausgewählten und umsortierten Ausgabe", () => {
  const { printPages } = buildDocumentPages({
    images: [{ id: "a" }, { id: "excluded" }],
    viewAssets: [{ id: "front" }],
    expose: {
      documentMetadata: { tableOfContents: true },
      disabledPageIds: ["image:excluded"],
      pageOrder: ["view:front", "cover", "image:a"]
    }
  });
  expect(printPages.map(page => page.kind)).toEqual(["visual", "cover", "contents", "visual"]);
  expect(printPages[2].entries.map(({ chapter, pageNumber }) => [chapter, pageNumber])).toEqual([
    ["measurement", 1], ["perspectives", 4]
  ]);
});

it("ordnet Status und Revision dem Dokument zu und erstellt einen geschützten Projektpfad", () => {
  const expose = normalizeExpose({ documentMetadata: { revision: "A", title: "Werkstatt" } });
  expect(getDocumentMetadata(expose, { title: "Projekt", managementStage: { status: "released" } }))
    .toMatchObject({ title: "Werkstatt", revision: "A", status: "Entwurf" });
  expect(getProjectDocumentUrl("https://carpenters.example/Projects/Aufmas/p-123?q=secret", "p-123"))
    .toBe("https://carpenters.example/Projects/p-123");
});
