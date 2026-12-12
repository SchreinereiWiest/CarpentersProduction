import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import QRCode from "qrcode";
import {
  COVER_BLOCK_LAYOUTS,
  EXPOSE_LANDSCAPE_HEIGHT,
  EXPOSE_LANDSCAPE_WIDTH,
  getExposeCoverText,
  getExposeBlockLayout,
  getCabinetCardLayouts,
  getCabinetImageLayouts,
  getDocumentImagePlacement,
  getExposeTemplates,
  getVisualTemplateLayouts
} from "@EngineBrowser/project-pdf/exposeLayout.js";
import {
  createCabinetDocumentSvg,
  getCabinetDocumentDetails
} from "@EngineBrowser/project-pdf/cabinetSvgRenderer.js";
import {
  createCncProgramSvg
} from "@EngineBrowser/project-pdf/cncProgramSvgRenderer.js";
import { DATA_BLOCK_TYPES, getDocumentBlocks, isDocumentDataBlock, isDocumentTextBlock, resolveDocumentBlock } from "@EngineBrowser/project-pdf/documentBlocks.js";
import { DOCUMENT_STATUSES, getDocumentFooterLabels, getDocumentMetadata, getProjectDocumentUrl } from "@EngineBrowser/project-pdf/documentMetadata.js";
import { EXPOSE_PROFILES } from "@EngineBrowser/project-pdf/exposeProfiles.js";
import { DOCUMENT_CHAPTERS, buildDocumentPages, isPerspectivePhoto } from "@EngineBrowser/project-pdf/documentPages.js";
import { getNestingDocumentLayout, NESTING_DOCUMENT_STYLES } from "@EngineBrowser/project-pdf/nestingDocumentLayout.js";
import { buildMeasurementDocumentAssets } from "../../expose/documentAssets.js";
import DocumentPrintDialog from "./DocumentPrintDialog.jsx";
import DocumentPageList from "./DocumentPageList.jsx";
import AufmasIcon from "../../components/common/AufmasIcon.jsx";
import {
  formatExposeDate,
  normalizeExpose
} from "../../expose/exposeDefaults.js";

const DocumentSources = createContext({});
const DocumentMetadata = createContext(null);

const PAGE_WIDTH = EXPOSE_LANDSCAPE_WIDTH;
const PAGE_HEIGHT = EXPOSE_LANDSCAPE_HEIGHT;
const GRID_STEP_MM = 5;
const PAGE_RENDER_SCALE = 3;
const exposePagesCache = new Map();
const MAX_EXPOSE_PAGE_CACHES = 4;
const POSITION_INPUT =
  "mt-1 w-full rounded-md border border-[#344651] bg-[#10181f] px-2.5 py-2 text-xs text-[#dfe9ef] outline-none focus:border-[#5f9cc4] disabled:opacity-50";

const svgDataUrl = (svg) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

const clamp = (value, minimum, maximum) =>
  Math.min(maximum, Math.max(minimum, value));

const COVER_TEXT_FONT_SIZES = {
  eyebrow: 7,
  leftTitle: 23,
  subtitle: 8.5,
  status: 6.5,
  rightTitle: 26,
  description: 9.2
};
const VISUAL_TEXT_FONT_SIZES = { title: 12.5, body: 7.4 };
const fontSizeInCqw = (fontSize, pageWidth) =>
  `${(clamp(Number(fontSize) || 9, 5, 36) * 0.3528 / pageWidth) * 100}cqw`;

const customBlocksForPage = (expose, pageId) =>
  Array.isArray(expose.customBlocks?.[pageId])
    ? expose.customBlocks[pageId]
    : [];

const customBlockLabel = (type) => ({
  text: "Textfeld",
  note: "Technische Notiz",
  ...DATA_BLOCK_TYPES,
  image: "Projektbild",
  logo: "Unternehmenslogo",
  qr: "Projekt-QR-Code",
  "project-qr": "QR zur Projektseite"
}[type] ?? "Objekt");

const cachedExposePages = (key, dependencies, create) => {
  if (!key) return create();
  const cached = exposePagesCache.get(key);
  if (cached && cached.dependencies.length === dependencies.length
    && cached.dependencies.every((value, index) => value === dependencies[index])) {
    exposePagesCache.delete(key);
    exposePagesCache.set(key, cached);
    return cached.pages;
  }
  const pages = create();
  exposePagesCache.delete(key);
  exposePagesCache.set(key, { dependencies, pages });
  while (exposePagesCache.size > MAX_EXPOSE_PAGE_CACHES) {
    exposePagesCache.delete(exposePagesCache.keys().next().value);
  }
  return pages;
};

function CustomBlocks({
  page,
  expose,
  photos,
  companySettings,
  editable,
  selectedBlockId,
  setSelectedBlockId,
  readOnly,
  snapTolerance,
  pageRef,
  baseLayouts,
  onLayoutChange,
  onTextChange,
  onGuidesChange
}) {
  const sources = useContext(DocumentSources);
  const customBlocks = getDocumentBlocks(expose, page);
  const allLayouts = [
    ...baseLayouts,
    ...customBlocks.map((block) => ({ id: block.id, ...block.layout }))
  ];

  return customBlocks.map((block) => {
    const generated = page.defaultBlocks?.includes(block);
    const definition = {
      id: block.id,
      label: customBlockLabel(block.type),
      type: block.type === "logo" ? "logo" : block.type,
      defaultFontSize: isDocumentTextBlock(block) ? 9 : undefined,
      custom: true
    };
    const source = block.type === "logo"
      ? companySettings?.branding?.logoDataUrl
      : block.type === "qr"
        ? block.qrDataUrl
        : photos.find((photo) => String(photo.id) === String(block.imageId))?.url;
    let content;
    if (isDocumentDataBlock(block)) {
      const data = resolveDocumentBlock(block, sources);
      content = (
        <div className="relative h-full overflow-hidden whitespace-pre-wrap bg-white leading-[1.35] text-[#24333b]"
          style={{ fontSize: fontSizeInCqw(block.layout.fontSize ?? 9, page.width) }}>
          {data.image
            ? <DocumentImage source={data.image.dataUrl} layout={block.layout} />
            : <>{[data.label, ...(data.lines ?? [data.warning])].join("\n")}</>}
        </div>
      );
    } else if (isDocumentTextBlock(block)) {
      content = editable && !readOnly ? (
        <textarea
          data-expose-field
          value={String(block.text ?? "")}
          onChange={(event) => onTextChange(block.id, event.target.value)}
          className="h-full w-full resize-none overflow-hidden bg-transparent p-0 leading-[1.35] text-[#24333b] outline-none"
          style={{ fontSize: fontSizeInCqw(block.layout.fontSize ?? 9, page.width) }}
          aria-label={definition.label}
        />
      ) : (
        <div className="h-full whitespace-pre-wrap leading-[1.35] text-[#24333b]" style={{ fontSize: fontSizeInCqw(block.layout.fontSize ?? 9, page.width) }}>{block.text}</div>
      );
    } else if (source) {
      content = <DocumentImage source={source} layout={block.type === "image" ? block.layout : {}}
        placeholder={<div className="text-center text-[0.8cqw] text-[#71848f]">Bild nicht verfügbar</div>} />;
    } else {
      content = (
        <div className="flex h-full items-center justify-center rounded border border-dashed border-[#91a0a8] bg-white text-center text-[0.75cqw] font-semibold text-[#71848f]">
          {block.type === "logo" ? "Logo in den Unternehmenseinstellungen hinterlegen" : block.type === "qr" ? "QR-Code wird erzeugt" : "Bild wählen"}
        </div>
      );
    }

    return (
      <EditableBlock
        key={block.id}
        page={page}
        block={definition}
        layout={block.layout}
        allLayouts={allLayouts}
        selected={editable && selectedBlockId === block.id}
        readOnly={generated || !editable || readOnly}
        snapTolerance={snapTolerance}
        pageRef={pageRef}
        onSelect={setSelectedBlockId}
        onLayoutChange={(next) => onLayoutChange(block.id, next)}
        onGuidesChange={onGuidesChange}
      >
        {content}
      </EditableBlock>
    );
  });
}

