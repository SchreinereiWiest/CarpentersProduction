import { useRef } from "react";

const GRID_STEP_MM = 5;
const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));

function findSnapDelta(anchors, targets, tolerance) {
  let best = null;
  anchors.forEach((anchor) => {
    targets.forEach((target) => {
      const delta = target - anchor;
      if (Math.abs(delta) <= tolerance && (!best || Math.abs(delta) < Math.abs(best.delta))) {
        best = { delta, target };
      }
    });
  });
  return best;
}

function snapBlockLayout({
  layout,
  mode,
  page,
  otherLayouts,
  tolerance,
  disabled
}) {
  const next = { ...layout };
  if (disabled) return { layout: next, guides: null };
  const xTargets = [12, page.width / 2, page.width - 12];
  const yTargets = [12, page.height / 2, page.height - 12];
  otherLayouts.forEach((item) => {
    xTargets.push(item.x, item.x + item.width / 2, item.x + item.width);
    yTargets.push(item.y, item.y + item.height / 2, item.y + item.height);
  });

  const gridX = Math.round(next.x / GRID_STEP_MM) * GRID_STEP_MM;
  const gridY = Math.round(next.y / GRID_STEP_MM) * GRID_STEP_MM;
  xTargets.push(gridX);
  yTargets.push(gridY);
  let xSnap;
  let ySnap;

  if (mode === "resize") {
    const right = next.x + next.width;
    const bottom = next.y + next.height;
    const gridRight = Math.round(right / GRID_STEP_MM) * GRID_STEP_MM;
    const gridBottom = Math.round(bottom / GRID_STEP_MM) * GRID_STEP_MM;
    xSnap = findSnapDelta([right], [...xTargets, gridRight], tolerance);
    ySnap = findSnapDelta([bottom], [...yTargets, gridBottom], tolerance);
    if (xSnap) next.width += xSnap.delta;
    if (ySnap) next.height += ySnap.delta;
  } else {
    xSnap = findSnapDelta(
      [next.x, next.x + next.width / 2, next.x + next.width],
      xTargets,
      tolerance
    );
    ySnap = findSnapDelta(
      [next.y, next.y + next.height / 2, next.y + next.height],
      yTargets,
      tolerance
    );
    if (xSnap) next.x += xSnap.delta;
    if (ySnap) next.y += ySnap.delta;
  }

  next.width = Math.max(8, next.width);
  next.height = Math.max(6, next.height);
  next.x = clamp(next.x, 0, page.width - next.width);
  next.y = clamp(next.y, 0, page.height - next.height);
  return {
    layout: next,
    guides: {
      x: xSnap?.target ?? null,
      y: ySnap?.target ?? null
    }
  };
}

export function EditableBlock({
  page,
  block,
  layout,
  allLayouts,
  selected,
  readOnly,
  snapTolerance,
  pageRef,
  onSelect,
  onLayoutChange,
  onGuidesChange,
  children
}) {
  const interaction = useRef(null);

  const begin = (event, mode) => {
    onSelect(block.id);
    if (readOnly || event.button !== 0) return;
    if (event.target.closest("[data-expose-field]") && mode !== "resize") return;
    event.currentTarget.focus({ preventScroll: true });
    event.preventDefault();
    event.stopPropagation();
    interaction.current = {
      mode,
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      layout,
      captureTarget: event.currentTarget
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const move = (event) => {
    const current = interaction.current;
    if (!current || current.pointerId !== event.pointerId || !pageRef.current) return;
    event.preventDefault();
    const bounds = pageRef.current.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const dx = (event.clientX - current.clientX) * page.width / bounds.width;
    const dy = (event.clientY - current.clientY) * page.height / bounds.height;
    const proposed = current.mode === "resize"
      ? {
          ...current.layout,
          width: Math.max(8, current.layout.width + dx),
          height: Math.max(6, current.layout.height + dy)
        }
      : {
          ...current.layout,
          x: current.layout.x + dx,
          y: current.layout.y + dy
        };
    const snapped = snapBlockLayout({
      layout: proposed,
      mode: current.mode,
      page,
      otherLayouts: allLayouts.filter((entry) => entry.id !== block.id),
      tolerance: snapTolerance,
      disabled: event.altKey || snapTolerance <= 0
    });
    onLayoutChange(snapped.layout);
    onGuidesChange(snapped.guides);
  };

  const finish = (event) => {
    const current = interaction.current;
    if (current?.pointerId !== event.pointerId) return;
    interaction.current = null;
    onGuidesChange(null);
    current.captureTarget?.releasePointerCapture?.(event.pointerId);
  };

  return (
    <div
      className={`absolute overflow-hidden ${selected ? "z-30 ring-2 ring-[#62b5e8] ring-offset-1 ring-offset-transparent" : readOnly ? "z-10" : "z-10 hover:ring-1 hover:ring-[#62b5e8]/60"} ${readOnly ? "" : "touch-none cursor-move"}`}
      style={{
        left: `${layout.x / page.width * 100}%`,
        top: `${layout.y / page.height * 100}%`,
        width: `${layout.width / page.width * 100}%`,
        height: `${layout.height / page.height * 100}%`
      }}
      onPointerDown={(event) => begin(event, "move")}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={finish}
      onClick={(event) => {
        if (!readOnly) {
          event.stopPropagation();
          onSelect(block.id);
        }
      }}
      onKeyDown={(event) => {
        if (readOnly || event.target !== event.currentTarget || !["Enter", " "].includes(event.key)) return;
        event.preventDefault();
        onSelect(block.id);
      }}
      role="button"
      tabIndex={readOnly ? undefined : 0}
      aria-label={`${block.label} auswählen`}
    >
      {children}
      {selected && !readOnly && (
        <button
          type="button"
          className="absolute bottom-0 right-0 z-40 flex size-4 cursor-nwse-resize items-center justify-center rounded-tl bg-[#62b5e8] text-[8px] font-bold text-[#0d1820]"
          onPointerDown={(event) => begin(event, "resize")}
          aria-label={`${block.label} skalieren`}
        >
          ↘
        </button>
      )}
    </div>
  );
}

export function BlockGuides({ page, guides }) {
  return <>
      {guides?.x != null && <div className="pointer-events-none absolute inset-y-0 z-50 w-px bg-[#51b8f2]" style={{ left: `${guides.x / page.width * 100}%` }} />}
      {guides?.y != null && <div className="pointer-events-none absolute inset-x-0 z-50 h-px bg-[#51b8f2]" style={{ top: `${guides.y / page.height * 100}%` }} />}
  </>;
}
