import { useEffect, useRef, useState } from "react";

const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));

export function usePageWorkspace(pageId) {
  const [pageZoom, setPageZoom] = useState(1);
  const [workspaceSize, setWorkspaceSize] = useState({ width: 900, height: 620 });
  const workspaceRef = useRef(null);

  useEffect(() => {
    const element = workspaceRef.current;
    if (!element) return undefined;
    const updateSize = () => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (width > 0 && height > 0) setWorkspaceSize({ width, height });
    };
    updateSize();
    if (typeof globalThis.ResizeObserver === "function") {
      const observer = new globalThis.ResizeObserver(updateSize);
      observer.observe(element);
      return () => observer.disconnect();
    }
    globalThis.addEventListener?.("resize", updateSize);
    return () => globalThis.removeEventListener?.("resize", updateSize);
  }, [pageId]);

  useEffect(() => {
    const element = workspaceRef.current;
    if (!element || !pageId) return undefined;
    const zoomWithWheel = (event) => {
      const mouseWheelStep = event.deltaMode !== 0 || Math.abs(event.wheelDeltaY ?? 0) >= 100;
      const mostlyVerticalLargeStep = Math.abs(event.deltaY) >= 50 && Math.abs(event.deltaX) < 10;
      const shouldZoom = event.ctrlKey || event.metaKey || mouseWheelStep || mostlyVerticalLargeStep;
      if (!shouldZoom) return;
      event.preventDefault();
      event.stopPropagation();
      const direction = event.deltaY > 0 ? -1 : 1;
      setPageZoom((current) => clamp(current + direction * 0.1, 0.25, 2.5));
    };
    element.addEventListener("wheel", zoomWithWheel, { passive: false });
    return () => element.removeEventListener("wheel", zoomWithWheel);
  }, [pageId]);

  return { workspaceRef, workspaceSize, pageZoom, setPageZoom };
}
