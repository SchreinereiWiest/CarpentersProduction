import { asNumber } from "./profile.js";

export const GEOMETRY_EPSILON = 1e-8;
export const CONTACT_TOLERANCE = 0.1;
export const FRONT_AXES = [
  { start: "x", end: "right", crossStart: "y", crossEnd: "bottom", first: "left", last: "right", dimension: "width", label: "Horizontale" },
  { start: "y", end: "bottom", crossStart: "x", crossEnd: "right", first: "top", last: "bottom", dimension: "height", label: "Vertikale" }
];

export function intersection(a, b) {
  const start = Math.max(a[0], b[0]);
  const end = Math.min(a[1], b[1]);
  return end - start > GEOMETRY_EPSILON ? [start, end] : null;
}

export function coversInterval([start, end], spans) {
  let covered = start;
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    if (from > covered + GEOMETRY_EPSILON) return false;
    covered = Math.max(covered, to);
    if (covered >= end - GEOMETRY_EPSILON) return true;
  }
  return false;
}

export function workspaceCabinets(cabinets, workspace) {
  const placements = workspace?.placements ?? {};
  const legacy = (asNumber(workspace?.version) ?? 1) < 2;
  return cabinets.flatMap(cabinet => {
    const width = asNumber(cabinet.width);
    const height = asNumber(cabinet.height);
    return [...new Set([cabinet.id, ...(cabinet.variantInstanceIds ?? [])])].map(id => {
      const entry = placements[id];
      const x = asNumber(entry?.x);
      const y = asNumber(entry?.y);
      if (!entry?.pageId || x === null || y === null || !(width > 0) || !(height > 0)) {
        return { id, cabinet, position: null };
      }
      // Der Editor speichert den Korpusfuß in einer nach oben gerichteten Y-Achse.
      const top = (legacy ? y : -y) - height;
      return { id, cabinet, position: { page: entry.pageId, x, right: x + width, y: top, bottom: top + height } };
    });
  });
}

export function* touchingCabinets(instances) {
  const placed = instances.filter(item => item.position);
  for (const first of placed) {
    for (const second of placed) {
      if (first === second || first.position.page !== second.position.page) continue;
      for (const axis of FRONT_AXES) {
        const seam = second.position[axis.start] - first.position[axis.end];
        if (Math.abs(seam) > CONTACT_TOLERANCE + GEOMETRY_EPSILON) continue;
        const span = intersection(
          [first.position[axis.crossStart], first.position[axis.crossEnd]],
          [second.position[axis.crossStart], second.position[axis.crossEnd]]
        );
        if (span) yield { first, second, axis, seam, span };
      }
    }
  }
}
