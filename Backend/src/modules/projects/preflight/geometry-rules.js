import { asNumber, DEFAULT_JOINT_GAP, overridesFor } from "./profile.js";
import {
  FRONT_AXES, GEOMETRY_EPSILON, intersection, touchingCabinets, workspaceCabinets
} from "./workspace-geometry.js";

const sideLabel = { left: "links", right: "rechts", top: "oben", bottom: "unten" };

function frontRect(front) {
  const [x, y, width, height] = [front.x, front.y, front.width, front.height].map(asNumber);
  if ([x, y, width, height].some(value => value === null)) return null;
  return { x, y, width, height, right: x + width, bottom: y + height };
}

function checkGap(ctx, object, label, expected, actual, ruleId, anchor, severity = "error") {
  ctx.measure("Fronten", ruleId, object, label, expected, actual,
    "Frontposition und Fugenmaß im Korpus-Editor abgleichen.", severity, { anchor });
}

function transverse(rect, axis) {
  return [rect[axis.crossStart], rect[axis.crossEnd]];
}

// Coordinates are local to the cabinet named by the finding.
function gapAnchor(axis, position, spans, offset = 0) {
  const [start, end] = spans.reduce((longest, span) => span[1] - span[0] > longest[1] - longest[0] ? span : longest);
  return axis.start === "x"
    ? { x: position, y: start - offset, x2: position, y2: end - offset }
    : { x: start - offset, y: position, x2: end - offset, y2: position };
}

function uncoveredSpans(spans, covered) {
  const sorted = [...covered].sort((a, b) => a[0] - b[0]);
  return spans.flatMap(([start, end]) => {
    const remaining = [];
    for (const [from, to] of sorted) {
      if (from >= end) break;
      if (to <= start) continue;
      if (from - start > GEOMETRY_EPSILON) remaining.push([start, from]);
      start = to;
    }
    if (end - start > GEOMETRY_EPSILON) remaining.push([start, end]);
    return remaining;
  });
}

function frontEdges(ctx, exterior, removedFields) {
  const checkGaps = !ctx.profile.disabled.includes("frontGaps");
  const edges = [];
  for (const axis of FRONT_AXES) {
    for (const rect of exterior) {
      const span = transverse(rect, axis);
      for (const side of [axis.first, axis.last]) {
        const before = side === axis.first;
        const candidates = [...exterior, ...removedFields].flatMap(other => {
          if (other === rect) return [];
          const distance = before ? rect[axis.start] - other[axis.end] : other[axis.start] - rect[axis.end];
          const shared = intersection(span, transverse(other, axis));
          return shared && distance >= -GEOMETRY_EPSILON ? [{ other, distance, shared }] : [];
        }).sort((a, b) => a.distance - b.distance);
        const boundaries = [...span, ...candidates.flatMap(item => item.shared)].sort((a, b) => a - b);
        const exposed = [];
        const adjacent = new Map();
        for (let i = 1; i < boundaries.length; i++) {
          const start = boundaries[i - 1];
          const end = boundaries[i];
          if (end - start <= GEOMETRY_EPSILON) continue;
          const midpoint = (start + end) / 2;
          const closest = candidates.find(({ shared }) => shared[0] < midpoint && shared[1] > midpoint);
          if (!closest) exposed.push([start, end]);
          else if (!closest.other.removed) {
            if (!adjacent.has(closest.other)) adjacent.set(closest.other, { distance: closest.distance, spans: [] });
            adjacent.get(closest.other).spans.push([start, end]);
          }
        }
        if (exposed.length) edges.push({ rect, side, axis, spans: exposed, before });
        if (before || !checkGaps) continue;
        for (const [other, { distance, spans }] of adjacent) {
          const expected = rect.gapOverride ?? other.gapOverride ?? ctx.profile.innerGap;
          const anchor = gapAnchor(axis, rect[axis.end] + distance / 2, spans);
          checkGap(ctx, { ...rect.ref, relatedFrontId: other.ref.frontId }, `${axis.label} Zwischenfuge`, expected, distance, "FRONT-04", anchor);
          if (rect.gapOverride != null && other.gapOverride != null && rect.gapOverride !== other.gapOverride) {
            checkGap(ctx, { ...other.ref, relatedFrontId: rect.ref.frontId }, `${axis.label} Zwischenfuge`, other.gapOverride, distance, "FRONT-04", anchor);
          }
        }
      }
    }
  }
  return edges;
}

