import { asNumber, overridesFor } from "./profile.js";

const overlap = (aStart, aEnd, bStart, bEnd) => Math.min(aEnd, bEnd) - Math.max(aStart, bStart);
const axes = [
  { start: "x", end: "right", crossStart: "y", crossEnd: "bottom", first: "left", last: "right", dimension: "width", label: "Horizontal" },
  { start: "y", end: "bottom", crossStart: "x", crossEnd: "right", first: "top", last: "bottom", dimension: "height", label: "Vertikal" }
];

function frontRect(front) {
  const [x, y, width, height] = [front.x, front.y, front.width, front.height].map(asNumber);
  if ([x, y, width, height].some(value => value === null)) return null;
  return { x, y, width, height, right: x + width, bottom: y + height };
}

function checkGap(ctx, object, label, expected, actual, ruleId, severity = "error") {
  ctx.measure("Fronten", ruleId, object, label, expected, actual,
    "Frontposition und Fugenmaß im Korpus-Editor abgleichen.", severity);
}

export function checkFrontGeometry(ctx, cabinet, fronts) {
  const object = { cabinetId: cabinet.id, cabinetName: cabinet.name };
  const rects = [];
  const width = asNumber(cabinet.width);
  const height = asNumber(cabinet.height);
  for (const front of fronts) {
    const ref = { ...object, frontId: front.id, frontName: front.name };
    if (front.isRemoved) continue;
    const rect = frontRect(front);
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      ctx.add("Fronten", "FRONT-01", rect ? "error" : "notCheckable", ref, "Frontgeometrie ungültig",
        "Positive Maße und gespeicherte Position in mm", { x: front.x, y: front.y, width: front.width, height: front.height },
        "Frontmaße und Position im Editor korrigieren.", { blocking: true });
      continue;
    }
    const exceptions = overridesFor(ctx.profile, ref);
    const outer = Object.assign({}, ctx.profile.outerGaps, ...exceptions.map(item => item.outerGaps));
    const gap = exceptions.findLast(item => item.innerGap != null)?.innerGap ?? ctx.profile.innerGap;
    rects.push({ ...rect, ref, outer, gap, inset: front.isLegraboxInset || front.attachment?.type === "insetDrawer" });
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
  const removedFields = fronts.filter(front => front.isRemoved).map(frontRect).filter(Boolean);
  for (let i = 0; i < exterior.length; i++) {
    for (const other of exterior.slice(i + 1)) {
      const rect = exterior[i];
      if (overlap(rect.x, rect.right, other.x, other.right) > 1e-8 &&
          overlap(rect.y, rect.bottom, other.y, other.bottom) > 1e-8) {
        ctx.add("Fronten", "FRONT-03", "error", { ...rect.ref, relatedFrontId: other.ref.frontId },
          "Fronten überlappen", "Keine Überlappung", other.ref.frontId, "Position oder Abmessungen einer Front korrigieren.");
      }
    }
  }

  if (ctx.profile.disabled.includes("frontGaps") || !exterior.length) return exterior;
  for (const axis of axes) {
    for (const rect of exterior) {
      const neighbors = exterior.filter(other => other !== rect &&
        overlap(rect[axis.crossStart], rect[axis.crossEnd], other[axis.crossStart], other[axis.crossEnd]) > 1e-8);
      for (const direction of [axis.first, axis.last]) {
        const before = direction === axis.first;
        const candidates = neighbors.filter(other => before
          ? other[axis.start] < rect[axis.start] && other[axis.end] <= rect[axis.start] + 1e-8
          : other[axis.start] >= rect[axis.end] - 1e-8);
        // Prüfe jede unmittelbare Nachbarschaft, auch bei T-förmigen Aufteilungen.
        const sorted = candidates.sort((a, b) => before ? b[axis.end] - a[axis.end] : a[axis.start] - b[axis.start]);
        const boundaries = [rect[axis.crossStart], rect[axis.crossEnd], ...sorted.flatMap(other => [
          Math.max(rect[axis.crossStart], other[axis.crossStart]), Math.min(rect[axis.crossEnd], other[axis.crossEnd])
        ])].sort((a, b) => a - b);
        const adjacent = new Set();
        for (let i = 1; i < boundaries.length; i++) {
          if (boundaries[i] - boundaries[i - 1] <= 1e-8) continue;
          const midpoint = (boundaries[i] + boundaries[i - 1]) / 2;
          const closest = sorted.find(other => other[axis.crossStart] < midpoint && other[axis.crossEnd] > midpoint);
          adjacent.add(closest ?? null);
        }
        // Fehlende / absichtlich entfernte Felder bilden keine Außenkante.
        const hasLayoutField = removedFields.some(field =>
          overlap(rect[axis.crossStart], rect[axis.crossEnd], field[axis.crossStart], field[axis.crossEnd]) > 1e-8 &&
          (before ? field[axis.end] <= rect[axis.start] : field[axis.start] >= rect[axis.end])
        );
        if (adjacent.size === 1 && adjacent.has(null) && !hasLayoutField) {
          const limit = axis.dimension === "width" ? width : height;
          const actual = before ? rect[axis.start] : limit == null ? null : limit - rect[axis.end];
          checkGap(ctx, rect.ref, `Außenfuge ${{left: "links", right: "rechts", top: "oben", bottom: "unten"}[direction]}`,
            rect.outer[direction], actual, "FRONT-05");
        }
        if (before) continue;
        for (const other of adjacent) {
          if (!other) continue;
          const separated = removedFields.some(field =>
            field[axis.start] >= rect[axis.end] && field[axis.end] <= other[axis.start] &&
            Math.min(rect[axis.crossEnd], other[axis.crossEnd], field[axis.crossEnd]) -
              Math.max(rect[axis.crossStart], other[axis.crossStart], field[axis.crossStart]) > 1e-8
          );
          if (separated) continue;
          const ref = { ...rect.ref, relatedFrontId: other.ref.frontId };
          const expected = rect.gap !== ctx.profile.innerGap ? rect.gap : other.gap;
          const actual = other[axis.start] - rect[axis.end];
          checkGap(ctx, ref, `${axis.label}e Zwischenfuge`, expected, actual, "FRONT-04");
          if (rect.gap !== other.gap && rect.gap !== ctx.profile.innerGap && other.gap !== ctx.profile.innerGap) {
            checkGap(ctx, { ...other.ref, relatedFrontId: rect.ref.frontId }, `${axis.label}e Zwischenfuge`, other.gap, actual, "FRONT-04");
          }
        }
      }
    }
  }
  return exterior;
}

