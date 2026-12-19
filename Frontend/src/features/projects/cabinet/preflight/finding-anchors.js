import { flattenLeafFronts } from "@Engine/cabinet/sektions/front/frontGaps.js";
import { getLegraboxInsetFronts } from "@Engine/cabinet/sektions/front/frontAttachments.js";
import { flattenTree } from "@Engine/shared/tree.js";

const stringId = value => String(value);
const finite = value => value != null && value !== "" && Number.isFinite(Number(value));
const center = shape => shape && [shape.x, shape.y, shape.width, shape.height].every(finite)
  && Number(shape.width) > 0 && Number(shape.height) > 0
  ? { x: Number(shape.x) + Number(shape.width) / 2, y: Number(shape.y) + Number(shape.height) / 2 }
  : null;

function visualAnchor(finding, cabinet, fronts, sections, placements) {
  const { object, anchor, ruleId } = finding;
  if (object.pageId != null && stringId(object.pageId) !== stringId(placements[cabinet.id]?.pageId)) return null;
  if (object.relatedCabinetId != null &&
      (placements[object.relatedCabinetId]?.pageId !== placements[cabinet.id]?.pageId ||
        !placements[object.relatedCabinetId])) return null;
  if (anchor && [anchor.x, anchor.y].every(Number.isFinite)) return anchor;
  if (ruleId === "PART-07") return null;
  if (object.frontId != null) return center(fronts.get(stringId(object.frontId)));
  if (object.sectionId != null) return center(sections.get(stringId(object.sectionId)));
  // A part reference alone cannot identify a side, panel or physical instance in the drawing.
  if (ruleId === "CAB-01" && finite(cabinet.width) && finite(cabinet.height) &&
      Number(cabinet.width) > 0 && Number(cabinet.height) > 0) {
    return { x: 0, y: Number(cabinet.height) / 2 };
  }
  return null;
}

export function resolveFindingMarkers(findings, cabinets, placements, cncConfig) {
  const markers = new Map();
  const markerByFinding = new Map();
  const models = new Map(cabinets.map(cabinet => [stringId(cabinet.id), cabinet]));
  const geometry = new Map();
  const locations = new Map();

  findings.forEach((finding, index) => {
    const cabinet = models.get(stringId(finding.object.cabinetId));
    if (!cabinet) return;
    if (!geometry.has(cabinet.id)) {
      geometry.set(cabinet.id, {
        fronts: new Map([...flattenLeafFronts(cabinet.fronts), ...getLegraboxInsetFronts(cabinet, cncConfig)]
          .filter(front => !front.isRemoved).map(front => [stringId(front.id), front])),
        sections: new Map(flattenTree(cabinet.sections ?? []).map(section => [stringId(section.id), section]))
      });
    }
    const { fronts, sections } = geometry.get(cabinet.id);
    const anchor = visualAnchor(finding, cabinet, fronts, sections, placements);
    if (!anchor) return;
    const { x, y, x2 = x, y2 = y } = anchor;
    const key = JSON.stringify([cabinet.id, ...[x, y, x2, y2].map(value => value.toFixed(5))]);
    if (!locations.has(key)) {
      const cluster = { key: index, cabinetId: cabinet.id, x, y, x2, y2, entries: [] };
      locations.set(key, cluster);
      if (!markers.has(cabinet.id)) markers.set(cabinet.id, []);
      markers.get(cabinet.id).push(cluster);
    }
    const cluster = locations.get(key);
    cluster.entries.push({ finding, index });
    markerByFinding.set(index, cluster);
  });
  return { markers, markerByFinding };
}