export function checkFrontGeometry(ctx, cabinet, fronts) {
  const object = { cabinetId: cabinet.id, cabinetName: cabinet.name };
  const rects = [];
  const width = asNumber(cabinet.width);
  const height = asNumber(cabinet.height);
  const removedFields = [];
  for (const front of fronts) {
    const ref = { ...object, frontId: front.id, frontName: front.name };
    const rect = frontRect(front);
    if (front.isRemoved) {
      if (rect) removedFields.push({ ...rect, removed: true });
      continue;
    }
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      ctx.add("Fronten", "FRONT-01", rect ? "error" : "notCheckable", ref, "Frontgeometrie ungültig",
        "Positive Maße und gespeicherte Position in mm", { x: front.x, y: front.y, width: front.width, height: front.height },
        "Frontmaße und Position im Editor korrigieren.", { blocking: true });
      continue;
    }
    const exceptions = overridesFor(ctx.profile, ref);
    const outerOverride = Object.assign({}, ...exceptions.map(item => item.outerGaps));
    const outer = { ...ctx.profile.outerGaps, ...outerOverride };
    const gapOverride = exceptions.findLast(item => item.innerGap != null)?.innerGap;
    rects.push({ ...rect, ref, outer, outerOverride, gapOverride, inset: front.isLegraboxInset || front.attachment?.type === "insetDrawer" });
    if (width > 0 && height > 0) {
      const tolerance = ctx.profile.tolerance;
      if (rect.x < Math.min(0, outer.left) - tolerance || rect.right > width - Math.min(0, outer.right) + tolerance ||
          rect.y < Math.min(0, outer.top) - tolerance || rect.bottom > height - Math.min(0, outer.bottom) + tolerance) {
        ctx.add("Fronten", "FRONT-02", "error", ref, "Front außerhalb der vorgesehenen Grenzen",
          { width, height, ...outer }, rect, "Front in die Korpusgrenzen oder den begründeten Überstand verschieben.");
      }
    }
  }

  // Innenfronten können hinter der äußeren Front liegen und gehören nicht zu deren Fugenraster.
  const exterior = rects.filter(rect => !rect.inset);
  for (let i = 0; i < exterior.length; i++) {
    for (const other of exterior.slice(i + 1)) {
      const rect = exterior[i];
      const overlapX = intersection([rect.x, rect.right], [other.x, other.right]);
      const overlapY = intersection([rect.y, rect.bottom], [other.y, other.bottom]);
      if (overlapX && overlapY) {
        ctx.add("Fronten", "FRONT-03", "error", { ...rect.ref, relatedFrontId: other.ref.frontId },
          "Fronten überlappen", "Keine Überlappung", other.ref.frontId, "Position oder Abmessungen einer Front korrigieren.",
          { anchor: { x: (overlapX[0] + overlapX[1]) / 2, y: (overlapY[0] + overlapY[1]) / 2 } });
      }
    }
  }
  return frontEdges(ctx, exterior, removedFields);
}

export function checkWorkspace(ctx, cabinets, workspace, edgesByCabinet) {
  const checkGaps = !ctx.profile.disabled.includes("frontGaps");
  const checkAlignment = !ctx.profile.disabled.includes("workspace");
  if (!checkGaps && !checkAlignment) return;
  const instances = workspaceCabinets(cabinets, workspace).map(item => ({
    ...item,
    edges: (edgesByCabinet.get(item.cabinet.id) ?? []).map(edge => {
      const { crossStart } = edge.axis;
      const offset = item.position?.[crossStart] ?? 0;
      return { ...edge, ref: { ...edge.rect.ref, cabinetId: item.id },
        spans: edge.spans.map(([start, end]) => [start + offset, end + offset]), covered: [] };
    })
  }));
  const jointGap = ctx.profile.jointGap ?? DEFAULT_JOINT_GAP;
  for (const { first, second, axis, span } of touchingCabinets(instances)) {
    const outgoing = first.edges.filter(edge => edge.side === axis.last);
    const incoming = second.edges.filter(edge => edge.side === axis.first);
    for (const edge of outgoing) {
      for (const other of incoming) {
        const shared = edge.spans.flatMap(a => other.spans.map(b => {
          const common = intersection(a, b);
          return common && intersection(common, span);
        }).filter(Boolean));
        if (!shared.length) continue;
        edge.covered.push(...shared);
        other.covered.push(...shared);
        const ref = { ...edge.ref, pageId: first.position.page, relatedCabinetId: other.ref.cabinetId, relatedFrontId: other.ref.frontId };
        const distance = second.position[axis.start] + other.rect[axis.start] -
          (first.position[axis.start] + edge.rect[axis.end]);
        const overrideA = edge.rect.outerOverride[axis.last];
        const overrideB = other.rect.outerOverride[axis.first];
        const expected = (overrideA ?? jointGap / 2) + (overrideB ?? jointGap / 2);
        const anchor = gapAnchor(axis, edge.rect[axis.end] + distance / 2, shared, first.position[axis.crossStart]);
        if (distance < -GEOMETRY_EPSILON) {
          ctx.add("Fronten", "FRONT-08", "error", ref, "Fronten am Korpusstoß überlappen", expected, distance,
            "Korpusposition und Frontüberstände in der gemeinsamen Ansicht prüfen.", { anchor, unit: "mm" });
        } else if (checkGaps) {
          checkGap(ctx, ref, "Gesamtfuge am Korpusstoß", expected, distance, "FRONT-06", anchor);
        }
        const [startA, endA] = transverse(edge.rect, axis);
        const [startB, endB] = transverse(other.rect, axis);
        // Unterschiedliche Frontaufteilungen behalten ihre eigene Linienführung.
        if (checkAlignment && Math.abs((endA - startA) - (endB - startB)) <= ctx.profile.tolerance) {
          const offset = Math.abs(first.position[axis.crossStart] + startA - second.position[axis.crossStart] - startB);
          checkGap(ctx, ref, axis.start === "x" ? "Höhenversatz an gemeinsamer Frontlinie" : "Seitenversatz an gemeinsamer Frontlinie",
            0, offset, "FRONT-07", anchor, "warning");
        }
      }
    }
  }
  if (!checkGaps) return;
  for (const { cabinet, edges, position } of instances) {
    for (const { rect, side, axis, ref, spans, covered, before } of edges) {
      const uncovered = uncoveredSpans(spans, covered);
      if (!uncovered.length) continue;
      const limit = asNumber(cabinet[axis.dimension]);
      const distance = before ? rect[axis.start] : limit == null ? null : limit - rect[axis.end];
      const anchor = gapAnchor(axis, rect[before ? axis.start : axis.end] + (before ? -1 : 1) * (distance ?? 0) / 2,
        uncovered, position?.[axis.crossStart]);
      checkGap(ctx, { ...ref, pageId: position?.page }, `Außenfuge ${sideLabel[side]}`, rect.outer[side], distance, "FRONT-05", anchor);
    }
  }
}
