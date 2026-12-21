import AufmasIcon from "../../components/common/AufmasIcon.jsx";

const PAGE_RENDER_SCALE = 3;
const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));

export function PageZoom({ pageZoom, setPageZoom }) {
  return (
    <div className="flex items-center rounded-md border border-[#344957] bg-[#101920] p-0.5" role="group" aria-label="Seitenzoom">
      <button type="button" onClick={() => setPageZoom((current) => clamp(current - 0.25, 0.25, 2.5))} className="flex size-7 items-center justify-center rounded text-[#9eb3c0] hover:bg-[#223541] hover:text-white" aria-label="Seite verkleinern"><AufmasIcon name="zoomOut" className="size-3.5" /></button>
      <span className="w-12 text-center text-[10px] tabular-nums text-[#b8c7d0]">{Math.round(pageZoom * 100)} %</span>
      <button type="button" onClick={() => setPageZoom((current) => clamp(current + 0.25, 0.25, 2.5))} className="flex size-7 items-center justify-center rounded text-[#9eb3c0] hover:bg-[#223541] hover:text-white" aria-label="Seite vergrößern"><AufmasIcon name="zoomIn" className="size-3.5" /></button>
      <button type="button" onClick={() => setPageZoom(1)} className="ml-0.5 flex size-7 items-center justify-center rounded border-l border-[#344957] text-[#9eb3c0] hover:bg-[#223541] hover:text-white" aria-label="Seite einpassen" title="A4-Seite einpassen"><AufmasIcon name="fit" className="size-3.5" /></button>
    </div>
  );
}

export function PageViewport({ page, workspaceSize, pageZoom, onOutsidePointerDown, filter, children }) {
  const baseWidth = page.width * PAGE_RENDER_SCALE;
  const baseHeight = page.height * PAGE_RENDER_SCALE;
  const fitScale = Math.max(0.05, Math.min(
    (workspaceSize.width - 40) / baseWidth,
    (workspaceSize.height - 40) / baseHeight
  ));
  const scale = fitScale * pageZoom;
  const width = baseWidth * scale;
  const height = baseHeight * scale;

  return (
    <div
      className="relative flex items-center justify-center"
      aria-label="Bereich neben der A4-Seite"
      style={{
        width: Math.max(workspaceSize.width - 40, width + 32),
        height: Math.max(workspaceSize.height - 40, height + 32),
        minWidth: "100%",
        minHeight: "100%"
      }}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onOutsidePointerDown?.();
      }}
    >
      <div
        className="relative shrink-0 shadow-[0_18px_70px_rgba(0,0,0,.55)]"
        aria-label={`${page.label} · A4-Seite`}
        data-page-width-mm={page.width}
        data-page-height-mm={page.height}
        style={{ width, height }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="absolute left-0 top-0 overflow-hidden bg-white"
          style={{ width: baseWidth, height: baseHeight, transform: `scale(${scale})`, transformOrigin: "top left", filter }}>
          {children}
        </div>
      </div>
    </div>
  );
}