function useBlockDrawing({ page, pageRef, insertTool, snapTolerance, onCreate }) {
  const interaction = useRef(null);
  const draftRef = useRef(null);
  const [draft, setDraft] = useState(null);

  const updateDraft = (value) => {
    draftRef.current = value;
    setDraft(value);
  };

  const pointFromEvent = (event) => {
    const bounds = pageRef.current?.getBoundingClientRect();
    if (!bounds?.width || !bounds?.height) return null;
    return {
      x: clamp((event.clientX - bounds.left) * page.width / bounds.width, 0, page.width),
      y: clamp((event.clientY - bounds.top) * page.height / bounds.height, 0, page.height)
    };
  };

  const start = (event) => {
    if (!insertTool || event.button !== 0 || event.target.closest("[data-expose-ui]")) return;
    const point = pointFromEvent(event);
    if (!point) return;
    event.preventDefault();
    event.stopPropagation();
    interaction.current = { pointerId: event.pointerId, start: point, target: event.currentTarget };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    updateDraft({ x: point.x, y: point.y, width: 0, height: 0 });
  };

  const move = (event) => {
    const current = interaction.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const point = pointFromEvent(event);
    if (!point) return;
    event.preventDefault();
    const snap = (value) => snapTolerance > 0 && !event.altKey
      ? Math.round(value / GRID_STEP_MM) * GRID_STEP_MM
      : value;
    const x1 = snap(Math.min(current.start.x, point.x));
    const y1 = snap(Math.min(current.start.y, point.y));
    const x2 = snap(Math.max(current.start.x, point.x));
    const y2 = snap(Math.max(current.start.y, point.y));
    updateDraft({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
  };

  const finish = (event) => {
    const current = interaction.current;
    if (!current || current.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const defaults = insertTool === "text"
      ? { width: 70, height: 24 }
      : ["qr", "project-qr"].includes(insertTool)
        ? { width: 36, height: 36 }
      : insertTool === "logo"
        ? { width: 55, height: 28 }
        : { width: 90, height: 62 };
    const drawnLayout = draftRef.current;
    const candidate = drawnLayout && drawnLayout.width >= 8 && drawnLayout.height >= 6
      ? drawnLayout
      : {
          x: clamp(current.start.x, 0, page.width - defaults.width),
          y: clamp(current.start.y, 0, page.height - defaults.height),
          ...defaults
        };
    onCreate(insertTool, {
      ...candidate,
      cropX: 50,
      cropY: 50,
      zoom: 1
    });
    current.target.releasePointerCapture?.(event.pointerId);
    interaction.current = null;
    updateDraft(null);
  };

  const cancelDrawing = (event) => {
    const current = interaction.current;
    if (!current || current.pointerId !== event.pointerId) return;
    current.target.releasePointerCapture?.(event.pointerId);
    interaction.current = null;
    updateDraft(null);
  };

  return {
    draft,
    drawingProps: {
      onPointerDownCapture: start,
      onPointerMoveCapture: move,
      onPointerUpCapture: finish,
      onPointerCancelCapture: cancelDrawing
    }
  };
}

function DrawingDraft({ page, draft }) {
  if (!draft) return null;
  return (
    <div
      className="pointer-events-none absolute z-[70] border-2 border-dashed border-[#319bd8] bg-[#58b8ec]/15"
      style={{
        left: `${draft.x / page.width * 100}%`,
        top: `${draft.y / page.height * 100}%`,
        width: `${draft.width / page.width * 100}%`,
        height: `${draft.height / page.height * 100}%`
      }}
    />
  );
}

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

function EditableBlock({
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
      className={`absolute overflow-hidden ${selected ? "z-30 ring-2 ring-[#62b5e8] ring-offset-1 ring-offset-transparent" : readOnly ? "z-10" : "z-10 hover:ring-1 hover:ring-[#62b5e8]/60"} ${readOnly ? "" : "cursor-move"}`}
      style={{
        left: `${layout.x / page.width * 100}%`,
        top: `${layout.y / page.height * 100}%`,
        width: `${layout.width / page.width * 100}%`,
        height: `${layout.height / page.height * 100}%`
      }}
      tabIndex={readOnly ? undefined : -1}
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
      role="button"
      tabIndex={0}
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

function PageFooter({ projectTitle, pageNumber }) {
  const metadata = useContext(DocumentMetadata);
  const [left, middle] = getDocumentFooterLabels(metadata);
  return (
    <div className="absolute bottom-[2.2%] left-[4%] right-[4%] flex items-center justify-between gap-[2%] border-t border-[#d6d0c6] pt-[1%] text-[0.7cqw] text-[#6b7377]">
      <span className="max-w-[44%] truncate">{left}</span>
      <span className="max-w-[40%] truncate">{middle || projectTitle}</span>
      <span>{pageNumber == null ? "" : String(pageNumber).padStart(2, "0")}</span>
    </div>
  );
}

function CoverPage({
  page,
  expose,
  photos,
  project,
  companySettings,
  editable,
  selectedBlockId,
  setSelectedBlockId,
  readOnly,
  snapTolerance,
  onLayoutChange,
  onTextChange,
  insertTool,
  onCreateCustomBlock,
  pageNumber
}) {
  const pageRef = useRef(null);
  const [guides, setGuides] = useState(null);
  const minimalTemplate = page.templateId === "minimal";
  const { draft, drawingProps } = useBlockDrawing({
    page,
    pageRef,
    insertTool: editable && !readOnly ? insertTool : null,
    snapTolerance,
    onCreate: onCreateCustomBlock
  });
  const metadata = useContext(DocumentMetadata);
  const fallbackProjectTitle = project?.title || project?.name || "Projekt";
  const projectTitle = expose.documentMetadata?.title?.trim() || getExposeCoverText(expose, "title", fallbackProjectTitle);
  const customerName = [project?.customer?.firstName, project?.customer?.lastName]
    .filter(Boolean)
    .join(" ");
  const blocks = [
    { id: "logo", label: "Unternehmenslogo", type: "image" },
    { id: "eyebrow", label: "Dokumenttyp", type: "text", text: getExposeCoverText(expose, "eyebrow", "PROJEKTMAPPE") },
    { id: "leftTitle", label: "Projekttitel links", type: "text", text: projectTitle },
    { id: "subtitle", label: "Unterzeile", type: "text", text: getExposeCoverText(expose, "subtitle", "Entwurf, Aufmaß und Fertigungsunterlagen") },
    { id: "status", label: "Status", type: "generated", text: metadata.status.toUpperCase() },
    { id: "rightTitle", label: "Projekttitel", type: "text", text: projectTitle },
    { id: "customer", label: "Kunde", type: "generated", text: customerName },
    {
      id: "description",
      label: "Projektbeschreibung",
      type: "text",
      text: getExposeCoverText(expose, "description", expose.profileId === "customer" ? "" : project?.description || "Projektbeschreibung ergänzen …")
    },
    { id: "meta", label: "Projektdaten", type: "generated" }
  ];
  const layouts = blocks.map((block) => ({
    id: block.id,
    ...getExposeBlockLayout(expose, page.id, block.id, COVER_BLOCK_LAYOUTS[block.id])
  }));

  const content = (block, layout) => {
    if (block.id === "logo") {
      return companySettings?.branding?.logoDataUrl ? (
        <img src={companySettings.branding.logoDataUrl} alt="Unternehmenslogo" className="h-full w-full object-contain object-left" />
      ) : (
        <div className={`flex h-full items-center justify-center rounded border text-[0.8cqw] font-semibold uppercase tracking-[0.16em] ${minimalTemplate ? "border-[#9aa7ae] text-[#6b777d]" : "border-white/30 text-white/60"}`}>Unternehmenslogo</div>
      );
    }
    if (block.id === "meta") {
      return (
        <div className="flex h-full items-center justify-between border-t border-[#d6d0c6] text-[0.72cqw] uppercase tracking-[0.12em] text-[#6c7376]">
          <span>Erstellt {metadata.created}{expose.cover.dataDate ? ` · Datenstand ${formatExposeDate(expose.cover.dataDate)}` : ""}</span>
          <span>{metadata.projectNumber || metadata.type}</span>
        </div>
      );
    }

    const textClass = {
      eyebrow: "text-[0.85cqw] font-bold uppercase tracking-[0.24em] text-[#d59e78]",
      leftTitle: `text-[2.75cqw] font-semibold leading-[1.05] ${minimalTemplate ? "text-[#19242b]" : "text-white"}`,
      subtitle: `text-[1.02cqw] leading-[1.35] ${minimalTemplate ? "text-[#60717a]" : "text-[#bdc8ce]"}`,
      status: "text-[0.8cqw] font-bold uppercase tracking-[0.2em] text-[#aa6239]",
      rightTitle: "text-[3.05cqw] font-semibold leading-[1.03] text-[#19242b]",
      customer: "text-[1.18cqw] font-medium text-[#5d696f]",
      description: "text-[1.08cqw] leading-[1.4] text-[#52636c]"
    }[block.id];
    const canEdit = block.type === "text" && editable && !readOnly;
    const textStyle = layout.fontSize != null
      ? { fontSize: fontSizeInCqw(layout.fontSize, page.width) }
      : undefined;
    return canEdit ? (
      <textarea
        data-expose-field
        value={block.text}
        onChange={(event) => onTextChange(block.id, event.target.value)}
        className={`h-full w-full resize-none overflow-hidden bg-transparent p-0 outline-none ${textClass}`}
        style={textStyle}
        aria-label={block.label}
      />
    ) : (
      <div className={`h-full whitespace-pre-wrap ${textClass}`} style={textStyle}>{block.text}</div>
    );
  };

  return (
    <div
      ref={pageRef}
      className={`relative h-full w-full overflow-hidden bg-white ${insertTool ? "cursor-crosshair" : ""}`}
      style={{ containerType: "inline-size" }}
      onClick={() => { if (!insertTool) setSelectedBlockId(null); }}
      {...drawingProps}
    >
      {!minimalTemplate && <div className="absolute inset-y-0 left-0 w-[37.7%] bg-[#172a36]" />}
      {!minimalTemplate && <div className="absolute inset-y-0 left-[37.7%] w-[0.75%] bg-[#b56437]" />}
      {blocks.map((block) => {
        const layout = layouts.find((item) => item.id === block.id);
        return (
          <EditableBlock
            key={block.id}
            page={page}
            block={block}
            layout={layout}
            allLayouts={layouts}
            selected={editable && selectedBlockId === block.id}
            readOnly={!editable || readOnly || block.type === "generated"}
            snapTolerance={snapTolerance}
            pageRef={pageRef}
            onSelect={setSelectedBlockId}
            onLayoutChange={(next) => onLayoutChange(block.id, next)}
            onGuidesChange={setGuides}
          >
            {content(block, layout)}
          </EditableBlock>
        );
      })}
      <CustomBlocks
        page={page}
        expose={expose}
        photos={photos}
        companySettings={companySettings}
        editable={editable}
        selectedBlockId={selectedBlockId}
        setSelectedBlockId={setSelectedBlockId}
        readOnly={readOnly}
        snapTolerance={snapTolerance}
        pageRef={pageRef}
        baseLayouts={layouts}
        onLayoutChange={onLayoutChange}
        onTextChange={onTextChange}
        onGuidesChange={setGuides}
      />
      <DrawingDraft page={page} draft={draft} />
      {guides?.x != null && <div className="pointer-events-none absolute inset-y-0 z-50 w-px bg-[#51b8f2]" style={{ left: `${guides.x / page.width * 100}%` }} />}
      {guides?.y != null && <div className="pointer-events-none absolute inset-x-0 z-50 h-px bg-[#51b8f2]" style={{ top: `${guides.y / page.height * 100}%` }} />}
      <PageFooter projectTitle={fallbackProjectTitle} pageNumber={pageNumber} />
    </div>
  );
}

function DocumentImage({ source, layout, placeholder }) {
  const [dimensions, setDimensions] = useState(null);
  if (!source || (dimensions?.source === source && dimensions.failed)) return placeholder;
  const placement = dimensions?.source === source && layout.width && layout.height ? getDocumentImagePlacement({
    ...dimensions, targetWidth: layout.width, targetHeight: layout.height,
    fit: layout.fit, zoom: layout.zoom, cropX: layout.cropX, cropY: layout.cropY
  }) : null;
  const style = placement ? {
    position: "absolute",
    left: `${100 * placement.x / layout.width}%`, top: `${100 * placement.y / layout.height}%`,
    width: `${100 * placement.width / layout.width}%`, height: `${100 * placement.height / layout.height}%`,
    maxWidth: "none"
  } : undefined;
  return (
    <div className="relative h-full w-full overflow-hidden bg-white">
      <img src={source} alt="" draggable="false" className="h-full w-full select-none object-contain" style={style}
        onError={() => setDimensions({ source, failed: true })}
        onLoad={event => setDimensions({
          source, sourceWidth: event.currentTarget.naturalWidth, sourceHeight: event.currentTarget.naturalHeight
        })} />
    </div>
  );
}

function TemplateThumbnail({ templateId }) {
  const blocks = getVisualTemplateLayouts(templateId);
  return (
    <span className="relative block aspect-[297/210] w-full overflow-hidden rounded bg-white" aria-hidden="true">
      {Object.entries(blocks).map(([id, block]) => (
        <span key={id} className={`absolute ${id.startsWith("image") ? "bg-[#8bb1c4]" : "bg-[#d6c4a8]"}`}
          style={{ left: `${block.x / 2.97}%`, top: `${block.y / 2.1}%`, width: `${block.width / 2.97}%`, height: `${block.height / 2.1}%` }} />
      ))}
    </span>
  );
}

function VisualPage({
  page,
  expose,
  photos,
  project,
  companySettings,
  editable,
  selectedBlockId,
  setSelectedBlockId,
  readOnly,
  snapTolerance,
  onLayoutChange,
  onTextChange,
  insertTool,
  onCreateCustomBlock,
  pageNumber
}) {
  const pageRef = useRef(null);
  const [guides, setGuides] = useState(null);
  const { draft, drawingProps } = useBlockDrawing({
    page,
    pageRef,
    insertTool: editable && !readOnly ? insertTool : null,
    snapTolerance,
    onCreate: onCreateCustomBlock
  });
  const copy = expose.assetText[page.assetId] ?? {};
  const title = Object.prototype.hasOwnProperty.call(copy, "title")
    ? String(copy.title ?? "")
    : page.defaultTitle;
  const body = Object.prototype.hasOwnProperty.call(copy, "text")
    ? String(copy.text ?? "")
    : page.fallbackBody;
  const templateLayouts = getVisualTemplateLayouts(page.templateId);
  const blocks = [
    { id: "image", label: page.visualKind === "image" ? "Projektbild" : "Aufmaßansicht", type: "image" },
    { id: "image2", label: "Zweites Galeriebild", type: "image" },
    { id: "title", label: "Seitentitel", type: "text", text: title },
    { id: "body", label: "Begleittext", type: "text", text: body }
  ].filter(block => templateLayouts[block.id]);
  const layouts = blocks.map((block) => ({
    id: block.id,
    ...getExposeBlockLayout(expose, page.id, block.id, templateLayouts[block.id])
  }));
  const sourceFor = blockId => {
    const secondary = blockId === "image2";
    const override = expose.imageOverrides[secondary ? `${page.id}:gallery` : page.id];
    const assetId = override ?? (secondary ? page.galleryAssetId : null);
    return assetId ? photos.find(photo => String(photo.id) === assetId)?.url : secondary ? null : page.source;
  };
  const fullBleed = page.templateId === "full-bleed";

  return (
    <div
      ref={pageRef}
      className={`relative h-full w-full overflow-hidden bg-white text-[#1c2a32] ${insertTool ? "cursor-crosshair" : ""}`}
      style={{ containerType: "inline-size" }}
      onClick={() => { if (!insertTool) setSelectedBlockId(null); }}
      {...drawingProps}
    >
      {!["full-bleed", "caption"].includes(page.templateId) && <>
        <div className="absolute left-[4%] top-[4.8%] text-[0.8cqw] font-bold uppercase tracking-[0.15em] text-[#aa6239]">{page.section}</div>
        <div className="absolute left-[4%] top-[10.5%] text-[0.9cqw] text-[#6b767b]">{page.heading}</div>
      </>}
      {page.templateId === "info" && <div className="absolute left-[75.4%] top-[17.6%] h-[75.2%] w-[0.7%] rounded-full bg-[#e4ddd1]" />}
      {page.templateId === "info-horizontal" && <div className="absolute left-[4%] right-[4%] top-[70.5%] h-[0.7%] rounded-full bg-[#e4ddd1]" />}
      {blocks.map((block) => {
        const layout = layouts.find((item) => item.id === block.id);
        let child;
        if (block.type === "image") {
          child = <DocumentImage source={sourceFor(block.id)} layout={layout} placeholder={
            <div className="flex h-full items-center justify-center bg-white text-center text-[#77909e]">
              <div><AufmasIcon name={page.placeholderIcon || "image"} className="mx-auto size-[4cqw]" /><p className="mt-2 text-[0.9cqw] font-semibold">Bild nicht verfügbar</p></div>
            </div>
          } />;
        } else {
          const textClass = block.id === "title"
            ? "text-[1.55cqw] font-semibold leading-[1.12] text-[#1c2a32]"
            : "text-[0.9cqw] leading-[1.38] text-[#53656e]";
          const textStyle = layout.fontSize != null
            ? { fontSize: fontSizeInCqw(layout.fontSize, page.width) }
            : undefined;
          child = editable && !readOnly ? (
            <textarea
              data-expose-field
              value={block.text}
              onChange={(event) => onTextChange(block.id, event.target.value)}
              className={`h-full w-full resize-none overflow-hidden bg-transparent p-0 outline-none ${textClass}`}
              style={textStyle}
              aria-label={block.label}
            />
          ) : (
            <div className={`h-full whitespace-pre-wrap ${textClass}`} style={textStyle}>{block.text}</div>
          );
        }
        return (
          <EditableBlock
            key={block.id}
            page={page}
            block={block}
            layout={layout}
            allLayouts={layouts}
            selected={editable && selectedBlockId === block.id}
            readOnly={!editable || readOnly}
            snapTolerance={snapTolerance}
            pageRef={pageRef}
            onSelect={setSelectedBlockId}
            onLayoutChange={(next) => onLayoutChange(block.id, next)}
            onGuidesChange={setGuides}
          >
            {child}
          </EditableBlock>
        );
      })}
      <CustomBlocks
        page={page}
        expose={expose}
        photos={photos}
        companySettings={companySettings}
        editable={editable}
        selectedBlockId={selectedBlockId}
        setSelectedBlockId={setSelectedBlockId}
        readOnly={readOnly}
        snapTolerance={snapTolerance}
        pageRef={pageRef}
        baseLayouts={layouts}
        onLayoutChange={onLayoutChange}
        onTextChange={onTextChange}
        onGuidesChange={setGuides}
      />
      <DrawingDraft page={page} draft={draft} />
      {guides?.x != null && <div className="pointer-events-none absolute inset-y-0 z-50 w-px bg-[#51b8f2]" style={{ left: `${guides.x / page.width * 100}%` }} />}
      {guides?.y != null && <div className="pointer-events-none absolute inset-x-0 z-50 h-px bg-[#51b8f2]" style={{ top: `${guides.y / page.height * 100}%` }} />}
      {(!fullBleed || expose.pageLayouts[page.id]?.showFooter) &&
        <div className={fullBleed ? "absolute inset-x-0 bottom-0 h-[5.25%] bg-white [&>div]:bottom-[14%]" : ""}>
          <PageFooter projectTitle={expose.cover.title || project?.title || "Projekt"} pageNumber={pageNumber} />
        </div>}
    </div>
  );
}

function CabinetPage({ page, expose, project, materials, pageNumber }) {
  const layouts = getCabinetCardLayouts(page.templateId, page.cabinets.length);
  const position = ({ x, y, width, height }) => ({
    left: `${100 * x / page.width}%`, top: `${100 * y / page.height}%`,
    width: `${100 * width / page.width}%`, height: `${100 * height / page.height}%`
  });
  return (
    <div className="relative h-full w-full overflow-hidden bg-white p-[4%] text-[#1d2b33]" style={{ containerType: "inline-size" }}>
      <p className="text-[0.8cqw] font-bold uppercase tracking-[0.15em] text-[#aa6239]">{page.section}</p>
      <h3 className="mt-[1%] text-[2.25cqw] font-semibold">Korpusblätter</h3>
      <p className="mt-[0.6%] text-[0.85cqw] text-[#69757a]">{expose.text.cabinetIntro}</p>
      {page.templateId === "info" && <div className="absolute left-[75.4%] top-[17%] h-[76%] w-[0.7%] rounded-full bg-[#e4ddd1]" />}
      {page.templateId === "info-horizontal" && <div className="absolute left-[4%] right-[4%] top-[68%] h-[0.7%] rounded-full bg-[#e4ddd1]" />}
      {page.cabinets.map((cabinet, index) => {
        const card = layouts[index];
        const number = page.index + index + 1;
        const { information, functions } = getCabinetDocumentDetails(cabinet, materials, page.cabinetDetail);
        return (
          <div key={cabinet.id ?? index}>
            <div className="absolute overflow-hidden rounded border border-[#ddd7cc] bg-[#faf9f6]" style={position(card)}>
              <div className="flex items-center bg-[#20323c] px-[3%] text-white" style={{ height: `${100 * card.header / card.height}%` }}>
                <p className="truncate text-[0.95cqw] font-semibold">B{String(number).padStart(2, "0")} · {cabinet.name || `Korpus ${number}`}</p>
              </div>
            </div>
            <div className="absolute overflow-hidden text-[0.74cqw] leading-tight text-[#34464f]" style={position(card.details)}>
              {information.map(([label, value]) => <p key={label} className="mb-[0.3cqw]"><strong>{label}:</strong> {value}</p>)}
              {!!functions.length && <p className="mt-[0.4cqw] font-bold">Funktionen / Innenausbau</p>}
              {functions.map((line, functionIndex) => <p key={functionIndex}>• {line}</p>)}
            </div>
          </div>
        );
      })}
      <PageFooter projectTitle={expose.cover.title || project?.title || "Projekt"} pageNumber={pageNumber} />
    </div>
  );
}

function CncProgramGraphic({ program }) {
  const plotRef = useRef(null);
  const [plotSize, setPlotSize] = useState({ width: 0, height: 0 });
  const graphic = useMemo(
    () => createCncProgramSvg(program, { showDimensions: false }),
    [program]
  );

  useEffect(() => {
    const element = plotRef.current;
    if (!element) return undefined;
    const updateSize = () => setPlotSize({ width: element.clientWidth, height: element.clientHeight });
    updateSize();
    if (typeof globalThis.ResizeObserver !== "function") {
      globalThis.addEventListener?.("resize", updateSize);
      return () => globalThis.removeEventListener?.("resize", updateSize);
    }
    const observer = new globalThis.ResizeObserver(updateSize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const sourceWidth = Math.max(1, Number(program.part.L) || graphic.width || 1);
  const sourceHeight = Math.max(1, Number(program.part.B) || graphic.height || 1);
  const scale = plotSize.width > 0 && plotSize.height > 0
    ? Math.min(plotSize.width / sourceWidth, plotSize.height / sourceHeight)
    : 0;
  const fitted = scale > 0
    ? {
        x: (plotSize.width - sourceWidth * scale) / 2,
        y: (plotSize.height - sourceHeight * scale) / 2,
        width: sourceWidth * scale,
        height: sourceHeight * scale
      }
    : null;

  return (
    <div className="relative mt-[0.5%] min-h-0 flex-1">
      <div ref={plotRef} className="absolute bottom-[2.8cqw] left-[3cqw] right-[0.5cqw] top-[0.3cqw]">
        {fitted ? (
          <>
            <img src={svgDataUrl(graphic.svg)} alt="" className="absolute select-none" style={{ left: fitted.x, top: fitted.y, width: fitted.width, height: fitted.height }} />
            <div className="absolute border-t border-[#17242b]" style={{ left: fitted.x, top: `calc(${fitted.y + fitted.height}px + 0.4cqw)`, width: fitted.width }}>
              <span className="absolute -top-[0.35cqw] left-0 h-[0.7cqw] border-l border-[#17242b]" />
              <span className="absolute -top-[0.35cqw] right-0 h-[0.7cqw] border-r border-[#17242b]" />
            </div>
            <span className="absolute whitespace-nowrap text-[0.62cqw] font-semibold text-[#17242b]" style={{ left: fitted.x + fitted.width / 2, top: `calc(${fitted.y + fitted.height}px + 0.75cqw)`, transform: "translateX(-50%)" }}>{program.part.L} mm</span>
            <div className="absolute border-l border-[#17242b]" style={{ left: `calc(${fitted.x}px - 0.45cqw)`, top: fitted.y, height: fitted.height }}>
              <span className="absolute -left-[0.35cqw] top-0 w-[0.7cqw] border-t border-[#17242b]" />
              <span className="absolute -left-[0.35cqw] bottom-0 w-[0.7cqw] border-b border-[#17242b]" />
            </div>
            <span className="absolute whitespace-nowrap text-[0.62cqw] font-semibold text-[#17242b]" style={{ left: `calc(${fitted.x}px - 1.15cqw)`, top: fitted.y + fitted.height / 2, transform: "translate(-50%, -50%) rotate(-90deg)" }}>{program.part.B} mm</span>
          </>
        ) : (
          <img src={svgDataUrl(graphic.svg)} alt="" className="h-full w-full object-contain" />
        )}
      </div>
    </div>
  );
}

function CncPage({ page, expose, project, pageNumber }) {
  const minimalTemplate = page.templateId === "minimal";
  const columns = page.programs.length <= 2 ? page.programs.length || 1 : 2;
  const contentStyle = page.templateId === "info"
    ? { left: "4%", top: "17%", width: "69%", height: "75%" }
    : page.templateId === "info-horizontal"
      ? { left: "4%", top: "17%", width: "92%", height: "51%" }
      : { left: "4%", top: "17%", width: "92%", height: "75%" };
  return (
    <div className="relative h-full w-full overflow-hidden bg-white p-[4%] text-[#1d2b33]" style={{ containerType: "inline-size" }}>
      <p className={`text-[0.8cqw] font-bold uppercase tracking-[0.15em] ${minimalTemplate ? "text-[#65747b]" : "text-[#aa6239]"}`}>{page.section}</p>
      <h3 className="mt-[1%] text-[2cqw] font-semibold">CNC-Programme</h3>
      <p className="mt-[0.6%] text-[0.85cqw] text-[#69757a]">Kompakte Linienansichten mit Außenmaßen und vorhandenen Bearbeitungen.</p>
      {page.templateId === "info" && <div className="absolute left-[75.4%] top-[17%] h-[76%] w-[0.7%] rounded-full bg-[#e4ddd1]" />}
      {page.templateId === "info-horizontal" && <div className="absolute left-[4%] right-[4%] top-[70.5%] h-[0.7%] rounded-full bg-[#e4ddd1]" />}
      <div className="absolute grid gap-[0.7%]" style={{ ...contentStyle, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {page.programs.map((program) => {
          return (
            <div key={program.id} className={`flex min-h-0 flex-col overflow-hidden rounded-sm border-[0.5px] border-[#ddd9d2] bg-white p-[1.2%] ${page.templateId === "minimal" ? "" : "shadow-[inset_0_2px_0_#d3a17c]"}`}>
              <div className="flex items-start justify-between gap-[3%]">
                <div className="min-w-0"><p className="truncate text-[0.85cqw] font-semibold">{program.label}</p><p className="mt-[1%] truncate text-[0.55cqw] text-[#758188]">{program.cabinetNames.join(", ") || "CNC-Programm"}</p></div>
                <span className="shrink-0 rounded bg-[#f1ede6] px-[2%] py-[1%] text-[0.5cqw] font-semibold text-[#78563f]">{program.quantity}×</span>
              </div>
              <CncProgramGraphic program={program} />
              <p className="mt-[1%] text-center text-[0.8cqw] font-semibold text-[#4f5f67]">{program.part.L} × {program.part.B} × {program.part.D ?? program.part.Staerke ?? "–"} mm · {(program.part.CNC?.operations ?? []).length} Bearbeitungen</p>
            </div>
          );
        })}
      </div>
      <PageFooter projectTitle={expose.cover.title || project?.title || "Projekt"} pageNumber={pageNumber} />
    </div>
  );
}

function ManualPage({ page, expose, project, pageNumber }) {
  const template = page.templateId ?? "title";
  const title = page.manual.title || page.label;
  const subtitle = page.manual.subtitle || "Projektunterlagen";
  return (
    <div className="relative h-full w-full overflow-hidden bg-white text-[#1b2a32]" style={{ containerType: "inline-size" }}>
      {template === "info" && <div className="absolute left-[75.4%] top-[17%] h-[76%] w-[0.7%] rounded-full bg-[#e4ddd1]" />}
      {template === "info-horizontal" && <div className="absolute left-[4%] right-[4%] top-[70.5%] h-[0.7%] rounded-full bg-[#e4ddd1]" />}
      <div className="absolute left-[4%] top-[5%] w-[88%]">
        <p className="text-[0.8cqw] font-bold uppercase tracking-[0.17em] text-[#aa6239]">{pageNumber == null ? "" : String(pageNumber).padStart(2, "0")} / {page.manual.eyebrow || "PROJEKTUNTERLAGEN"}</p>
        <p className="mt-[1%] whitespace-pre-wrap text-[0.9cqw] text-[#69757a]">{subtitle}</p>
      </div>
      {template === "title" && <h3 className="absolute left-[9%] top-[37%] w-[78%] whitespace-pre-wrap text-[3.4cqw] font-semibold leading-tight">{title}</h3>}
      <PageFooter projectTitle={expose.cover.title || project?.title || "Projekt"} pageNumber={pageNumber} />
    </div>
  );
}

function PartsPage({ page, expose, project, pageNumber }) {
  return (
    <div className="relative h-full w-full overflow-hidden bg-white" style={{ containerType: "inline-size" }}>
      {page.source
        ? <img src={page.source} alt={page.label} className="block h-full w-full object-contain" draggable="false" />
        : <p className="p-[5%] text-[2cqw] text-slate-500">{page.previewFailed ? "Teilelisten-Vorschau konnte nicht geladen werden." : "Teilelisten-Vorschau wird geladen …"}</p>}
      <PageFooter projectTitle={expose.cover.title || project?.title || "Projekt"} pageNumber={pageNumber} />
    </div>
  );
}

function NestingPagePreview({ page, expose, project, pageNumber }) {
  const { cutPage, plan } = page;
  const frames = getNestingDocumentLayout(page);
  const position = ({ x, y, width, height }) => ({
    left: `${100 * x / page.width}%`, top: `${100 * y / page.height}%`,
    width: `${100 * width / page.width}%`, height: `${100 * height / page.height}%`
  });
  return (
    <div className="relative h-full w-full overflow-hidden bg-white p-[4%] text-[#1d2b33]" style={{ containerType: "inline-size" }}>
      <p className="text-[0.8cqw] font-bold uppercase tracking-[0.15em] text-[#aa6239]">{page.section}</p>
      <h3 className="mt-[1%] text-[2cqw] font-semibold">{page.nestingSheet === "cuts" ? "Schnittfolge" : "Nesting & Schnittplan"}</h3>
      <p className="mt-[0.6%] text-[0.85cqw] text-[#69757a]">{page.label}{plan.thickness == null ? "" : ` · ${plan.thickness} mm`}</p>
      {frames.table && cutPage && (
        <div className="absolute flex flex-col overflow-hidden rounded border border-[#d1d1d1] bg-[#f6f5f2] p-[2cqw]" style={position(frames.table)}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[1.05cqw] font-semibold">Platte {plan.plateNumber}</p>
            <span className="text-[0.72cqw]">Folge {cutPage.pageIndex + 1}/{cutPage.pageCount}</span>
          </div>
          <p className="mt-[0.8cqw] text-[0.72cqw]">{plan.width} × {plan.height} mm · Schnitte {cutPage.startNumber || "–"}–{cutPage.endNumber || "–"} von {cutPage.totalCuts}</p>
          <div className={`mt-[1cqw] grid min-h-0 flex-1 gap-[0.65cqw] ${cutPage.columnCount === 2 ? "grid-cols-2" : "grid-cols-1"}`}>
            {cutPage.columns.map((column, index) => (
              <div key={index} className="grid min-h-0 content-start gap-[0.3cqw]"
                style={{ gridTemplateRows: `repeat(${Math.max(1, column.length)}, minmax(0, min(2.9cqw, 1fr)))` }}>
                {column.map(cut => (
                  <div key={cut.number} className="flex min-h-0 items-center gap-[0.4cqw] overflow-hidden rounded bg-white px-[0.35cqw] text-[0.68cqw] leading-tight">
                    <span className="min-w-[1.3cqw] rounded-full bg-[#21313a] px-[0.25cqw] text-center font-bold text-white">{cut.number}</span>
                    <span className="truncate">{cut.direction === "vertical" ? "V" : "H"} · {cut.position} mm · L {cut.length} mm{cut.stripId != null ? ` · ${cut.stripId}` : ""}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
      {frames.plan && <div className="absolute rounded border border-[#bbb] bg-white p-[1cqw]" style={position(frames.plan)}>
        <img src={page.nestingSvg} alt="Plattenplan mit Bauteil- und Schnittkennzeichnung" className="h-full w-full object-contain" />
      </div>}
      {frames.notes && <div className="absolute text-[0.78cqw]" style={position(frames.notes)}>
        <p>{plan.cuts.length ? `${plan.cuts.length} Schnitte · siehe Schnittfolge dieser Platte` : "Keine Schnitte vorhanden"}</p>
        <p className="mt-[0.5cqw] border-b border-[#a9a9a9]">Werkstattnotizen</p>
        <p className="mt-[1.7cqw] border-b border-[#a9a9a9]" />
      </div>}
      <PageFooter projectTitle={expose.cover.title || project?.title || "Projekt"} pageNumber={pageNumber} />
    </div>
  );
}

function GeneratedPageEditor(props) {
  const {
    page,
    expose,
    photos,
    companySettings,
    editable,
    selectedBlockId,
    setSelectedBlockId,
    readOnly,
    snapTolerance,
    onLayoutChange,
    onTextChange,
    insertTool,
    onCreateCustomBlock,
    children
  } = props;
  const pageRef = useRef(null);
  const [guides, setGuides] = useState(null);
  const { draft, drawingProps } = useBlockDrawing({
    page,
    pageRef,
    insertTool: editable && !readOnly ? insertTool : null,
    snapTolerance,
    onCreate: onCreateCustomBlock
  });
  const cabinetBlocks = page.kind === "cabinet"
    ? page.cabinets.map((cabinet, index) => ({
        id: `cabinetImage:${index}`,
        label: `Korpusansicht ${index + 1}`,
        type: "cabinet-view",
        cabinet
      }))
    : [];
  const cabinetFallbacks = getCabinetImageLayouts(page.templateId, cabinetBlocks.length);
  const cabinetLayouts = cabinetBlocks.map((block, index) => ({
    id: block.id,
    ...getExposeBlockLayout(expose, page.id, block.id, cabinetFallbacks[index])
  }));
  const allLayouts = [
    ...cabinetLayouts,
    ...customBlocksForPage(expose, page.id).map((block) => ({ id: block.id, ...block.layout }))
  ];

  return (
    <div
      ref={pageRef}
      className={`relative h-full w-full overflow-hidden bg-white ${insertTool ? "cursor-crosshair" : ""}`}
      onClick={() => { if (!insertTool) setSelectedBlockId(null); }}
      {...drawingProps}
    >
      <div className="absolute inset-0">{children}</div>
      {cabinetBlocks.map((block, index) => {
        const layout = cabinetLayouts[index];
        const graphic = createCabinetDocumentSvg(block.cabinet, { includeFront: page.cabinetDetail === "detail" && cabinetBlocks.length === 1 });
        return (
          <EditableBlock
            key={block.id}
            page={page}
            block={block}
            layout={layout}
            allLayouts={allLayouts}
            selected={editable && selectedBlockId === block.id}
            readOnly={!editable || readOnly}
            snapTolerance={snapTolerance}
            pageRef={pageRef}
            onSelect={setSelectedBlockId}
            onLayoutChange={(next) => onLayoutChange(block.id, next)}
            onGuidesChange={setGuides}
          >
            <div className="h-full w-full bg-white">
              <img src={svgDataUrl(graphic.svg)} alt={block.label} draggable="false" className="h-full w-full select-none object-contain" />
            </div>
          </EditableBlock>
        );
      })}
      <CustomBlocks
        page={page}
        expose={expose}
        photos={photos}
        companySettings={companySettings}
        editable={editable}
        selectedBlockId={selectedBlockId}
        setSelectedBlockId={setSelectedBlockId}
        readOnly={readOnly}
        snapTolerance={snapTolerance}
        pageRef={pageRef}
        baseLayouts={cabinetLayouts}
        onLayoutChange={onLayoutChange}
        onTextChange={onTextChange}
        onGuidesChange={setGuides}
      />
      <DrawingDraft page={page} draft={draft} />
      {guides?.x != null && <div className="pointer-events-none absolute inset-y-0 z-50 w-px bg-[#51b8f2]" style={{ left: `${guides.x / page.width * 100}%` }} />}
      {guides?.y != null && <div className="pointer-events-none absolute inset-x-0 z-50 h-px bg-[#51b8f2]" style={{ top: `${guides.y / page.height * 100}%` }} />}
    </div>
  );
}

function ContentsPage({ page, pageNumber }) {
  return (
    <div className="relative h-full bg-white px-[4%] pt-[4%] text-[#24333b]" style={{ containerType: "inline-size" }}>
      <h3 className="text-[2.15cqw] font-semibold">{page.label}</h3>
      <ol className="mt-[4%] space-y-[0.65cqw] text-[1.13cqw]">
        {page.entries.map(entry => (
          <li key={entry.pageId} className="flex items-center justify-between border-b border-[#e1e1e1] pb-[0.3cqw]">
            {entry.label}<span className="tabular-nums">{entry.pageNumber}</span>
          </li>
        ))}
      </ol>
      <PageFooter pageNumber={pageNumber} />
    </div>
  );
}

function PageCanvas(props) {
  const { page, expose, project, materials, pageNumber } = props;
  if (page.kind === "contents") return <ContentsPage page={page} pageNumber={pageNumber} />;
  if (page.kind === "cover") return <CoverPage {...props} />;
  if (page.kind === "visual") return <VisualPage {...props} />;
  const content = page.kind === "cabinet"
    ? <CabinetPage page={page} expose={expose} project={project} materials={materials} pageNumber={pageNumber} />
    : page.kind === "parts"
      ? <PartsPage page={page} expose={expose} project={project} pageNumber={pageNumber} />
      : page.kind === "cnc"
        ? <CncPage page={page} expose={expose} project={project} pageNumber={pageNumber} />
        : page.kind === "manual"
          ? <ManualPage page={page} expose={expose} project={project} pageNumber={pageNumber} />
          : page.kind === "data"
            ? <div className="p-[5%] text-[2cqw] font-semibold text-[#23343d]" style={{ containerType: "inline-size" }}>
                {page.label}<PageFooter projectTitle={project?.title} pageNumber={pageNumber} />
              </div>
            : <NestingPagePreview page={page} expose={expose} project={project} pageNumber={pageNumber} />;
  return <GeneratedPageEditor {...props}>{content}</GeneratedPageEditor>;
}

function SectionSwitch({ label, checked, disabled, onChange }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-[11px] text-[#9eafba] hover:bg-[#1c2932]">
      <span>{label}</span>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} className="size-3.5 accent-[#5f9cc4]" />
    </label>
  );
}

function PropertiesPanel({
  page,
  selectedBlock,
  layout,
  readOnly,
  insertTool,
  onInsertToolChange,
  onTemplateChange,
  showFooter,
  onFooterChange,
  onManualPageChange,
  onPageOrientationChange,
  onRemoveManualPage,
  onCncProgramsPerPageChange,
  onCabinetOptionsChange,
  onNestingStyleChange,
  metadataValues,
  onMetadataChange,
  onAddCabinetDetail,
  sourceOptions,
  onSourceChange,
  profileId,
  onLayoutChange,
  onReset,
  onRemove,
  onChooseImage,
  onQrWholePdfChange,
  qrBusy,
  qrError,
  textValue,
  onTextChange
}) {
  if (!page) {
    return (
      <aside className="flex h-full flex-col border-l border-[#2a3741] bg-[#172029] p-5 text-center">
        <div className="mx-auto mt-8 flex size-11 items-center justify-center rounded-full border border-[#344a57] bg-[#1d2b35] text-[#6f91a6]"><AufmasIcon name="plan" /></div>
        <p className="mt-3 text-sm font-semibold text-[#c3d0d8]">Gesamtansicht</p>
        <p className="mt-1 text-xs leading-relaxed text-[#687b88]">Klicke eine Seite an, um sie einzeln und ohne Scrollen zu bearbeiten.</p>
      </aside>
    );
  }

  if (!selectedBlock || !layout) {
    return (
      <aside className="flex h-full min-h-0 flex-col overflow-hidden border-l border-[#2a3741] bg-[#172029]">
        <div className="shrink-0 border-b border-[#2a3741] px-4 py-4">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#718391]">Seiteneigenschaften</p>
          <h3 className="mt-1 text-sm font-semibold text-[#e1eaf0]">{page.label}</h3>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
            {["cover", "contents"].includes(page.kind) && (
              <fieldset className="space-y-2 rounded border border-[#31434e] p-3 text-xs text-[#b8c7d0]" disabled={readOnly}>
                <legend className="px-1">Dokumentdaten</legend>
                {[["title", "Dokumenttitel", "text"], ["projectNumber", "Projektkennung", "text"],
                  ["created", "Erstellungsdatum", "date"], ["revision", "Revision", "text"]].map(([key, label, type]) => (
                  <label key={key} className="block">{label}
                    <input className={POSITION_INPUT} type={type} value={metadataValues[key] ?? ""}
                      maxLength={key === "title" ? 140 : 50} onChange={event => onMetadataChange({ [key]: event.target.value })} />
                  </label>
                ))}
                <label className="block">Dokumentstatus
                  <select className={POSITION_INPUT} value={metadataValues.status ?? "draft"}
                    onChange={event => onMetadataChange({ status: event.target.value })}>
                    {Object.entries(DOCUMENT_STATUSES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>
                </label>
                <SectionSwitch label="Inhaltsverzeichnis erstellen" checked={metadataValues.tableOfContents === true}
                  disabled={readOnly} onChange={tableOfContents => onMetadataChange({ tableOfContents })} />
              </fieldset>
            )}
            {!['parts', 'nesting', 'data', 'contents'].includes(page.kind) && <div className="rounded-lg border border-[#31434e] bg-[#111a21] p-3">
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8395a1]">Vorlagenmanager</p>
              <label className="mt-3 block text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6f828e]">
                Seitenvorlage
                <select value={page.templateId ?? "info"} disabled={readOnly} onChange={(event) => onTemplateChange(event.target.value)} className={`${POSITION_INPUT} normal-case tracking-normal`}>
                  {getExposeTemplates(page).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
              {page.kind === "visual" && (
                <div className="mt-3 grid grid-cols-3 gap-1">
                  {getExposeTemplates(page).map(([id, label]) => (
                    <button key={id} type="button" title={label} aria-label={label} aria-pressed={page.templateId === id}
                      onClick={() => onTemplateChange(id)} disabled={readOnly}
                      className={`rounded border p-1 ${page.templateId === id ? "border-[#62b5e8]" : "border-[#344651]"}`}>
                      <TemplateThumbnail templateId={id} />
                    </button>
                  ))}
                </div>
              )}
              {page.templateId === "full-bleed" &&
                <SectionSwitch label="Fußzeile" checked={showFooter} disabled={readOnly} onChange={onFooterChange} />}
              {page.kind === "cabinet" && (
                <div className="mt-3 space-y-3 text-[10px] text-[#aebdc6]">
                  <label className="block">Korpusse pro Seite (Profil)
                    <select className={POSITION_INPUT} value={page.cabinetsPerPage} disabled={readOnly}
                      onChange={event => onCabinetOptionsChange({ cabinetsPerPage: Number(event.target.value) })}>
                      {[1, 2, 3, 4].map(count => <option key={count}>{count}</option>)}
                    </select>
                  </label>
                  <label className="block">Korpusse auf diesem Blatt
                    <select className={POSITION_INPUT} value={page.cabinetPageSize ?? ""} disabled={readOnly}
                      onChange={event => onCabinetOptionsChange({ pageSize: event.target.value })}>
                      <option value="">Profilstandard</option>
                      {[1, 2, 3, 4].map(count => <option key={count}>{count}</option>)}
                    </select>
                  </label>
                  <label className="block">Detaillierung
                    <select className={POSITION_INPUT} value={page.cabinetDetail} disabled={readOnly}
                      onChange={event => onCabinetOptionsChange({ cabinetDetail: event.target.value })}>
                      <option value="overview">Übersicht</option><option value="detail">Detail</option>
                    </select>
                  </label>
                  <label className="block">Detailseite hinzufügen
                    <select className={POSITION_INPUT} value="" disabled={readOnly}
                      onChange={event => onAddCabinetDetail(event.target.value)}>
                      <option value="" disabled>Korpus wählen</option>
                      {page.cabinets.filter(cabinet => cabinet.id != null).map(cabinet =>
                        <option key={cabinet.id} value={cabinet.id}>{cabinet.name || "Korpus"}</option>)}
                    </select>
                  </label>
                </div>
              )}
              {page.kind === "cnc" && (
                <label className="mt-3 block text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6f828e]">
                  CNC-Programme pro Seite
                  <select value={page.programsPerPage ?? ""} disabled={readOnly} onChange={(event) => onCncProgramsPerPageChange(Number(event.target.value))} className={`${POSITION_INPUT} normal-case tracking-normal`}>
                    {[1, 2, 4, 6, 8].map((count) => <option key={count} value={count}>{count} Programme</option>)}
                  </select>
                </label>
              )}
              {page.kind === "manual" && (
                <div className="mt-3 space-y-2">
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6f828e]">
                    Seitenformat
                    <select value={page.manual.orientation ?? "landscape"} disabled={readOnly} onChange={(event) => onPageOrientationChange(event.target.value)} className={`${POSITION_INPUT} normal-case tracking-normal`}>
                      <option value="landscape">Querformat · A4</option>
                      <option value="portrait">Hochformat · A4</option>
                    </select>
                  </label>
                  {[
                    ["label", "Seitenname"],
                    ["eyebrow", "Seitendefinition"],
                    ...(page.templateId === "title" ? [["title", "Titel"]] : []),
                    ["subtitle", "Unterüberschrift"]
                  ].map(([key, label]) => (
                    <label key={key} className="block text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6f828e]">
                      {label}
                      {key === "subtitle" ? (
                        <textarea value={page.manual[key] ?? ""} disabled={readOnly} onChange={(event) => onManualPageChange({ [key]: event.target.value })} rows="3" className={`${POSITION_INPUT} resize-y normal-case tracking-normal`} />
                      ) : (
                        <input value={page.manual[key] ?? ""} disabled={readOnly} onChange={(event) => onManualPageChange({ [key]: event.target.value })} className={`${POSITION_INPUT} normal-case tracking-normal`} />
                      )}
                    </label>
                  ))}
                  <button type="button" disabled={readOnly} onClick={onRemoveManualPage} className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-[#704744] px-3 py-2 text-xs font-semibold text-[#e2aaa5] hover:bg-[#321f20] disabled:opacity-40"><AufmasIcon name="trash" className="size-4" /> Seite entfernen</button>
                </div>
              )}
            </div>}
            {page.kind === "nesting" && (
              <label className="block text-xs text-[#b8c7d0]">Nesting-Layout (Profil)
                <select className={POSITION_INPUT} value={page.nestingStyle} disabled={readOnly}
                  onChange={event => onNestingStyleChange(event.target.value)}>
                  {Object.entries(NESTING_DOCUMENT_STYLES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
            )}
            {page.kind !== "contents" && <>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#748591]">Werkzeuge</p>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#718491]">Werkzeug wählen und den neuen Bereich direkt auf der A4-Seite aufziehen.</p>
            </div>
            <div className={`grid gap-2 ${['cover', 'manual'].includes(page.kind) ? "grid-cols-2" : "grid-cols-3"}`}>
              {[
                ["text", "edit", "Textfeld"],
                ["image", "image", "Bild"],
                ["logo", "photo", "Logo"],
                ["materials", "plan", DATA_BLOCK_TYPES.materials],
                ["cabinetInfo", "plan", DATA_BLOCK_TYPES.cabinetInfo],
                ["front", "image", DATA_BLOCK_TYPES.front],
                ...(profileId !== "customer" ? [["note", "edit", "Technische Notiz"]] : []),
                ...(['cover', 'manual', 'cabinet'].includes(page.kind) ? [["project-qr", "qr", "QR zur Projektseite"]] : []),
                ...(['cover', 'manual'].includes(page.kind) && profileId !== "customer" ? [["qr", "qr", "Projekt-QR"]] : [])
              ].map(([id, icon, label]) => (
                <button
                  key={id}
                  type="button"
                  disabled={readOnly}
                  onClick={() => onInsertToolChange(insertTool === id ? null : id)}
                  className={`flex min-w-0 flex-col items-center gap-1.5 rounded-md border px-1 py-3 text-[10px] font-semibold transition disabled:opacity-40 ${insertTool === id ? "border-[#62b5e8] bg-[#26485c] text-white" : "border-[#344651] bg-[#10181f] text-[#a9bac5] hover:border-[#52758a] hover:bg-[#1e303b]"}`}
                  aria-pressed={insertTool === id}
                >
                  <AufmasIcon name={icon} className="size-4" />
                  {label}
                </button>
              ))}
            </div>
            {qrError && <p role="alert" className="rounded-md border border-[#704744] bg-[#321f20] px-3 py-2 text-[10px] leading-relaxed text-[#e2aaa5]">{qrError}</p>}
            {qrBusy && <p className="rounded-md border border-[#42667b] bg-[#1c3340] px-3 py-2 text-[10px] text-[#b9d8e8]">Projekt-QR-Code wird signiert …</p>}
            {insertTool && <p className="rounded-md border border-[#42667b] bg-[#1c3340] px-3 py-2 text-[10px] leading-relaxed text-[#b9d8e8]">Auf der Seite ziehen oder klicken, um {customBlockLabel(insertTool)} einzufügen. Erneutes Anklicken bricht ab.</p>}
            </>}
        </div>
      </aside>
    );
  }

  const updateNumber = (key, value) => {
    const parsed = Number.parseFloat(String(value).replace(",", "."));
    if (Number.isFinite(parsed)) onLayoutChange({ ...layout, [key]: parsed });
  };
  const selectedFontSize = clamp(Number(layout.fontSize ?? selectedBlock.defaultFontSize) || 9, 5, 36);
  return (
    <aside className="flex h-full min-h-0 flex-col border-l border-[#2a3741] bg-[#172029]">
      <div className="shrink-0 border-b border-[#2a3741] px-4 py-4">
        <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#718391]">Ausgewähltes Objekt</p>
        <h3 className="mt-1 text-sm font-semibold text-[#e1eaf0]">{selectedBlock.label}</h3>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <div className="grid grid-cols-2 gap-3">
          {[["x", "X"], ["y", "Y"], ["width", "Breite"], ["height", "Höhe"]].map(([key, label]) => (
            <label key={key} className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#748591]">
              {label} · mm
              <input type="number" step="0.5" value={Math.round(layout[key] * 10) / 10} disabled={readOnly} onChange={(event) => updateNumber(key, event.target.value)} className={POSITION_INPUT} />
            </label>
          ))}
        </div>
        {isDocumentDataBlock(selectedBlock) && (
          <label className="block text-[10px] text-[#aebdc6]">Datenquelle
            <select className={POSITION_INPUT} value={selectedBlock.sourceRef ? JSON.stringify(selectedBlock.sourceRef) : ""}
              disabled={readOnly} onChange={event => onSourceChange(event.target.value ? JSON.parse(event.target.value) : null)}>
              <option value="">Quelle wählen</option>
              {sourceOptions.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
        )}
        {selectedBlock.type === "image" && layout.cropX != null && (
          <div className="space-y-3 border-t border-[#2a3741] pt-4">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#748591]">Bildausschnitt</p>
            <label className="block text-[10px] text-[#82939f]">Bildmodus
              <select value={layout.fit ?? "contain"} disabled={readOnly} className={POSITION_INPUT}
                onChange={event => onLayoutChange({ ...layout, fit: event.target.value })}>
                <option value="contain">Einpassen</option><option value="cover">Formatfüllend mit Beschnitt</option>
              </select>
            </label>
            {[["zoom", "Vergrößerung", 1, 4, 0.05], ["cropX", "Ausschnitt horizontal", 0, 100, 1], ["cropY", "Ausschnitt vertikal", 0, 100, 1]].map(([key, label, min, max, step]) => (
              <label key={key} className="block text-[10px] text-[#82939f]">
                <span className="flex justify-between"><span>{label}</span><span>{key === "zoom" ? `${Math.round(layout[key] * 100)} %` : `${Math.round(layout[key])} %`}</span></span>
                <input type="range" min={min} max={max} step={step} value={layout[key]} disabled={readOnly} onChange={(event) => updateNumber(key, event.target.value)} className="mt-2 w-full accent-[#5f9cc4]" />
              </label>
            ))}
          </div>
        )}
        {selectedBlock.type === "image" && (
          <button type="button" disabled={readOnly} onClick={onChooseImage} className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-[#47718a] bg-[#203b4b] px-3 py-2.5 text-xs font-semibold text-[#d4e9f4] hover:bg-[#294b5f] disabled:opacity-40">
            <AufmasIcon name="image" className="size-4" /> Bild aus Projektbildern wählen
          </button>
        )}
        {selectedBlock.type === "text" && (
          <div className="space-y-4 border-t border-[#2a3741] pt-4">
            <label className="block text-[10px] font-semibold uppercase tracking-[0.12em] text-[#748591]">
              <span className="flex items-center justify-between"><span>Schriftgröße</span><span>{selectedFontSize} pt</span></span>
              <input aria-label="Schriftgröße" type="range" min="5" max="36" step="0.5" value={selectedFontSize} disabled={readOnly} onChange={(event) => updateNumber("fontSize", event.target.value)} className="mt-2 w-full accent-[#5f9cc4]" />
            </label>
            <label className="block text-[10px] font-semibold uppercase tracking-[0.12em] text-[#748591]">
              Text
              <textarea rows="7" value={textValue} disabled={readOnly} onChange={(event) => onTextChange(event.target.value)} className={`${POSITION_INPUT} resize-y normal-case leading-relaxed tracking-normal`} />
            </label>
          </div>
        )}
        {selectedBlock.type === "qr" && selectedBlock.qrKind !== "projectLink" && (
          <div className="space-y-3 border-t border-[#2a3741] pt-4">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#748591]">QR-Zuordnung</p>
            <label className="flex cursor-pointer items-start gap-2 rounded-md border border-[#344651] bg-[#10181f] p-3 text-[11px] leading-relaxed text-[#a9bac5]">
              <input type="checkbox" className="mt-0.5 size-3.5 accent-[#5f9cc4]" checked={selectedBlock.wholePdf === true} disabled={readOnly || qrBusy} onChange={(event) => onQrWholePdfChange(event.target.checked)} />
              <span><span className="block font-semibold text-[#dfe9ef]">Gesamte PDF zuordnen</span>Beim Scannen wird die vollständige Exposé-PDF diesem Projekt zugeordnet. Ohne Flag gilt der QR nur für das zugehörige Dokument.</span>
            </label>
            {qrBusy && <p className="text-[10px] text-[#b9d8e8]">QR-Code wird mit dem neuen Flag aktualisiert …</p>}
            {qrError && <p role="alert" className="text-[10px] text-[#e2aaa5]">{qrError}</p>}
          </div>
        )}
        <button type="button" disabled={readOnly} onClick={onReset} className="w-full rounded-md border border-[#3a4c57] px-3 py-2 text-xs font-semibold text-[#aab9c3] hover:bg-[#202e37] disabled:opacity-40">Position und Größe zurücksetzen</button>
        {selectedBlock.custom && (
          <button type="button" disabled={readOnly} onClick={onRemove} className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-[#704744] px-3 py-2 text-xs font-semibold text-[#e2aaa5] hover:bg-[#321f20] disabled:opacity-40">
            <AufmasIcon name="trash" className="size-4" /> Objekt entfernen
          </button>
        )}
        <p className="text-[10px] leading-relaxed text-[#5f727e]">Blöcke rasten am 5-mm-Raster, an Seitenrändern und an anderen Objekten ein. Die Fangweite kommt aus den Line-Lock-Einstellungen des Aufmaßes; Alt deaktiviert Snapping kurzzeitig.</p>
      </div>
    </aside>
  );
}

export default function ExposeView({
  value,
  onChange,
  profileId = "default",
  onProfileChange,
  onProfileReset,
  project,
  photos,
  views,
  planPages = {},
  objects = [],
  dxfLayers = {},
  cabinets = [],
  partsList = [],
  partsListPdfPages = [],
  nesting = [],
  materials = [],
  companySettings,
  readOnly = false,
  saveStatus = "saved",
  onPrint,
  printing = false,
  onRequestImage,
  focusPageId = null,
  focusBlockId = null,
  lineLockThresholdCm = 5,
  measurementLabelOffsetY = -30,
  cacheKey = null
}) {
  const config = useMemo(() => normalizeExpose(value), [value]);
  const [activePageId, setActivePageId] = useState(focusPageId ?? config.activePageId ?? null);
  const [selectedBlockId, setSelectedBlockId] = useState(focusBlockId);
  const [insertTool, setInsertTool] = useState(null);
  const [printDialogOpen, setPrintDialogOpen] = useState(false);
  const [qrBusy, setQrBusy] = useState(false);
  const [qrError, setQrError] = useState("");
  const [pageZoom, setPageZoom] = useState(1);
  const [editing, setEditing] = useState(() => !readOnly);
  const [workspaceSize, setWorkspaceSize] = useState({ width: 900, height: 620 });
  const workspaceRef = useRef(null);
  const viewAssets = useMemo(() => buildMeasurementDocumentAssets({
    views, objects, planPages, dxfLayers, labelOffset: measurementLabelOffsetY
  }), [views, objects, planPages, dxfLayers, measurementLabelOffsetY]);
  const manifest = useMemo(() => {
    const dependencies = [config, photos, viewAssets, cabinets, partsList, partsListPdfPages, nesting, materials];
    return cachedExposePages(cacheKey, dependencies, () => buildDocumentPages({
      expose: config, images: photos.filter(isPerspectivePhoto), viewAssets, cabinets,
      partsList, partsPages: partsListPdfPages, nesting, materials
    }));
  }, [cacheKey, config, photos, viewAssets, cabinets, partsList, partsListPdfPages, nesting, materials]);
  const { expose, printPages } = manifest;
  const metadata = getDocumentMetadata(expose, project);
  const pages = editing ? manifest.pages : printPages;
  useEffect(() => {
    if (manifest.migrated && !readOnly) onChange(manifest.expose);
  }, [manifest, onChange, readOnly]);
  const printedNumbers = new Map(printPages.map(page => [page.id, page.pageNumber]));
  const activePage = pages.find((page) => page.id === activePageId) ?? null;
  const activePageIndex = activePage ? pages.indexOf(activePage) : -1;
  const editorReadOnly = readOnly || !editing;
  const snapTolerance = clamp((Number(lineLockThresholdCm) || 0) * 10, 0, 50);
  const basePageWidth = (activePage?.width ?? PAGE_WIDTH) * PAGE_RENDER_SCALE;
  const basePageHeight = (activePage?.height ?? PAGE_HEIGHT) * PAGE_RENDER_SCALE;
  const fitScale = activePage
    ? Math.max(0.05, Math.min(
        (workspaceSize.width - 40) / basePageWidth,
        (workspaceSize.height - 40) / basePageHeight
      ))
    : 1;
  const displayScale = fitScale * pageZoom;
  const scaledPageWidth = basePageWidth * displayScale;
  const scaledPageHeight = basePageHeight * displayScale;

  useEffect(() => {
    if (readOnly) setEditing(false);
  }, [readOnly]);

  const finishEditing = () => {
    setEditing(false);
    setActivePageId(null);
    setSelectedBlockId(null);
    setInsertTool(null);
  };

  const movePreview = (direction) => {
    if (!pages.length) return;
    const nextIndex = clamp((activePageIndex < 0 ? 0 : activePageIndex) + direction, 0, pages.length - 1);
    setActivePageId(pages[nextIndex]?.id ?? null);
  };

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
  }, [activePageId]);

  useEffect(() => {
    const element = workspaceRef.current;
    if (!element || !activePageId) return undefined;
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
  }, [activePageId]);

  const updateExpose = (patch) => onChange({ ...expose, ...patch, version: 2 });
  const updateSection = (id, enabled) => updateExpose({
    sections: { ...expose.sections, [id]: enabled }
  });
  const pageEnabled = (page) => page.enabled;
  const choosePage = id => {
    setActivePageId(id);
    setSelectedBlockId(null);
    setInsertTool(null);
    if (!editorReadOnly) updateExpose({ activePageId: id });
  };
  const setPrintSelection = (selected, enabled) => {
    const disabled = new Set(expose.disabledPageIds);
    const images = new Set(expose.selectedImageIds);
    const views = new Set(expose.selectedViewIds);
    const sections = { ...expose.sections };
    selected.forEach(page => {
      if (!enabled) {
        disabled.add(page.id);
        return;
      }
      disabled.delete(page.id);
      // Re-enable a chapter when an explicit bulk action includes one of its pages.
      if (sections[page.chapter] === false) {
        sections[page.chapter] = true;
        manifest.pages.filter(candidate => candidate.chapter === page.chapter).forEach(candidate => disabled.add(candidate.id));
        disabled.delete(page.id);
      }
      if (page.defaultEnabled === false) (page.visualKind === "image" ? images : views).add(page.assetId);
    });
    updateExpose({ disabledPageIds: [...disabled], selectedImageIds: [...images], selectedViewIds: [...views], sections });
  };
  const togglePage = (page, enabled) => setPrintSelection([page], enabled);

  const updateBlockLayout = (pageId, blockId, layout) => {
    const customBlocks = customBlocksForPage(expose, pageId);
    if (customBlocks.some((block) => block.id === blockId)) {
      updateExpose({
        customBlocks: {
          ...expose.customBlocks,
          [pageId]: customBlocks.map((block) => block.id === blockId ? { ...block, layout } : block)
        }
      });
      return;
    }
    const pageLayout = expose.pageLayouts[pageId] ?? {};
    updateExpose({
      pageLayouts: {
        ...expose.pageLayouts,
        [pageId]: {
          ...pageLayout,
          blocks: {
            ...(pageLayout.blocks ?? {}),
            [blockId]: layout
          }
        }
      }
    });
  };

  const resetBlockLayout = (pageId, blockId) => {
    const customBlocks = customBlocksForPage(expose, pageId);
    const customBlock = customBlocks.find((block) => block.id === blockId);
    if (customBlock) {
      updateExpose({
        customBlocks: {
          ...expose.customBlocks,
          [pageId]: customBlocks.map((block) => block.id === blockId
            ? { ...block, layout: { ...(block.defaultLayout ?? block.layout) } }
            : block)
        }
      });
      return;
    }
    const pageLayout = expose.pageLayouts[pageId];
    if (!pageLayout?.blocks?.[blockId]) return;
    const blocks = { ...pageLayout.blocks };
    delete blocks[blockId];
    updateExpose({
      pageLayouts: {
        ...expose.pageLayouts,
        [pageId]: { ...pageLayout, blocks }
      }
    });
  };

  const updateBlockText = (page, blockId, text) => {
    const customBlocks = customBlocksForPage(expose, page.id);
    if (customBlocks.some((block) => block.id === blockId)) {
      updateExpose({
        customBlocks: {
          ...expose.customBlocks,
          [page.id]: customBlocks.map((block) => block.id === blockId ? { ...block, text } : block)
        }
      });
      return;
    }
    if (page.kind === "cover") {
      const key = {
        eyebrow: "eyebrow",
        leftTitle: "title",
        rightTitle: "title",
        subtitle: "subtitle",
        status: "status",
        description: "description"
      }[blockId];
      if (key) updateExpose({
        ...(key === "title" && Object.hasOwn(expose.documentMetadata ?? {}, "title")
          ? { documentMetadata: { ...expose.documentMetadata, title: text } } : {}),
        cover: { ...expose.cover, [key]: text },
        coverTextOverrides: { ...expose.coverTextOverrides, [key]: text }
      });
      return;
    }
    if (page.kind === "visual") {
      const current = expose.assetText[page.assetId] ?? {};
      updateExpose({
        assetText: {
          ...expose.assetText,
          [page.assetId]: {
            ...current,
            [blockId === "title" ? "title" : "text"]: text
          }
        }
      });
    }
  };

  const createProjectQr = async (wholePdf) => {
    const projectId = project?.id ?? project?._id;
    if (!projectId) throw new Error("Das Projekt besitzt noch keine ID und kann keinen QR-Code erhalten.");
    const { data } = await axios.post("/api/paperless/qr", {
      targetType: "project",
      targetId: projectId,
      documentType: "Exposé",
      title: expose.cover.title || project?.title || project?.name || "Projekt-Exposé",
      wholePdf
    });
    const qrDataUrl = await QRCode.toDataURL(data.value, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 720
    });
    return { qrValue: data.value, qrPayload: data.payload, qrDataUrl, wholePdf };
  };

  const createCustomBlock = async (page, type, layout) => {
    const id = `custom:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
    const blockLayout = isDocumentTextBlock({ type }) ? { ...layout, fontSize: 9 } : layout;
    let qr = {};
    if (["qr", "project-qr"].includes(type)) {
      setQrBusy(true);
      setQrError("");
      try {
        if (type === "project-qr") {
          const value = getProjectDocumentUrl(window.location.origin, project?.id ?? project?._id);
          if (!value) throw new Error("Projektlink konnte nicht erzeugt werden.");
          qr = { qrKind: "projectLink", qrDataUrl: await QRCode.toDataURL(value, { errorCorrectionLevel: "M", margin: 4, width: 720 }) };
        } else {
          qr = await createProjectQr(true);
        }
      } catch (error) {
        setQrError(error.response?.data?.message || error.message || "Der Projekt-QR-Code konnte nicht erzeugt werden.");
        return;
      } finally {
        setQrBusy(false);
      }
    }
    const block = {
      id,
      type: type === "project-qr" ? "qr" : type,
      text: isDocumentTextBlock({ type }) ? "" : undefined,
      sourceRef: type === "materials" ? { kind: "project" } : undefined,
      imageId: null,
      layout: blockLayout,
      defaultLayout: blockLayout,
      ...qr
    };
    updateExpose({
      customBlocks: {
        ...expose.customBlocks,
        [page.id]: [...customBlocksForPage(expose, page.id), block]
      }
    });
    setSelectedBlockId(id);
    setInsertTool(null);
  };

  const removeCustomBlock = (pageId, blockId) => {
    updateExpose({
      customBlocks: {
        ...expose.customBlocks,
        [pageId]: customBlocksForPage(expose, pageId).filter((block) => block.id !== blockId)
      }
    });
    setSelectedBlockId(null);
  };

  const updatePageTemplates = (selected, templateId) => {
    const pageLayouts = { ...expose.pageLayouts };
    const pageTemplates = { ...expose.pageTemplates };
    const changed = new Set();
    for (const page of selected) {
      if (page.templateId === templateId) continue;
      const layout = pageLayouts[page.id] ?? {};
      const byTemplate = { ...layout.byTemplate, [page.templateId]: layout.blocks ?? {} };
      pageLayouts[page.id] = { ...layout, byTemplate, blocks: byTemplate[templateId] ?? {} };
      pageTemplates[page.id] = templateId;
      changed.add(page.id);
    }
    updateExpose({
      pageTemplates, pageLayouts,
      manualPages: expose.manualPages.map(page => changed.has(page.id) ? { ...page, templateId } : page)
    });
  };

  const updateCabinetOptions = ({ pageSize, ...options }) => {
    if (pageSize !== undefined && activePage?.anchor) {
      const cabinetPageSizes = { ...expose.cabinetPageSizes };
      if (pageSize) cabinetPageSizes[activePage.anchor] = Number(pageSize);
      else delete cabinetPageSizes[activePage.anchor];
      options.cabinetPageSizes = cabinetPageSizes;
    }
    updateExpose(options);
  };

  const updateManualPage = (pageId, patch) => updateExpose({
    manualPages: expose.manualPages.map((page) => page.id === pageId ? { ...page, ...patch } : page)
  });

  const updateManualPageOrientation = (pageId, orientation) => {
    const nextOrientation = orientation === "portrait" ? "portrait" : "landscape";
    const manualPage = expose.manualPages.find((page) => page.id === pageId);
    const previousOrientation = manualPage?.orientation === "portrait" ? "portrait" : "landscape";
    if (!manualPage || previousOrientation === nextOrientation) return;
    const previousWidth = previousOrientation === "portrait" ? PAGE_HEIGHT : PAGE_WIDTH;
    const previousHeight = previousOrientation === "portrait" ? PAGE_WIDTH : PAGE_HEIGHT;
    const nextWidth = nextOrientation === "portrait" ? PAGE_HEIGHT : PAGE_WIDTH;
    const nextHeight = nextOrientation === "portrait" ? PAGE_WIDTH : PAGE_HEIGHT;
    const scaleLayout = (blockLayout) => blockLayout ? {
      ...blockLayout,
      x: blockLayout.x * nextWidth / previousWidth,
      y: blockLayout.y * nextHeight / previousHeight,
      width: blockLayout.width * nextWidth / previousWidth,
      height: blockLayout.height * nextHeight / previousHeight
    } : blockLayout;
    const pageLayout = expose.pageLayouts[pageId];
    updateExpose({
      manualPages: expose.manualPages.map((page) => page.id === pageId ? { ...page, orientation: nextOrientation } : page),
      customBlocks: {
        ...expose.customBlocks,
        [pageId]: customBlocksForPage(expose, pageId).map((block) => {
          const scaledLayout = scaleLayout(block.layout);
          const scaledDefaultLayout = scaleLayout(block.defaultLayout);
          if (block.type !== "qr") return { ...block, layout: scaledLayout, defaultLayout: scaledDefaultLayout };
          const qrSize = Math.min(block.layout?.width ?? 36, block.layout?.height ?? 36);
          const defaultQrSize = Math.min(block.defaultLayout?.width ?? qrSize, block.defaultLayout?.height ?? qrSize);
          return {
            ...block,
            layout: { ...scaledLayout, width: qrSize, height: qrSize },
            defaultLayout: { ...scaledDefaultLayout, width: defaultQrSize, height: defaultQrSize }
          };
        })
      },
      pageLayouts: pageLayout ? {
        ...expose.pageLayouts,
        [pageId]: {
          ...pageLayout,
          blocks: Object.fromEntries(Object.entries(pageLayout.blocks ?? {}).map(([blockId, blockLayout]) => [blockId, scaleLayout(blockLayout)]))
        }
      } : expose.pageLayouts
    });
  };

  const addManualPage = (detailCabinet = null) => {
    const id = `manual:${globalThis.crypto.randomUUID()}`;
    const documentPages = pages.filter(page => page.kind !== "contents");
    const afterPageId = (activePage?.kind === "contents" ? "cover" : activePage?.id) ?? documentPages.at(-1)?.id ?? "cover";
    const pageOrder = documentPages.map(page => page.id);
    pageOrder.splice(Math.max(0, pageOrder.indexOf(afterPageId) + 1), 0, id);
    const detailName = detailCabinet?.name || "Korpus";
    const sourceRef = detailCabinet ? { kind: "cabinet", id: String(detailCabinet.id) } : null;
    const detailBlocks = sourceRef ? [
      { id: `${id}:info`, type: "cabinetInfo", sourceRef, layout: { x: 16, y: 38, width: 110, height: 155, fontSize: 10 } },
      { id: `${id}:front`, type: "front", sourceRef, layout: { x: 135, y: 38, width: 144, height: 155 } }
    ] : [];
    updateExpose({
      ...(detailCabinet ? { customBlocks: { ...expose.customBlocks, [id]: detailBlocks } } : {}),
      manualPages: [...expose.manualPages, {
        id,
        afterPageId,
        label: detailCabinet ? `Detail · ${detailName}` : "Neue Zwischenseite",
        eyebrow: "PROJEKTUNTERLAGEN",
        title: "Zwischentitel",
        subtitle: detailCabinet ? detailName : "Inhalt und Beschreibung ergänzen",
        orientation: "landscape",
        templateId: detailCabinet ? "minimal" : "title"
      }],
      pageTemplates: { ...expose.pageTemplates, [id]: detailCabinet ? "minimal" : "title" },
      pageOrder, activePageId: id
    });
    setActivePageId(id);
    setSelectedBlockId(null);
    setInsertTool(null);
  };

  const removeManualPage = (pageId) => {
    const page = expose.manualPages.find((item) => item.id === pageId);
    const fallbackId = page?.afterPageId ?? "cover";
    const pageTemplates = { ...expose.pageTemplates };
    const customBlocks = { ...expose.customBlocks };
    delete pageTemplates[pageId];
    delete customBlocks[pageId];
    updateExpose({
      manualPages: expose.manualPages
        .filter((item) => item.id !== pageId)
        .map((item) => item.afterPageId === pageId ? { ...item, afterPageId: fallbackId } : item),
      pageTemplates,
      customBlocks,
      pageOrder: expose.pageOrder.filter((id) => id !== pageId), activePageId: fallbackId
    });
    setActivePageId(fallbackId);
    setSelectedBlockId(null);
  };

  const reorderPages = (sourceId, targetId) => {
    if (sourceId === targetId || !pages.some(page => page.id === sourceId && page.kind !== "contents") ||
        !pages.some(page => page.id === targetId && page.kind !== "contents")) return;
    const order = pages.filter(page => page.kind !== "contents" && page.id !== sourceId).map(page => page.id);
    const targetIndex = order.indexOf(targetId);
    order.splice(targetIndex < 0 ? order.length : targetIndex, 0, sourceId);
    updateExpose({ pageOrder: [...order, ...expose.pageOrder.filter(id => !pages.some(page => page.id === id))] });
  };

  const selectedCustomBlock = activePage
    ? customBlocksForPage(expose, activePage.id).find((block) => block.id === selectedBlockId)
    : null;

  const updateQrWholePdf = async (wholePdf) => {
    if (!activePage || selectedCustomBlock?.type !== "qr") return;
    setQrBusy(true);
    setQrError("");
    try {
      const qr = await createProjectQr(wholePdf);
      updateExpose({
        customBlocks: {
          ...expose.customBlocks,
          [activePage.id]: customBlocksForPage(expose, activePage.id).map((block) => block.id === selectedCustomBlock.id ? { ...block, ...qr } : block)
        }
      });
    } catch (error) {
      setQrError(error.response?.data?.message || error.message || "Der Projekt-QR-Code konnte nicht aktualisiert werden.");
    } finally {
      setQrBusy(false);
    }
  };

  const builtInBlockDefinition = activePage?.kind === "cover"
    ? {
        logo: { id: "logo", label: "Unternehmenslogo", type: "logo", fallback: COVER_BLOCK_LAYOUTS.logo },
        eyebrow: { id: "eyebrow", label: "Dokumenttyp", type: "text", defaultFontSize: COVER_TEXT_FONT_SIZES.eyebrow, fallback: COVER_BLOCK_LAYOUTS.eyebrow },
        leftTitle: { id: "leftTitle", label: "Projekttitel links", type: "text", defaultFontSize: COVER_TEXT_FONT_SIZES.leftTitle, fallback: COVER_BLOCK_LAYOUTS.leftTitle },
        subtitle: { id: "subtitle", label: "Unterzeile", type: "text", defaultFontSize: COVER_TEXT_FONT_SIZES.subtitle, fallback: COVER_BLOCK_LAYOUTS.subtitle },
        status: { id: "status", label: "Status", type: "generated", defaultFontSize: COVER_TEXT_FONT_SIZES.status, fallback: COVER_BLOCK_LAYOUTS.status },
        rightTitle: { id: "rightTitle", label: "Projekttitel", type: "text", defaultFontSize: COVER_TEXT_FONT_SIZES.rightTitle, fallback: COVER_BLOCK_LAYOUTS.rightTitle },
        customer: { id: "customer", label: "Kunde", type: "generated", fallback: COVER_BLOCK_LAYOUTS.customer },
        description: { id: "description", label: "Projektbeschreibung", type: "text", defaultFontSize: COVER_TEXT_FONT_SIZES.description, fallback: COVER_BLOCK_LAYOUTS.description },
        meta: { id: "meta", label: "Projektdaten", type: "generated", fallback: COVER_BLOCK_LAYOUTS.meta }
      }[selectedBlockId]
    : activePage?.kind === "visual"
      ? {
          image: { id: "image", label: activePage.visualKind === "image" ? "Projektbild" : "Aufmaßansicht", type: "image", fallback: getVisualTemplateLayouts(activePage.templateId).image },
          image2: { id: "image2", label: "Zweites Galeriebild", type: "image", fallback: getVisualTemplateLayouts(activePage.templateId).image2 },
          title: { id: "title", label: "Seitentitel", type: "text", defaultFontSize: VISUAL_TEXT_FONT_SIZES.title, fallback: getVisualTemplateLayouts(activePage.templateId).title },
          body: { id: "body", label: "Begleittext", type: "text", defaultFontSize: VISUAL_TEXT_FONT_SIZES.body, fallback: getVisualTemplateLayouts(activePage.templateId).body }
        }[selectedBlockId]
      : activePage?.kind === "cabinet"
        ? activePage.cabinets.map((cabinet, index) => ({
            id: `cabinetImage:${index}`,
            label: `Korpusansicht ${index + 1}`,
            type: "cabinet-view",
            fallback: getCabinetImageLayouts(activePage.templateId, activePage.cabinets.length)[index],
            cabinet
          })).find((block) => block.id === selectedBlockId) ?? null
        : null;
  const blockDefinition = selectedCustomBlock
    ? {
        id: selectedCustomBlock.id,
        label: customBlockLabel(selectedCustomBlock.type),
        type: isDocumentTextBlock(selectedCustomBlock) ? "text" : selectedCustomBlock.type,
        defaultFontSize: isDocumentTextBlock(selectedCustomBlock) ? 9 : undefined,
        sourceRef: selectedCustomBlock.sourceRef,
        wholePdf: selectedCustomBlock.wholePdf === true,
        qrKind: selectedCustomBlock.qrKind,
        custom: true
      }
    : builtInBlockDefinition;
  const selectedLayout = activePage && blockDefinition
    ? selectedCustomBlock?.layout ?? getExposeBlockLayout(expose, activePage.id, blockDefinition.id, blockDefinition.fallback)
    : null;
  const selectedText = !blockDefinition || blockDefinition.type !== "text"
    ? ""
    : selectedCustomBlock
      ? String(selectedCustomBlock.text ?? "")
    : activePage.kind === "cover"
      ? ({
          eyebrow: getExposeCoverText(expose, "eyebrow", "PROJEKTMAPPE"),
          leftTitle: expose.documentMetadata?.title || getExposeCoverText(expose, "title", project?.title || project?.name || ""),
          rightTitle: expose.documentMetadata?.title || getExposeCoverText(expose, "title", project?.title || project?.name || ""),
          subtitle: getExposeCoverText(expose, "subtitle", "Entwurf, Aufmaß und Fertigungsunterlagen"),
          status: getExposeCoverText(expose, "status", "ENTWURF"),
          description: getExposeCoverText(expose, "description", project?.description || "")
        }[blockDefinition.id] ?? "")
      : blockDefinition.id === "title"
        ? Object.prototype.hasOwnProperty.call(expose.assetText[activePage.assetId] ?? {}, "title")
          ? String(expose.assetText[activePage.assetId].title ?? "")
          : activePage.defaultTitle
        : Object.prototype.hasOwnProperty.call(expose.assetText[activePage.assetId] ?? {}, "text")
          ? String(expose.assetText[activePage.assetId].text ?? "")
          : activePage.fallbackBody;

  const sourceOptions = [
    ...(blockDefinition?.type === "materials" ? [{ key: JSON.stringify({ kind: "project" }), label: "Projektmaterialien" }] : []),
    ...cabinets.filter(cabinet => cabinet.id != null).map(cabinet => ({
      key: JSON.stringify({ kind: "cabinet", id: String(cabinet.id) }), label: cabinet.name || String(cabinet.id)
    })),
    ...(blockDefinition?.type === "front" ? manifest.sources.viewAssets.map(view => ({
      key: JSON.stringify({ kind: "view", id: String(view.id) }), label: view.label
    })) : [])
  ];
  const updateSource = sourceRef => {
    if (!activePage || !selectedCustomBlock) return;
    updateExpose({ customBlocks: { ...expose.customBlocks, [activePage.id]:
      customBlocksForPage(expose, activePage.id).map(block => block.id === selectedCustomBlock.id ? { ...block, sourceRef } : block)
    } });
  };

  const saveLabel = saveStatus === "saving"
    ? "Wird gespeichert …"
    : saveStatus === "error"
      ? "Speichern fehlgeschlagen"
      : saveStatus === "local"
        ? "Lokal gespeichert"
        : "Automatisch gespeichert";

  return (
    <DocumentMetadata.Provider value={metadata}>
    <DocumentSources.Provider value={manifest.sources}>
    <div className="flex h-full min-h-0 flex-col bg-[#0c1217]">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-[#2a3741] bg-[#152029] px-4">
        <div>
          <div className="flex items-center gap-2"><AufmasIcon name="plan" className="size-4 text-[#79b6dc]" /><h2 className="text-sm font-semibold text-[#e5edf3]">{editing ? "Exposé-Druckeditor" : "Exposé-Vorschau"}</h2></div>
          <p className="mt-0.5 text-[10px] text-[#6f818e]">{activePage ? (editing ? `${activePage.label} · Einzelansicht` : `${activePage.label} · Vorschau · Seite ${activePageIndex + 1} von ${pages.length}`) : `${pages.length} Seiten · Gesamtansicht`}</p>
        </div>
        <div className="flex items-center gap-2">
          {onProfileChange && (
            <select aria-label="Druckprofil" value={profileId} disabled={printing}
              onChange={event => onProfileChange(event.target.value)} className="rounded border border-[#344957] bg-[#101920] px-2 py-1 text-xs text-[#dfe9ef]">
              {Object.entries(EXPOSE_PROFILES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          )}
          {!editing && printPages.length > 0 && (
            <select value={activePage?.chapter ?? ""} aria-label="Kapitel der Druckvorschau"
              className="rounded border border-[#344957] bg-[#101920] px-2 py-1 text-xs text-[#dfe9ef]"
              onChange={event => setActivePageId(printPages.find(page => page.chapter === event.target.value)?.id ?? null)}>
              <option value="">Alle Kapitel</option>
              {[...new Set(printPages.map(page => page.chapter))].map(id => <option key={id} value={id}>{DOCUMENT_CHAPTERS[id]}</option>)}
            </select>
          )}
          {!editing && activePage && (
            <div className="flex items-center gap-1 rounded-md border border-[#344957] bg-[#101920] p-0.5" role="group" aria-label="Durch Exposé-Seiten blättern">
              <button type="button" onClick={() => setActivePageId(null)} className="rounded px-2 py-1 text-[10px] font-semibold text-[#b8c7d0] hover:bg-[#223541]" aria-label="Alle Exposé-Seiten anzeigen">Alle Seiten</button>
              <button type="button" disabled={activePageIndex <= 0} onClick={() => movePreview(-1)} className="rounded px-2 py-1 text-xs text-[#b8c7d0] hover:bg-[#223541] disabled:opacity-30" aria-label="Vorherige Exposé-Seite">←</button>
              <button type="button" disabled={activePageIndex >= pages.length - 1} onClick={() => movePreview(1)} className="rounded px-2 py-1 text-xs text-[#b8c7d0] hover:bg-[#223541] disabled:opacity-30" aria-label="Nächste Exposé-Seite">→</button>
            </div>
          )}
          {activePage && (
            <div className="flex items-center rounded-md border border-[#344957] bg-[#101920] p-0.5" role="group" aria-label="Seitenzoom">
              <button type="button" onClick={() => setPageZoom((current) => clamp(current - 0.25, 0.25, 2.5))} className="flex size-7 items-center justify-center rounded text-[#9eb3c0] hover:bg-[#223541] hover:text-white" aria-label="Seite verkleinern"><AufmasIcon name="zoomOut" className="size-3.5" /></button>
              <span className="w-12 text-center text-[10px] tabular-nums text-[#b8c7d0]">{Math.round(pageZoom * 100)} %</span>
              <button type="button" onClick={() => setPageZoom((current) => clamp(current + 0.25, 0.25, 2.5))} className="flex size-7 items-center justify-center rounded text-[#9eb3c0] hover:bg-[#223541] hover:text-white" aria-label="Seite vergrößern"><AufmasIcon name="zoomIn" className="size-3.5" /></button>
              <button type="button" onClick={() => setPageZoom(1)} className="ml-0.5 flex size-7 items-center justify-center rounded border-l border-[#344957] text-[#9eb3c0] hover:bg-[#223541] hover:text-white" aria-label="Seite einpassen" title="A4-Seite einpassen"><AufmasIcon name="fit" className="size-3.5" /></button>
            </div>
          )}
          <span className={`rounded-md border px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] ${saveStatus === "error" ? "border-[#70413f] bg-[#2d1c1d] text-[#f0aaa6]" : "border-[#34566b] bg-[#1d3442] text-[#acd5eb]"}`}>{saveLabel}</span>
          {!readOnly && (editing ? (
            <button type="button" onClick={finishEditing} className="inline-flex items-center gap-2 rounded-md border border-[#47745f] bg-[#20382e] px-3 py-1.5 text-[11px] font-semibold text-[#c5e7d6] hover:bg-[#29493b]"><AufmasIcon name="check" className="size-4" /> Bearbeitung abschließen</button>
          ) : (
            <button type="button" onClick={() => setEditing(true)} className="inline-flex items-center gap-2 rounded-md border border-[#405d70] bg-[#203746] px-3 py-1.5 text-[11px] font-semibold text-[#cee6f4] hover:bg-[#29495d]"><AufmasIcon name="edit" className="size-4" /> Bearbeiten</button>
          ))}
          <button type="button" onClick={() => setPrintDialogOpen(true)} disabled={printing} className="inline-flex items-center gap-2 rounded-md border border-[#466a7f] bg-[#234052] px-3 py-1.5 text-[11px] font-semibold text-[#d6ebf6] hover:bg-[#2d5268] disabled:opacity-50" title="Exposé als PDF drucken">
            <AufmasIcon name="print" className="size-4" /> {printing ? "PDF wird erstellt …" : "Drucken"}
          </button>
        </div>
      </header>

      {printDialogOpen && <DocumentPrintDialog manifest={manifest} photos={photos} project={project}
        branding={companySettings?.branding} onOptions={readOnly ? null : updateExpose} onPrint={onPrint}
        onClose={() => setPrintDialogOpen(false)} onOpenWarning={({ pageId, blockId }) => {
          setPrintDialogOpen(false);
          choosePage(pageId);
          if (!readOnly) {
            setEditing(true);
            setSelectedBlockId(blockId);
          }
        }} />}

      <div className={`grid min-h-0 flex-1 ${editing ? "grid-cols-[184px_minmax(0,1fr)_292px]" : "grid-cols-1"}`}>
        {editing && <aside className="min-h-0 overflow-y-auto border-r border-[#2a3741] bg-[#141e26] p-3">
          <div className="flex items-center justify-between gap-2 px-1">
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#718391]">Seiten</p>
            <button type="button" onClick={() => addManualPage()} disabled={readOnly} className="inline-flex items-center gap-1 rounded border border-[#3b5667] bg-[#1d303b] px-2 py-1 text-[9px] font-semibold text-[#bcd6e4] hover:bg-[#274454] disabled:opacity-40" title="Neue Seite nach der aktiven Seite einfügen"><AufmasIcon name="plus" className="size-3" /> Seite</button>
          </div>
          <DocumentPageList pages={pages} sections={expose.sections} activeId={activePage?.id}
            disabled={readOnly} onSelect={choosePage} onChapterChange={updateSection} onPrintSelection={setPrintSelection}
            onTemplates={updatePageTemplates} onReorder={reorderPages} />
          {profileId !== "default" && onProfileReset && (
            <button type="button" className="mt-3 text-xs text-[#b8c7d0] hover:text-white" disabled={readOnly}
              onClick={() => { if (window.confirm("Änderungen an diesem Profil verwerfen und Standard wiederherstellen?")) onProfileReset(); }}>
              Profil zurücksetzen
            </button>
          )}
        </aside>}

        <main
          ref={workspaceRef}
          className={`min-h-0 ${activePage ? "overflow-auto" : "overflow-y-auto"} bg-[#090e12] p-5`}
          aria-label="Exposé-Arbeitsfläche"
        >
          {activePage ? (
            <div
              className="relative flex items-center justify-center"
              aria-label="Bereich neben der A4-Seite"
              style={{
                width: Math.max(workspaceSize.width - 40, scaledPageWidth + 32),
                height: Math.max(workspaceSize.height - 40, scaledPageHeight + 32),
                minWidth: "100%",
                minHeight: "100%"
              }}
              onPointerDown={(event) => { if (editing && event.target === event.currentTarget) { setActivePageId(null); setSelectedBlockId(null); setInsertTool(null); } }}
            >
              <div
                className="relative shrink-0 shadow-[0_18px_70px_rgba(0,0,0,.55)]"
                aria-label={`${activePage.label} · A4-Seite`}
                data-page-width-mm={activePage.width}
                data-page-height-mm={activePage.height}
                style={{
                  width: scaledPageWidth,
                  height: scaledPageHeight
                }}
                onPointerDown={(event) => event.stopPropagation()}
              >
                <div
                  className="absolute left-0 top-0 overflow-hidden bg-white"
                  style={{
                    width: basePageWidth,
                    height: basePageHeight,
                    transform: `scale(${displayScale})`,
                    transformOrigin: "top left",
                    filter: !editing && expose.printColor === "mono" ? "grayscale(100%)" : undefined
                  }}
                >
                  <PageCanvas
                    page={activePage}
                    expose={expose}
                    project={project}
                    photos={photos}
                    materials={materials}
                    companySettings={companySettings}
                    editable={editing}
                    selectedBlockId={selectedBlockId}
                    setSelectedBlockId={setSelectedBlockId}
                    readOnly={editorReadOnly}
                    snapTolerance={snapTolerance}
                    onLayoutChange={(blockId, layout) => updateBlockLayout(activePage.id, blockId, layout)}
                    onTextChange={(blockId, text) => updateBlockText(activePage, blockId, text)}
                    insertTool={insertTool}
                    onCreateCustomBlock={(type, layout) => createCustomBlock(activePage, type, layout)}
                    pageNumber={printedNumbers.get(activePage.id)}
                  />
                  {editing && activePage.optional && (
                    <label data-expose-ui className="absolute right-3 top-3 z-[60] flex cursor-pointer items-center gap-2 rounded-md border border-black/20 bg-white/95 px-2.5 py-1.5 text-[10px] font-semibold text-[#27343b] shadow">
                      <input type="checkbox" checked={pageEnabled(activePage)} disabled={editorReadOnly || expose.sections[activePage.chapter] === false} onChange={(event) => togglePage(activePage, event.target.checked)} className="size-3.5 accent-[#39779c]" /> Im Druck verwenden
                    </label>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="mx-auto grid max-w-[1500px] grid-cols-1 gap-5 xl:grid-cols-2">
              {pages.map((page) => (
                <div
                  key={page.id}
                  className={`group relative overflow-hidden text-left shadow-[0_14px_45px_rgba(0,0,0,.42)] transition hover:-translate-y-0.5 hover:ring-2 hover:ring-[#5ba2cd] ${pageEnabled(page) ? "" : "opacity-45 grayscale"}`}
                  style={{ aspectRatio: `${page.width}/${page.height}`, filter: !editing && expose.printColor === "mono" ? "grayscale(100%)" : undefined }}
                  onClick={() => choosePage(page.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      choosePage(page.id);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  aria-label={`${page.label} ${editing ? "bearbeiten" : "öffnen"}`}
                >
                  <PageCanvas page={page} expose={expose} project={project} photos={photos} materials={materials} companySettings={companySettings} editable={false} selectedBlockId={null} setSelectedBlockId={() => {}} readOnly snapTolerance={snapTolerance} onLayoutChange={() => {}} onTextChange={() => {}} insertTool={null} onCreateCustomBlock={() => {}} pageNumber={printedNumbers.get(page.id)} />
                  {editing && page.optional && (
                    <label className="absolute right-2 top-2 z-[60] flex cursor-pointer items-center gap-1.5 rounded bg-white/90 px-2 py-1 text-[9px] font-semibold text-[#27343b] shadow" onClick={(event) => event.stopPropagation()}>
                      <input type="checkbox" checked={pageEnabled(page)} disabled={editorReadOnly || expose.sections[page.chapter] === false} onChange={(event) => togglePage(page, event.target.checked)} className="size-3 accent-[#39779c]" /> Druck
                    </label>
                  )}
                </div>
              ))}
            </div>
          )}
        </main>

        {editing && <PropertiesPanel
          page={activePage}
          selectedBlock={blockDefinition}
          layout={selectedLayout}
          readOnly={editorReadOnly || blockDefinition?.type === "generated"}
          insertTool={insertTool}
          onInsertToolChange={(tool) => { setInsertTool(tool); setSelectedBlockId(null); }}
          onTemplateChange={(templateId) => activePage && updatePageTemplates([activePage], templateId)}
          showFooter={Boolean(expose.pageLayouts[activePage?.id]?.showFooter)}
          onFooterChange={showFooter => updateExpose({ pageLayouts: {
            ...expose.pageLayouts, [activePage.id]: { ...expose.pageLayouts[activePage.id], showFooter }
          } })}
          onManualPageChange={(patch) => activePage?.kind === "manual" && updateManualPage(activePage.id, patch)}
          onPageOrientationChange={(orientation) => activePage?.kind === "manual" && updateManualPageOrientation(activePage.id, orientation)}
          onRemoveManualPage={() => activePage?.kind === "manual" && removeManualPage(activePage.id)}
          metadataValues={{ status: metadata.status === DOCUMENT_STATUSES.released ? "released" : "draft", ...expose.documentMetadata }}
          onMetadataChange={patch => updateExpose({ documentMetadata: { ...expose.documentMetadata, ...patch } })}
          onNestingStyleChange={nestingStyle => updateExpose({ nestingStyle })}
          onCabinetOptionsChange={updateCabinetOptions}
          onAddCabinetDetail={id => addManualPage(cabinets.find(cabinet => String(cabinet.id) === id))}
          sourceOptions={sourceOptions}
          onSourceChange={updateSource}
          profileId={profileId}
          onCncProgramsPerPageChange={(count) => updateExpose({ cncProgramsPerPage: count })}
          onLayoutChange={(layout) => activePage && blockDefinition && updateBlockLayout(activePage.id, blockDefinition.id, layout)}
          onReset={() => activePage && blockDefinition && resetBlockLayout(activePage.id, blockDefinition.id)}
          onRemove={() => activePage && blockDefinition?.custom && removeCustomBlock(activePage.id, blockDefinition.id)}
          onChooseImage={() => activePage && blockDefinition?.type === "image" && onRequestImage?.({
            kind: blockDefinition.custom ? "custom" : "builtin",
            pageId: activePage.id,
            blockId: blockDefinition.id
          })}
          onQrWholePdfChange={updateQrWholePdf}
          qrBusy={qrBusy}
          qrError={qrError}
          textValue={selectedText}
          onTextChange={(text) => activePage && blockDefinition && updateBlockText(activePage, blockDefinition.id, text)}
        />}
      </div>
    </div>
    </DocumentSources.Provider>
    </DocumentMetadata.Provider>
  );
}
