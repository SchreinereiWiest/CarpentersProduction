import { useEffect, useState } from "react";

export function useFindingMarkerInteractions(svgRef, markers, enabled, onOpen) {
  const [hovered, setHovered] = useState(null);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !enabled) return;
    let down;
    const nearest = event => {
      const touch = (event.pointerType || down?.pointerType) === "touch";
      let distance = touch ? 22 : 11;
      let hit = null;
      for (const node of svg.querySelectorAll("[data-preflight-marker]")) {
        const matrix = node.getScreenCTM?.();
        if (!matrix) continue;
        const { x, y, x2, y2 } = JSON.parse(node.dataset.segment);
        const first = new DOMPoint(x, y).matrixTransform(matrix);
        const last = new DOMPoint(x2, y2).matrixTransform(matrix);
        const dx = last.x - first.x;
        const dy = last.y - first.y;
        const length = dx * dx + dy * dy;
        const ratio = length ? Math.max(0, Math.min(1, ((event.clientX - first.x) * dx + (event.clientY - first.y) * dy) / length)) : 0;
        const offset = Math.hypot(event.clientX - first.x - dx * ratio, event.clientY - first.y - dy * ratio);
        if (offset > distance) continue;
        distance = offset;
        hit = node;
      }
      return hit;
    };
    const leave = () => setHovered(null);
    const move = event => {
      if (!event.buttons) setHovered(nearest(event)?.id ?? null);
    };
    const start = event => { down = event; };
    const click = event => {
      // The SVG hit test shares the click with the drawing. Its original target still gets
      // pointer capture, selection, double-click and context-menu events.
      if (event.detail !== 1 || event.button !== 0 ||
          (down && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > 5)) return;
      const marker = nearest(event);
      if (marker) onOpen(Number(marker.dataset.preflightMarker), marker);
    };
    svg.addEventListener("pointermove", move);
    svg.addEventListener("pointerleave", leave);
    svg.addEventListener("pointerdown", start, true);
    svg.addEventListener("click", click, true);
    return () => {
      svg.removeEventListener("pointermove", move);
      svg.removeEventListener("pointerleave", leave);
      svg.removeEventListener("pointerdown", start, true);
      svg.removeEventListener("click", click, true);
    };
  }, [enabled, markers, onOpen, svgRef]);
  return enabled ? hovered : null;
}
