export const EXPOSE_LANDSCAPE_WIDTH = 297;
export const EXPOSE_LANDSCAPE_HEIGHT = 210;

export const COVER_BLOCK_LAYOUTS = {
  logo: { x: 16, y: 14, width: 49, height: 23 },
  eyebrow: { x: 16, y: 68, width: 80, height: 10 },
  leftTitle: { x: 16, y: 82, width: 80, height: 34 },
  subtitle: { x: 16, y: 120, width: 78, height: 30 },
  status: { x: 130, y: 19, width: 145, height: 10 },
  rightTitle: { x: 130, y: 38, width: 145, height: 38 },
  customer: { x: 130, y: 78, width: 145, height: 12 },
  description: { x: 130, y: 100, width: 145, height: 58 },
  meta: { x: 130, y: 174, width: 150, height: 14 }
};

export const VISUAL_BLOCK_LAYOUTS = {
  image: {
    x: 12,
    y: 37,
    width: 205,
    height: 158,
    cropX: 50,
    cropY: 50,
    zoom: 1
  },
  title: { x: 231, y: 58, width: 47, height: 26 },
  body: { x: 231, y: 88, width: 47, height: 76 }
};

export const EXPOSE_TEMPLATE_IDS = {
  INFO: "info",
  INFO_HORIZONTAL: "info-horizontal",
  MINIMAL: "minimal",
  TITLE: "title",
  CABINET_STANDARD: "cabinet-standard",
  FULL_BLEED: "full-bleed",
  CAPTION: "caption",
  GALLERY: "gallery"
};

export function normalizeExposeTemplateId(value, fallback = EXPOSE_TEMPLATE_IDS.INFO) {
  const template = value === "standard" ? EXPOSE_TEMPLATE_IDS.INFO : value;
  return Object.values(EXPOSE_TEMPLATE_IDS).includes(template) ? template : fallback;
}

export function getVisualTemplateLayouts(templateId) {
  const template = normalizeExposeTemplateId(templateId);
  const image = (x, y, width, height, fit = "cover") => ({ x, y, width, height, fit, zoom: 1, cropX: 50, cropY: 50 });
  if (template === EXPOSE_TEMPLATE_IDS.FULL_BLEED) {
    return { image: image(0, 0, 297, 210) };
  }
  if (template === EXPOSE_TEMPLATE_IDS.CAPTION) {
    return {
      image: image(12, 12, 273, 154),
      title: { x: 12, y: 170, width: 273, height: 8 },
      body: { x: 12, y: 181, width: 273, height: 13 }
    };
  }
  if (template === EXPOSE_TEMPLATE_IDS.GALLERY) {
    return {
      image: image(12, 33, 134, 133),
      image2: image(151, 33, 134, 133),
      title: { x: 12, y: 170, width: 273, height: 8 },
      body: { x: 12, y: 181, width: 273, height: 13 }
    };
  }
  if (template === EXPOSE_TEMPLATE_IDS.MINIMAL) {
    return {
      image: { x: 12, y: 32, width: 273, height: 132, cropX: 50, cropY: 50, zoom: 1 },
      title: { x: 12, y: 169, width: 273, height: 10 },
      body: { x: 12, y: 181, width: 273, height: 13 }
    };
  }
  if (template === EXPOSE_TEMPLATE_IDS.INFO_HORIZONTAL) {
    return {
      image: { x: 12, y: 34, width: 273, height: 103, cropX: 50, cropY: 50, zoom: 1 },
      title: { x: 12, y: 146, width: 273, height: 13 },
      body: { x: 12, y: 163, width: 273, height: 29 }
    };
  }
  return VISUAL_BLOCK_LAYOUTS;
}

export function getCabinetCardLayouts(templateId, count = 2) {
  const template = normalizeExposeTemplateId(templateId, EXPOSE_TEMPLATE_IDS.CABINET_STANDARD);
  const area = template === EXPOSE_TEMPLATE_IDS.INFO
    ? { x: 12, y: 36, width: 205, height: 159 }
    : template === EXPOSE_TEMPLATE_IDS.INFO_HORIZONTAL
      ? { x: 12, y: 36, width: 273, height: 103 }
      : { x: 12, y: 36, width: 273, height: 159 };
  const gap = 3;
  const columns = count === 1 ? 1 : 2;
  const rows = Math.ceil(count / columns);
  const width = (area.width - (columns - 1) * gap) / columns;
  const height = (area.height - (rows - 1) * gap) / rows;
  return Array.from({ length: count }, (_, index) => {
    const x = area.x + (index % columns) * (width + gap);
    const y = area.y + Math.floor(index / columns) * (height + gap);
    const header = rows === 1 ? 15 : 10;
    const drawingWidth = count === 2 ? Math.min(58, width * 0.6) : width * 0.53;
    return {
      x, y, width, height, header,
      drawing: { x: x + 4, y: y + header + 5, width: drawingWidth, height: height - header - 11 },
      details: { x: x + drawingWidth + 9, y: y + header + 5, width: width - drawingWidth - 14, height: height - header - 10 }
    };
  });
}