export function checkWorkspace(ctx, cabinets, workspace, exteriorByCabinet) {
  if (ctx.profile.disabled.includes("workspace") || cabinsWithFronts(exteriorByCabinet) < 2) return;
  const placement = cabinet => {
    const entry = workspace?.placements?.[cabinet.id];
    const x = asNumber(entry?.x);
    const y = asNumber(entry?.y);
    const width = asNumber(cabinet.width);
    const height = asNumber(cabinet.height);
    if (!entry?.pageId || [x, y, width, height].includes(null)) return null;
    // Workspace v2 platziert in einer nach oben gerichteten Y-Achse, Fronten messen ab Korpusoberkante.
    const bottom = (asNumber(workspace?.version) ?? 1) >= 2 ? y : -y;
    return { page: entry.pageId, left: x, right: x + width, top: bottom + height, bottom };
  };
  const placed = cabinets.flatMap(cabinet => {
    const position = placement(cabinet);
    return position && exteriorByCabinet.get(cabinet.id)?.length ? [{ cabinet, position }] : [];
  });
  if (placed.length < 2) return;
  for (const left of placed) {
    for (const right of placed) {
      if (left === right || left.position.page !== right.position.page) continue;
      const seam = right.position.left - left.position.right;
      if (Math.abs(seam) > ctx.profile.tolerance ||
          overlap(left.position.bottom, left.position.top, right.position.bottom, right.position.top) <= 0) continue;
      const leftFronts = exteriorByCabinet.get(left.cabinet.id).filter(rect =>
        rect.right >= left.cabinet.width - Math.max(0, rect.outer.right) - ctx.profile.tolerance);
      const rightFronts = exteriorByCabinet.get(right.cabinet.id).filter(rect =>
        rect.x <= Math.max(0, rect.outer.left) + ctx.profile.tolerance);
      for (const front of leftFronts) {
        for (const neighbor of rightFronts) {
          const top = left.position.top - front.y;
          const nextTop = right.position.top - neighbor.y;
          if (overlap(top - front.height, top, nextTop - neighbor.height, nextTop) <= 0) continue;
          const spacing = seam + (left.cabinet.width - front.right) + neighbor.x;
          checkGap(ctx, { ...front.ref, relatedCabinetId: right.cabinet.id, relatedFrontId: neighbor.ref.frontId },
            "Frontabstand am Korpusstoß", front.outer.right + neighbor.outer.left, spacing, "FRONT-06", "warning");
          // Unterscheidbare Frontaufteilungen bleiben zulässig. Eine Frontlinie ist nur
          // eindeutig zuordenbar, wenn die anstoßenden Fronten gleich hoch sind.
          if (Math.abs(front.height - neighbor.height) <= ctx.profile.tolerance) {
            checkGap(ctx, { ...front.ref, relatedCabinetId: right.cabinet.id, relatedFrontId: neighbor.ref.frontId },
              "Höhenversatz an gemeinsamer Frontlinie", 0, Math.abs(top - nextTop), "FRONT-07", "warning");
          }
        }
      }
    }
  }
}

const cabinsWithFronts = exteriorByCabinet => [...exteriorByCabinet.values()].filter(fronts => fronts.length).length;
