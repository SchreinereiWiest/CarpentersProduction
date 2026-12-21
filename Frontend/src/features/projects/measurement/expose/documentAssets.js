import { getDocumentBlocks } from "@EngineBrowser/project-pdf/documentBlocks.js";
import { getDocumentVisualSource, isDocumentView } from "@EngineBrowser/project-pdf/documentPages.js";
import { createMeasurementViewSvg } from "@EngineBrowser/project-pdf/measurementViewSvgRenderer.js";

export function buildMeasurementDocumentAssets({ views, objects, planPages, dxfLayers, labelOffset }) {
  const relevantViewIds = new Set(objects.filter(object => object.points?.length).map(object => String(object.viewId)));
  return views.filter(isDocumentView).map((view, index) => {
    const planPage = planPages[view.id];
    const dxf = dxfLayers[view.id];
    const missingSource = Boolean((view.planFileId || view.imageFileId) && !planPage ||
      view.dxfFileId && !dxf?.shapes?.length);
    const hasGeometry = Boolean(planPage || dxf?.shapes?.length || relevantViewIds.has(String(view.id)));
    const drawing = hasGeometry ? createMeasurementViewSvg({
      view, objects, planPage, dxf, measurementLabelOffsetY: labelOffset, drawPlaceholder: false
    }) : null;
    return {
      id: view.id,
      viewLabel: view.label,
      label: view.type === "floor" ? "Grundriss" : `Ansicht ${index + 1}`,
      placeholderIcon: view.type === "floor" ? "floor" : "side",
      missingSource: missingSource || !hasGeometry,
      width: drawing?.width,
      height: drawing?.height,
      format: "SVG",
      dataUrl: drawing ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawing.svg)}` : undefined
    };
  });
}

export function getDocumentAssetUsage({ expose, printPages }) {
  const images = new Set();
  const views = new Set();
  for (const page of printPages) {
    if (page.kind === "visual") {
      const blocks = page.templateId === "gallery" ? ["image", "image2"] : ["image"];
      for (const blockId of blocks) {
        const { kind, id } = getDocumentVisualSource(expose, page, blockId);
        if (id != null) (kind === "view" ? views : images).add(String(id));
      }
    }
    for (const block of getDocumentBlocks(expose, page)) {
      if (block.type === "image" && block.imageId) images.add(String(block.imageId));
      if (block.type === "front" && block.sourceRef?.kind === "view" && block.sourceRef.id) views.add(String(block.sourceRef.id));
    }
  }
  return { images, views };
}