export function getCabinetImageLayouts(templateId, count = 2) {
  return getCabinetCardLayouts(templateId, count).map(card => card.drawing);
}

const finite = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export function normalizeExposeBlockLayout(value, fallback) {
  const source = value ?? {};
  return {
    ...fallback,
    ...source,
    x: finite(source.x, fallback.x),
    y: finite(source.y, fallback.y),
    width: Math.max(4, finite(source.width, fallback.width)),
    height: Math.max(4, finite(source.height, fallback.height)),
    ...(fallback.cropX == null && source.cropX == null
      ? {}
      : { cropX: Math.min(100, Math.max(0, finite(source.cropX, fallback.cropX ?? 50))) }),
    ...(fallback.cropY == null && source.cropY == null
      ? {}
      : { cropY: Math.min(100, Math.max(0, finite(source.cropY, fallback.cropY ?? 50))) }),
    ...(fallback.zoom == null && source.zoom == null
      ? {}
      : { zoom: Math.min(4, Math.max(1, finite(source.zoom, fallback.zoom ?? 1))) })
  };
}

export function getExposeBlockLayout(expose, pageId, blockId, fallback) {
  return normalizeExposeBlockLayout(
    expose?.pageLayouts?.[pageId]?.blocks?.[blockId],
    fallback
  );
}

export function isExposePageEnabled(expose, pageId, defaultEnabled = true) {
  const disabled = new Set((expose?.disabledPageIds ?? []).map(String));
  return defaultEnabled && !disabled.has(String(pageId));
}

export function getExposeCoverText(expose, key, fallback = "") {
  const overrides = expose?.coverTextOverrides;
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, key)) {
    return String(overrides[key] ?? "");
  }
  const stored = expose?.cover?.[key];
  return stored == null || stored === "" ? String(fallback ?? "") : String(stored);
}

export function getDocumentImageTransform(layout = {}) {
    return {
        fit: layout?.fit === "cover" ? "cover" : "contain",
        zoom: Math.min(4, Math.max(1, finite(layout?.zoom ?? 1, 1))),
        cropX: Math.min(100, Math.max(0, finite(layout?.cropX ?? 50, 50))),
        cropY: Math.min(100, Math.max(0, finite(layout?.cropY ?? 50, 50)))
    };
}

export const getDocumentImagePlacement = ({
    sourceWidth,
    sourceHeight,
    targetWidth,
    targetHeight,
    fit = "contain",
    zoom = 1,
    cropX = 50,
    cropY = 50
}) => {
    const safeSourceWidth = Math.max(1, Number(sourceWidth) || 1);
    const safeSourceHeight = Math.max(1, Number(sourceHeight) || 1);
    const safeTargetWidth = Math.max(1, Number(targetWidth) || 1);
    const safeTargetHeight = Math.max(1, Number(targetHeight) || 1);
    const scale = (fit === "cover" ? Math.max : Math.min)(
        safeTargetWidth / safeSourceWidth,
        safeTargetHeight / safeSourceHeight
    );
    const drawWidth = safeSourceWidth * scale * Math.max(1, Number(zoom) || 1);
    const drawHeight = safeSourceHeight * scale * Math.max(1, Number(zoom) || 1);
    const positionX = Math.max(0, Math.min(100, Number(cropX) || 0)) / 100;
    const positionY = Math.max(0, Math.min(100, Number(cropY) || 0)) / 100;
    return {
        x: drawWidth <= safeTargetWidth
            ? (safeTargetWidth - drawWidth) / 2
            : -(drawWidth - safeTargetWidth) * positionX,
        y: drawHeight <= safeTargetHeight
            ? (safeTargetHeight - drawHeight) / 2
            : -(drawHeight - safeTargetHeight) * positionY,
        width: drawWidth,
        height: drawHeight
    };
};


export function getExposeTemplates(page) {
  if (!page || ["parts", "nesting", "data", "contents"].includes(page.kind)) return [];
  return [
    ["info", "Info · vertikal"],
    ["info-horizontal", "Info · horizontal"],
    ["minimal", "Minimal · Weiß"],
    ...(page.kind === "cabinet" ? [["cabinet-standard", "Korpus · Standard"]] : []),
    ...(["manual", "cover"].includes(page.kind) ? [["title", "Titel"]] : []),
    ...(page.visualKind === "image" ? [["full-bleed", "Vollbild"], ["caption", "Bild mit Unterschrift"]] : []),
    ...(page.visualKind === "image" && (page.galleryAssetId || page.templateId === "gallery") ? [["gallery", "Galerie · 2 Bilder"]] : [])
  ];
}
