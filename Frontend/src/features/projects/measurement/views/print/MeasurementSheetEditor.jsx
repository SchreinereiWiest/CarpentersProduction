import { memo, useRef, useState } from "react";
import {
  buildMeasurementSheetPages,
  constrainMeasurementPrintBlock,
  createMeasurementSheetDrawing,
  getMeasurementPrintMetrics,
  getMeasurementSheetLabels,
  getMeasurementViewPrintSettings,
  MEASUREMENT_PRINT_LAYOUTS,
  MEASUREMENT_PRINT_QR
} from "@EngineBrowser/measurement-pdf/measurementSheetLayout.js";
import ImagePlacementControls from "../document/ImagePlacementControls.jsx";
import { BlockGuides, EditableBlock } from "../document/EditableBlock.jsx";
import { PageViewport, PageZoom } from "../document/PageWorkspace.jsx";
import { usePageWorkspace } from "../document/usePageWorkspace.js";

const inputClass = "mt-1 w-full rounded-md border border-[#344651] bg-[#10181f] px-2.5 py-2 text-xs text-[#dfe9ef] disabled:opacity-50";
const percent = (value, total) => `${value / total * 100}%`;
const font = (points, page) => `${points * 0.3528 / page.width * 100}cqw`;
const boxStyle = (box, parent) => ({
  left: percent(box.x - (parent.x ?? 0), parent.width),
  top: percent(box.y - (parent.y ?? 0), parent.height),
  width: percent(box.width, parent.width),
  height: percent(box.height, parent.height)
});

const DrawingImage = memo(function DrawingImage({ viewId, transform, objects, planPage, dxf }) {
  const { svg } = createMeasurementSheetDrawing({ view: { id: viewId, dxfTransform: transform }, objects, planPage, dxf });
  const source = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return <img src={source} alt="" draggable="false" className="block h-full w-full" />;
});

function MeasurementTag({ box, text, color, fontSize = 9, field = false, page, parent = page }) {
  return (
    <div
      className="absolute flex items-center justify-center overflow-hidden whitespace-nowrap border bg-white px-[0.3cqw]"
      style={{
        ...boxStyle(box, parent),
        borderWidth: field ? "0.168cqw" : "0.094cqw",
        borderColor: field ? "#000" : color,
        borderRadius: field ? 0 : "0.34cqw",
        fontSize: font(fontSize, page),
        fontWeight: 700
      }}
    >
      <span className="truncate">{text}</span>
    </div>
  );
}

function Legend({ legend, page, variant }) {
  const { layout, rows } = legend;
  return (
    <div className="absolute inset-0 border bg-white" style={{ borderColor: "#70808a", borderWidth: "0.094cqw" }}>
      <b className="absolute" style={{ left: percent(3, layout.width), top: percent(2, layout.height), fontSize: font(10, page) }}>
        {legend.heading}
      </b>
      {rows.map(({ entry, field }) => {
        const middle = field.y + field.height / 2;
        return (
          <div key={entry.code}>
            <MeasurementTag box={{ x: layout.x + 2, y: middle - 2.6, width: 7, height: 5.2 }}
              text={entry.code} color={entry.color} fontSize={8} page={page} parent={layout} />
            <span className="absolute -translate-y-1/2 truncate" style={{
              left: percent(10, layout.width),
              top: percent(middle - layout.y, layout.height),
              width: percent(field.x - layout.x - 12, layout.width),
              fontSize: font(8, page)
            }}>{entry.label} ({entry.unit})</span>
            <MeasurementTag box={field} text={variant === "field" && entry.open ? "" : entry.value || "—"}
              color={entry.color} field={variant === "field" && entry.open} page={page} parent={layout} />
          </div>
        );
      })}
    </div>
  );
}

function SheetHeader({ page, projectName, variant }) {
  const qr = MEASUREMENT_PRINT_QR;
  return (
    <div className="pointer-events-none absolute inset-0">
      {[5, page.width - 9].flatMap(x => [5, page.height - 9].map(y => (
        <span key={`${x}:${y}`} className="absolute bg-black"
          style={boxStyle({ x, y, width: 4, height: 4 }, page)} />
      )))}
      <b className="absolute max-w-[80%] truncate" style={{ left: percent(14, page.width), top: percent(8, page.height), fontSize: font(12, page) }}>{page.label}</b>
      <span className="absolute max-w-[80%] truncate" style={{ left: percent(14, page.width), top: percent(14.5, page.height), fontSize: font(8, page) }}>{projectName || "Projekt"}</span>
      <span className="absolute" style={{ left: percent(14, page.width), top: percent(18.5, page.height), fontSize: font(8, page) }}>
        {variant === "field" ? "Aufmaßblatt – handschriftlich ausfüllen" : "Aufmaß – dokumentierte Ansicht"}
      </span>
      <span className="absolute grid place-items-center border border-dashed border-slate-400" aria-label="Platz für QR-Code"
        style={{ ...boxStyle({ x: qr.x, y: qr.y, width: qr.size, height: qr.size }, page), fontSize: font(9, page) }}>QR</span>
      <span className="absolute" style={{ left: percent(14, page.width), bottom: percent(4, page.height), fontSize: font(6.5, page) }}>
        Seite {page.pageNumber}
      </span>
    </div>
  );
}

