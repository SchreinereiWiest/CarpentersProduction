import { getDocumentVisualSource } from "./documentPages.js";
import { getDocumentBlocks, isDocumentDataBlock, isDocumentTextBlock, resolveDocumentBlock } from "./documentBlocks.js";
import { COVER_BLOCK_LAYOUTS, getExposeBlockLayout, getExposeCoverText, getVisualTemplateLayouts } from "./exposeLayout.js";

export function getDocumentWarnings({ expose, printPages, sources }, { images = [], project, branding, setFont, splitText } = {}) {
  const availableImages = new Set(images.filter(image => image.url || image.dataUrl || image.blob).map(image => String(image.id)));
  const availableViews = new Set((sources?.viewAssets ?? [])
    .filter(view => view.dataUrl && !view.missingSource).map(view => String(view.id)));
  const warnings = [];
  for (const page of printPages) {
    const warn = (message, blockId) => warnings.push({ pageId: page.id, blockId, message });
    const checkLayout = (layout, blockId, label) => {
      const coordinates = [layout?.x, layout?.y, layout?.width, layout?.height];
      const invalid = coordinates.some(item => item == null || !Number.isFinite(Number(item)));
      if (invalid || Number(layout.width) <= 0 || Number(layout.height) <= 0 ||
          Number(layout.x) < -0.05 || Number(layout.y) < -0.05 ||
          Number(layout.x) + Number(layout.width) > page.width + 0.05 ||
          Number(layout.y) + Number(layout.height) > page.height + 0.05) {
        warn(`${label}: Ungültige Position oder außerhalb der Seite.`, blockId);
        return false;
      }
      return true;
    };
    const checkText = (text, layout, blockId, label, size, lineHeight = 1.35, style = "normal") => {
      if (!checkLayout(layout, blockId, label) || !String(text ?? "").trim()) return;
      const fontSize = Number(layout.fontSize ?? size);
      if (!Number.isFinite(fontSize) || fontSize < 6) warn(`${label}: Sehr kleine oder ungültige Schriftgröße.`, blockId);
      if (!setFont || !splitText || !Number.isFinite(fontSize) || fontSize <= 0) return;
      setFont(fontSize, style);
      const lines = splitText(String(text), layout.width).length;
      const maxLines = Math.max(1, Math.floor(layout.height / (fontSize * 0.3528 * lineHeight)));
      if (lines > maxLines || fontSize * 0.3528 > layout.height) {
        warn(`${label}: Text passt nicht vollständig in den Block.`, blockId);
      }
    };
    const configuredLayout = (id, fallback) =>
      ({ ...getExposeBlockLayout(expose, page.id, id, fallback), ...expose.pageLayouts[page.id]?.blocks?.[id] });
    if (page.kind === "visual") {
      const layouts = getVisualTemplateLayouts(page.templateId);
      for (const id of ["image", "image2"]) {
        if (!layouts[id]) continue;
        const source = getDocumentVisualSource(expose, page, id);
        const available = source.kind === "view" ? availableViews : availableImages;
        const defaultExists = id === "image" && !source.overridden
          && Boolean(page.source ?? page.asset.blob) && !page.asset.missingSource;
        checkLayout(configuredLayout(id, layouts[id]), id, "Bild");
        if (!defaultExists && !available.has(source.id)) {
          warn(id === "image2" ? "Zweite Galeriequelle fehlt." : "Bildquelle fehlt oder ist veraltet.", id);
        }
      }
      const copy = expose.assetText[page.assetId] ?? {};
      if (layouts.title) checkText(copy.title ?? page.defaultTitle, configuredLayout("title", layouts.title), "title", "Seitentitel", 12.5, 1.12, "bold");
      if (layouts.body) checkText(copy.text ?? page.fallbackBody, configuredLayout("body", layouts.body), "body", "Begleittext", 7.4, 1.38);
    }
    if (page.kind === "parts" && page.previewFailed) warn("Teilelisten-Vorschau konnte nicht dargestellt werden.");
    if (page.kind === "cover") {
      for (const [id, key, fallback, size, label] of [
        ["leftTitle", "title", project?.title || project?.name, 23, "Projekttitel links"],
        ["rightTitle", "title", project?.title || project?.name, 26, "Projekttitel"],
        ["description", "description", expose.profileId === "customer" ? "" : project?.description, 9.2, "Beschreibung"]
      ]) {
        if (id === "leftTitle" && page.templateId === "minimal") continue;
        const text = (key === "title" ? expose.documentMetadata?.title?.trim() : "") || getExposeCoverText(expose, key, fallback);
        checkText(text, configuredLayout(id, COVER_BLOCK_LAYOUTS[id]), id, label, size);
      }
    }
    for (const block of getDocumentBlocks(expose, page)) {
      if (isDocumentDataBlock(block)) {
        const data = resolveDocumentBlock(block, sources);
        if (data.warning) warn(`${data.label}: ${data.warning}`, block.id);
        if (data.lines) checkText([data.label, ...data.lines].join("\n"), block.layout, block.id, data.label, 9);
        else checkLayout(block.layout, block.id, data.label);
      } else if (isDocumentTextBlock(block)) {
        checkText(block.text, block.layout, block.id, "Textfeld", 9);
        if (!block.text?.trim()) warn("Textfeld ist leer.", block.id);
      } else {
        checkLayout(block.layout, block.id, "Objekt");
        if (block.type === "image" && !availableImages.has(String(block.imageId))) warn("Projektbild fehlt oder ist veraltet.", block.id);
        if (block.type === "logo" && !branding?.logoDataUrl) warn("Unternehmenslogo fehlt.", block.id);
        if (block.type === "qr" && !block.qrDataUrl) warn("Projekt-QR-Code fehlt.", block.id);
      }
    }
  }
  return warnings;
}