function PositionInput({ name, label, value, disabled, onChange }) {
  return (
    <label>
      {label}
      <input key={value} className={inputClass} type="number" step="0.5" defaultValue={Number(value.toFixed(2))}
        disabled={disabled}
        onBlur={event => {
          const input = event.currentTarget;
          if (!Number.isFinite(input.valueAsNumber)) input.value = Number(value.toFixed(2));
          else input.value = Number(onChange(name, input.valueAsNumber).toFixed(2));
        }}
        onKeyDown={event => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
    </label>
  );
}

export default function MeasurementSheetEditor({
  views, objects, activeViewId, projectName, printSettings, assets, assetError, layoutMode,
  onLayoutModeChange, output, onChange, readOnly, onBack
}) {
  const [viewId, setViewId] = useState(String(activeViewId));
  const [sheetKey, setSheetKey] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [guides, setGuides] = useState(null);
  const [previewVariant, setPreviewVariant] = useState("field");
  const pageRef = useRef(null);
  const view = views.find(candidate => String(candidate.id) === viewId) ?? views[0];
  const drawingViewId = view?.id;
  const drawingTransform = view?.dxfTransform;
  const variant = output === "both" ? previewVariant : output;
  const metrics = getMeasurementPrintMetrics(printSettings);
  const settings = getMeasurementViewPrintSettings(view, layoutMode, metrics);
  const sheets = buildMeasurementSheetPages({ ...printSettings, views, objects, layoutMode })
    .filter(sheet => sheet.viewId === String(drawingViewId));
  const page = sheets.find(sheet => sheet.key === sheetKey) ?? sheets[0];
  const { workspaceSize, workspaceRef, pageZoom, setPageZoom } = usePageWorkspace(page?.key);
  const blocks = page ? [page.front, ...page.legends].filter(Boolean) : [];
  const selected = blocks.find(block => block.id === selectedId);
  const allLayouts = blocks.map(block => ({ id: block.id, ...block.layout }));
  const updateSettings = update => onChange(view.id, layoutMode, update);

  const updateBlock = (block, proposal) => {
    const next = constrainMeasurementPrintBlock(block, proposal, metrics);
    if (Object.keys(next).some(key => next[key] !== block.layout[key])) {
      if (block.id === "front") updateSettings(current => ({ ...current, front: next }));
      else updateSettings(current => ({ ...current, legends: { ...current.legends, [block.id]: next } }));
    }
    return next;
  };

  const selectSheet = (key) => {
    setSheetKey(key);
    setSelectedId(null);
    setGuides(null);
  };

  return (
    <div className="flex h-[min(74dvh,780px)] min-h-0 flex-col overflow-hidden rounded-lg border border-[#2a3741] bg-[#172029]">
      <header className="flex flex-wrap items-end gap-2 border-b border-[#2a3741] p-2 text-xs sm:p-3">
        <button type="button" className="ui-button" onClick={onBack}>Zu den Druckoptionen</button>
        <label>
          Ansicht
          <select className={inputClass} value={String(view?.id ?? "")} onChange={event => {
            setViewId(event.target.value);
            selectSheet(null);
          }}>
            {views.map(candidate => <option key={candidate.id} value={String(candidate.id)}>{candidate.label || "Ansicht"}</option>)}
          </select>
        </label>
        {sheets.length > 1 && <label>
          Seite der Ansicht
          <select className={inputClass} value={page.key} onChange={event => selectSheet(event.target.value)}>
            {sheets.map((sheet, index) => <option key={sheet.key} value={sheet.key}>{index + 1} von {sheets.length}</option>)}
          </select>
        </label>}
        {output === "both" && <label>
          Vorschau
          <select className={inputClass} value={variant} onChange={event => setPreviewVariant(event.target.value)}>
            <option value="field">Zum Eintragen</option>
            <option value="documented">Vorausgefüllt</option>
          </select>
        </label>}
        <div className="ml-auto"><PageZoom pageZoom={pageZoom} setPageZoom={setPageZoom} /></div>
      </header>
      <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_236px] sm:grid-rows-1">
        <div ref={workspaceRef} aria-label="Aufmaß-Arbeitsfläche" className="overflow-auto bg-[#090e12] p-5">
          {page && <PageViewport page={page} workspaceSize={workspaceSize} pageZoom={pageZoom}
            onOutsidePointerDown={() => setSelectedId(null)}>
            <div ref={pageRef} className="absolute inset-0 text-[#18222a] [container-type:inline-size]"
              onPointerDown={(event) => {
                if (event.target === event.currentTarget) setSelectedId(null);
              }}>
              <SheetHeader page={page} projectName={projectName} variant={variant} />
              {page.front && (assets ? (
                <div className="pointer-events-none absolute overflow-hidden" style={boxStyle(page.front.layout, page)}>
                  <div className="absolute" style={boxStyle(page.drawing, page.front.layout)}>
                    <DrawingImage viewId={drawingViewId} transform={drawingTransform} objects={objects}
                      planPage={assets.planPages[drawingViewId]} dxf={assets.dxfLayers[drawingViewId]} />
                  </div>
                </div>
              ) : (
                <div role={assetError ? "alert" : "status"} className="pointer-events-none absolute grid place-items-center p-2 text-center"
                  style={{ ...boxStyle(page.front.layout, page), fontSize: font(10, page) }}>{assetError || "Zeichnung wird geladen …"}</div>
              ))}
              <div className="pointer-events-none absolute inset-0">
                {getMeasurementSheetLabels(page, variant, metrics).map((tag, index) => (
                  <MeasurementTag key={index} {...tag} page={page} />
                ))}
              </div>
              {blocks.map(block => (
                <EditableBlock key={`${page.key}:${block.id}`} page={page} block={block} layout={block.layout} allLayouts={allLayouts}
                  selected={selectedId === block.id} readOnly={readOnly} snapTolerance={printSettings.snapTolerance}
                  pageRef={pageRef} onSelect={setSelectedId} onLayoutChange={next => updateBlock(block, next)}
                  onGuidesChange={setGuides}>
                  {block.rows && <Legend legend={block} variant={variant} page={page} />}
                </EditableBlock>
              ))}
              <BlockGuides page={page} guides={guides} />
            </div>
          </PageViewport>}
        </div>
        <aside aria-label="Layout bearbeiten" className="max-h-[28dvh] space-y-3 overflow-auto border-t border-[#2a3741] p-3 text-xs sm:max-h-none sm:border-l sm:border-t-0">
          <label className="block">
            Layout
            <select className={inputClass} value={layoutMode} onChange={event => {
              onLayoutModeChange(event.target.value);
              selectSheet(null);
            }}>
              {Object.entries(MEASUREMENT_PRINT_LAYOUTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          {layoutMode === "legend" && (
            <>
              <label className="block">
                Maße je Legendenblock
                <select className={inputClass} value={settings.rowsPerLegend} disabled={readOnly}
                  onChange={event => {
                    updateSettings(current => ({ ...current, rowsPerLegend: Number(event.target.value) }));
                    selectSheet(null);
                  }}>
                  {Array.from({ length: metrics.maxRows }, (_, index) => index + 1).map(count => <option key={count} value={count}>{count}</option>)}
                </select>
              </label>
              <label className="block">
                Legendenblöcke bei der Zeichnung
                <select className={inputClass} value={settings.firstPageLegends} disabled={readOnly}
                  onChange={event => {
                    updateSettings(current => ({ ...current, firstPageLegends: Number(event.target.value) }));
                    selectSheet(null);
                  }}>
                  <option value="1">1</option>
                  <option value="2">Bis zu 2</option>
                </select>
              </label>
            </>
          )}
          {blocks.length > 0 && <label className="block border-t border-[#2a3741] pt-3">
            Element der Seite
            <select className={inputClass} value={selected?.id ?? ""} onChange={event => setSelectedId(event.target.value)}>
              <option value="">Element auswählen</option>
              {blocks.map(block => <option key={block.id} value={block.id}>{block.label}</option>)}
            </select>
          </label>}
          {selected && <div key={`${page.key}:${selected.id}`} className="grid grid-cols-2 gap-2">
            {Object.entries({ x: "X (mm)", y: "Y (mm)", width: "Breite (mm)", height: "Höhe (mm)" })
              .filter(([name]) => name !== "height" || selected.id === "front")
              .map(([name, label]) => (
                <PositionInput key={name} name={name} label={label} value={selected.layout[name]} disabled={readOnly}
                  onChange={(key, value) => updateBlock(selected, { ...selected.layout, [key]: value })[key]} />
              ))}
          </div>}
          {selected?.id === "front" && (
            <ImagePlacementControls layout={selected.layout} inputClass={inputClass} readOnly={readOnly}
              onChange={next => updateBlock(selected, next)} />
          )}
          {page?.croppedMeasurements > 0 && <p role="status" className="text-amber-200">
            Maße außerhalb des Bildausschnitts: {page.croppedMeasurements}
          </p>}
          {assets?.warnings.length > 0 && <ul className="space-y-1 text-amber-200" role="status">
            {assets.warnings.map(warning => <li key={warning}>{warning}</li>)}
          </ul>}
        </aside>
      </div>
    </div>
  );
}
