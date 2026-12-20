import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { findNearestFreeSpace, getStripLayout, isIndividualPartIn1D } from "@Engine/nesting/placement/manualStripPlacement.js";
import { createEmptyNestingPlate } from "@Engine/nesting/placement/nestingPlate.js";
import CncPartOverlay from "../cnc/shared/CncPartOverlay.jsx";

const pointIn = (point, rect) => point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
const INITIAL_VIEW_SCALE = 1.25;
const DRAG_THRESHOLD = 8;
const LONG_PRESS_DELAY = 520;
const hasDragged = (event, drag) => drag.moved
  || Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) >= DRAG_THRESHOLD;

function SvgPart({ item, strip, offsetX, cncSettings, onPointerDown, onKeyDown, selected, selectable }) {
  const { plate, x, y, width, height } = item;
  const left = strip.x + x + offsetX;
  const top = strip.y + y;
  const labelFits = width >= 180 && height >= 90;
  const pid = plate.original?.praxisPartNumber ?? plate.original?.PID ?? plate.id;
  return <g transform={`translate(${left} ${top})`} onPointerDown={event => onPointerDown(event, plate)} className="group cursor-pointer outline-none"
    role={selectable ? "button" : undefined} tabIndex={selectable ? 0 : undefined} aria-pressed={selectable ? selected : undefined}
    aria-label={selectable ? `${plate.original?.Objektname ?? "Bauteil"} · PID ${pid} · Instanz ${plate.id}` : undefined}
    onKeyDown={selectable ? event => onKeyDown(event, plate) : undefined}>
    <rect data-nesting-part={plate.id} width={width} height={height} fill={plate.color || "#60a5fa"} />
    <CncPartOverlay plate={plate} width={width} height={height} cncSettings={cncSettings} />
    {labelFits && <g pointerEvents="none" fill="#07111f" textAnchor="middle"><text x={width / 2} y={height / 2 - 20} fontSize="52" fontWeight="700">PID {pid}</text><text x={width / 2} y={height / 2 + 42} fontSize="38">{plate.original?.Objektname ?? "Bauteil"}</text></g>}
    <rect data-selected-nesting-part={selected || undefined} width={width} height={height} fill="none" pointerEvents="none"
      stroke="#fde68a" strokeWidth="3" vectorEffect="non-scaling-stroke" className={selected ? "" : "opacity-0 group-focus-visible:opacity-100"} />
  </g>;
}

export default function NestingScene({ result, setActiveStrip, activeStrip, activePartId, onSelectPart, settings, cncSettings,
  tablet = false, readOnly = false, onRemoveStrip, onPlaceStrip, onInvalidPlacement, selection,
  onMultiSelect, onClearSelection }) {
  const viewportRef = useRef(null);
  const svgRef = useRef(null);
  const touchPointsRef = useRef(new Map());
  const pinchRef = useRef(null);
  const pressRef = useRef(null);
  const readOnlyRef = useRef(readOnly);
  const [pressing, setPressing] = useState(null);
  const cancelPress = useCallback(() => {
    clearTimeout(pressRef.current?.timer);
    pressRef.current = null;
    setPressing(null);
  }, []);
  useEffect(() => () => clearTimeout(pressRef.current?.timer), []);
  useEffect(() => {
    readOnlyRef.current = readOnly;
  }, [readOnly]);
  const initialFitAppliedRef = useRef(false);
  const [drag, setDrag] = useState(null);
  const sheetOffset = settings.sheetOffset ?? 3000;
  const margin = Number(settings.margin) || 0;
  const pool = useMemo(() => {
    if (!result) return { strips: [], baseY: -300, minY: -500, maxX: 1000 };
    const layouts = (result.emptyStrips ?? []).map(strip => ({ strip, layout: getStripLayout(strip, settings) }));
    const maxWidth = Math.max(settings.defaultSheet?.width ?? 2800, ...result.nestingPlates.map(plate => plate.placedWidth ?? plate.width ?? 0));
    const rowWidth = Math.max(maxWidth * 2, sheetOffset * 2);
    const maxHeight = Math.max(0, ...layouts.map(item => item.layout.placedHeight));
    const baseY = -maxHeight - 300;
    let x = 0;
    let y = baseY;
    let rowHeight = 0;
    const strips = layouts.map(({ strip, layout }) => {
      if (x > 0 && x + layout.placedWidth > rowWidth) { x = 0; y -= rowHeight + 160; rowHeight = 0; }
      const display = { ...strip, x, y, sheet: 0, placedWidth: layout.placedWidth, placedHeight: layout.placedHeight };
      x += layout.placedWidth + 160;
      rowHeight = Math.max(rowHeight, layout.placedHeight);
      return { strip: display, layout };
    });
    const maxPoolX = Math.max(maxWidth, ...strips.map(item => item.strip.x + item.strip.placedWidth));
    return { strips, baseY, minY: Math.min(baseY, ...strips.map(item => item.strip.y)) - 220, maxX: maxPoolX };
  }, [result, settings, sheetOffset]);

  const initialViewBox = useMemo(() => {
    if (!result) return { x: 0, y: 0, width: 1000, height: 700 };
    const minX = -margin;
    const maxX = Math.max(pool.maxX, settings.defaultSheet?.width ?? 2800, ...result.nestingPlates.map(plate => plate.id * sheetOffset + plate.placedWidth));
    const minY = Math.min(pool.minY, -margin);
    const maxY = Math.max(settings.defaultSheet?.height ?? 2070, ...result.nestingPlates.map(plate => plate.placedHeight));
    const padding = 260;
    const baseWidth = maxX - minX + padding * 2;
    const baseHeight = maxY - minY + padding * 2;
    const width = baseWidth * INITIAL_VIEW_SCALE;
    const height = baseHeight * INITIAL_VIEW_SCALE;
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    return {
      x: centerX - width / 2,
      y: centerY - height / 2,
      width,
      height
    };
  }, [margin, pool.maxX, pool.minY, result, settings.defaultSheet, sheetOffset]);
  const [viewBox, setViewBox] = useState(initialViewBox);
  const [pan, setPan] = useState(null);
  const lockedCenterY = initialViewBox.y + initialViewBox.height / 2;

  useLayoutEffect(() => {
    if (!result || initialFitAppliedRef.current) return;
    setViewBox(initialViewBox);
    initialFitAppliedRef.current = true;
  }, [initialViewBox, result]);

  useEffect(() => {
    const viewport = viewportRef.current;
    const svg = svgRef.current;
    if (!viewport || !svg) return undefined;

    const zoomViewport = event => {
      cancelPress();
      event.preventDefault();
      event.stopPropagation();
      const matrix = svg.getScreenCTM();
      if (!matrix) return;
      const point = svg.createSVGPoint();
      point.x = event.clientX;
      point.y = event.clientY;
      const local = point.matrixTransform(matrix.inverse());
      const factor = event.deltaY > 0 ? 1.15 : 0.87;

      setViewBox(current => {
        const width = Math.min(initialViewBox.width * 4, Math.max(300, current.width * factor));
        const height = width * current.height / current.width;
        const px = (local.x - current.x) / current.width;
        const py = (local.y - current.y) / current.height;
        return { x: local.x - px * width, y: tablet ? local.y - py * height : lockedCenterY - height / 2, width, height };
      });
    };
    const containGesture = event => {
      event.preventDefault();
      event.stopPropagation();
    };

    viewport.addEventListener("wheel", zoomViewport, { passive: false });
    viewport.addEventListener("gesturestart", containGesture, { passive: false });
    viewport.addEventListener("gesturechange", containGesture, { passive: false });
    return () => {
      viewport.removeEventListener("wheel", zoomViewport);
      viewport.removeEventListener("gesturestart", containGesture);
      viewport.removeEventListener("gesturechange", containGesture);
    };
  }, [cancelPress, initialViewBox.width, lockedCenterY, tablet]);

  if (!result) return null;

  const svgPoint = event => {
    const svg = svgRef.current;
    if (!svg) return null;
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const matrix = svg.getScreenCTM();
    return matrix ? point.matrixTransform(matrix.inverse()) : null;
  };
  const plateRect = plate => ({ x: plate.id * sheetOffset - margin, y: -margin, width: plate.placedWidth, height: plate.placedHeight });
  const poolDropArea = {
    x: -margin,
    y: pool.minY,
    width: Math.max(pool.maxX, ...result.nestingPlates.map(plate => plateRect(plate).x + plate.placedWidth)) + margin,
    height: Math.max(100, -margin - 45 - pool.minY)
  };
  const isOutside = point => !result.nestingPlates.some(plate => pointIn(point, plateRect(plate)));
  const targetAt = point => {
    const existing = result.nestingPlates.find(plate => pointIn(point, plateRect(plate)));
    if (existing) return { nestingPlate: existing, isNew: false };
    const last = [...result.nestingPlates].sort((a, b) => b.id - a.id)[0];
    if (!last) {
      const nestingPlate = createEmptyNestingPlate(settings.defaultSheet, settings, 0);
      return pointIn(point, plateRect(nestingPlate)) ? { nestingPlate, isNew: true } : null;
    }
    const lastRect = plateRect(last);
    if (point.x <= lastRect.x + lastRect.width || point.y < -margin || point.y > -margin + last.placedHeight) return null;
    const id = Math.max(...result.nestingPlates.map(plate => plate.id)) + 1;
    return { nestingPlate: createEmptyNestingPlate(settings.defaultSheet, settings, id), isNew: true };
  };
  const snapPool = (strip, desired, pointer, force = false) => {
    const target = targetAt(pointer);
    if (!target) return null;
    const offset = target.nestingPlate.id * sheetOffset;
    const cutGap = Number(settings.cutGap) || 0;
    const nearest = findNearestFreeSpace(target.nestingPlate, strip, { x: desired.x - offset, y: desired.y }, cutGap);
    if (!nearest) return null;
    if (!force && nearest.distanceSquared > (settings.snapDistance ?? 120) ** 2) {
      return { ...target, position: desired };
    }
    return { ...target, position: { x: nearest.x + offset, y: nearest.y } };
  };

  const beginTouchGesture = event => {
    if (event.pointerType !== "touch") return false;
    touchPointsRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    svgRef.current?.setPointerCapture?.(event.pointerId);
    if (touchPointsRef.current.size < 2) return false;
    cancelPress();

    const [first, second] = [...touchPointsRef.current.values()];
    const center = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
    const distance = Math.hypot(second.x - first.x, second.y - first.y);
    const local = svgPoint({ clientX: center.x, clientY: center.y });
    setDrag(null);
    setPan(null);
    if (!local || distance <= 0) return true;
    pinchRef.current = {
      distance,
      center,
      local,
      ratioX: (local.x - viewBox.x) / viewBox.width,
      ratioY: (local.y - viewBox.y) / viewBox.height,
      viewBox: { ...viewBox }
    };
    return true;
  };

  const updateTouchGesture = event => {
    if (event.pointerType !== "touch" || !touchPointsRef.current.has(event.pointerId)) return false;
    touchPointsRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const pinch = pinchRef.current;
    if (!pinch || touchPointsRef.current.size < 2) return false;

    const [first, second] = [...touchPointsRef.current.values()];
    const centerX = (first.x + second.x) / 2;
    const centerY = (first.y + second.y) / 2;
    const distance = Math.hypot(second.x - first.x, second.y - first.y);
    const width = Math.min(initialViewBox.width * 4, Math.max(300, pinch.viewBox.width * pinch.distance / Math.max(1, distance)));
    const height = width * pinch.viewBox.height / pinch.viewBox.width;
    const unitsPerPixel = Math.max(width / Math.max(1, svgRef.current?.clientWidth ?? 1),
      height / Math.max(1, svgRef.current?.clientHeight ?? 1));
    const horizontalShift = (centerX - pinch.center.x) * unitsPerPixel;
    const verticalShift = (centerY - pinch.center.y) * unitsPerPixel;
    setViewBox({
      x: pinch.local.x - pinch.ratioX * width - horizontalShift,
      y: tablet ? pinch.local.y - pinch.ratioY * height - verticalShift : lockedCenterY - height / 2,
      width,
      height
    });
    return true;
  };

  const endTouchGesture = event => {
    if (event.pointerType !== "touch") return false;
    const wasPinching = Boolean(pinchRef.current);
    touchPointsRef.current.delete(event.pointerId);
    if (touchPointsRef.current.size < 2) pinchRef.current = null;
    return wasPinching;
  };

  const startStripDrag = (event, strip, plate = null, isPool = false) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.stopPropagation();
    if (beginTouchGesture(event)) return;
    const point = svgPoint(event);
    if (!point) return;
    if (!selection && !readOnly) {
      setActiveStrip(strip, isPool);
      if (plate) onSelectPart?.({ plate, strip, isPool });
    }
    if (!readOnly && (!isPool || selection) && onMultiSelect) {
      const press = { strip, plate, isPool, pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY };
      if (!isPool) {
        setPressing(strip.id);
        press.timer = setTimeout(() => {
          if (pressRef.current !== press) return;
          if (readOnlyRef.current) return cancelPress();
          press.fired = true;
          setPressing(null);
          setDrag(null);
          onMultiSelect(strip, null, { start: true });
        }, LONG_PRESS_DELAY);
      }
      pressRef.current = press;
    }
    if (readOnly) setPan({ clientX: event.clientX, clientY: event.clientY, viewBox });
    else setDrag({
      strip, isPool, start: point, delta: { x: 0, y: 0 },
      clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId
    });
    svgRef.current?.setPointerCapture?.(event.pointerId);
  };
  const move = event => {
    if (updateTouchGesture(event)) return;
    const press = pressRef.current;
    if (press?.pointerId === event.pointerId && !press.fired && hasDragged(event, press)) cancelPress();
    if (drag && !readOnly && drag.pointerId === event.pointerId) {
      if (!hasDragged(event, drag)) return;
      const point = svgPoint(event);
      if (!point) return;
      const raw = { x: point.x - drag.start.x, y: point.y - drag.start.y };
      if (drag.isPool) {
        const desired = { x: drag.strip.x + raw.x, y: drag.strip.y + raw.y };
        const snapped = snapPool(drag.strip, desired, point)?.position ?? desired;
        setDrag(current => current && ({ ...current, pointer: point, moved: true, delta: { x: snapped.x - drag.strip.x, y: snapped.y - drag.strip.y } }));
      } else setDrag(current => current && ({ ...current, pointer: point, moved: true, delta: raw }));
      return;
    }
    if (pan) {
      if (!pan.moved && hasDragged(event, pan)) setPan({ ...pan, moved: true });
      const screenMatrix = svgRef.current?.getScreenCTM?.();
      const screenScaleX = screenMatrix ? Math.hypot(screenMatrix.a, screenMatrix.b) : 0;
      const fallbackScaleX = Math.max(1, svgRef.current?.clientWidth ?? 1) / Math.max(1, pan.viewBox.width);
      const scale = Math.max(Number.EPSILON, screenScaleX || fallbackScaleX);
      const dx = (event.clientX - pan.clientX) / scale;
      const dy = tablet ? (event.clientY - pan.clientY) / scale : 0;
      setViewBox(current => ({ ...current, x: pan.viewBox.x - dx, y: pan.viewBox.y - dy }));
    }
  };
  const end = event => {
    const press = pressRef.current?.pointerId === event.pointerId ? pressRef.current : null;
    if (press) cancelPress();
    if (endTouchGesture(event)) {
      setDrag(null);
      setPan(null);
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      return;
    }
    if (drag && drag.pointerId !== event.pointerId) return;
    if (!press?.fired && drag && !readOnly && event.type === "pointerup" && hasDragged(event, drag)) {
      const point = svgPoint(event) ?? drag.pointer;
      if (drag.isPool && point) {
        const desired = { x: drag.strip.x + point.x - drag.start.x, y: drag.strip.y + point.y - drag.start.y };
        const target = snapPool(drag.strip, desired, point, true);
        if (target) {
          const sheet = target.nestingPlate.id;
          onPlaceStrip?.(drag.strip.id, { sheet, x: target.position.x - sheet * sheetOffset, y: target.position.y, createNewPlate: target.isNew });
        } else if (!tablet || !pointIn(point, poolDropArea)) onInvalidPlacement?.(drag.strip);
      } else if (point && (tablet ? pointIn(point, poolDropArea) : isOutside(point))) onRemoveStrip?.(drag.strip);
    } else if (event.type === "pointerup" && !readOnly && !press?.fired) {
      if (selection && press) onMultiSelect?.(press.strip, press.plate, { isPool: press.isPool });
      if (pan?.background && pan.pointerId === event.pointerId && !hasDragged(event, pan)) onClearSelection?.();
    }
    if (drag) setDrag(null);
    setPan(null);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };
  const startPan = event => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (beginTouchGesture(event)) return;
    if (event.target.closest?.("[data-nesting-strip]")) return;
    cancelPress();
    setPan({ clientX: event.clientX, clientY: event.clientY, viewBox, pointerId: event.pointerId, background: true });
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const stripTransform = (strip, isPool) => !drag?.moved || String(drag.strip.id) !== String(strip.id) || Boolean(drag.isPool) !== Boolean(isPool) ? "" : `translate(${drag.delta.x} ${drag.delta.y})`;
  const zoomCentered = factor => setViewBox(current => {
    const width = Math.min(initialViewBox.width * 4, Math.max(300, current.width * factor));
    const height = width * current.height / current.width;
    const centerX = current.x + current.width / 2;
    const centerY = tablet ? current.y + current.height / 2 : lockedCenterY;
    return { x: centerX - width / 2, y: centerY - height / 2, width, height };
  });
  const renderStrip = (strip, layout, isPool = false) => {
    const offsetX = isPool ? 0 : strip.sheet * sheetOffset;
    const selected = String(activeStrip?.id ?? "") === String(strip.id);
    const group = !isPool && selection?.groups.find(entry => String(entry.strip.id) === String(strip.id));
    const whole = Boolean(group?.whole);
    const partIds = new Set((group?.parts ?? []).map(part => String(part.id)));
    const keyboardSelect = (event, plate = null) => {
      if (!["Enter", " "].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (readOnly) return;
      if (event.shiftKey && !isPool && onMultiSelect) onMultiSelect(strip, null, { start: !selection });
      else if (selection && onMultiSelect) onMultiSelect(strip, plate, { isPool });
      else if (plate) onSelectPart?.({ strip, plate, isPool });
      else setActiveStrip(strip, isPool);
    };
    const x = strip.x + offsetX;
    return <g key={`${isPool ? "pool" : strip.sheet}-${strip.id}`} data-nesting-strip="true" data-in-pool={isPool || undefined}
      data-individual-part={isIndividualPartIn1D(strip, settings) || undefined} transform={stripTransform(strip, isPool)}>
      <rect data-nesting-strip-background={strip.id} x={x} y={strip.y} width={strip.placedWidth} height={strip.placedHeight}
        fill={selected && !selection ? "#facc15" : "#16a34a"} onPointerDown={event => startStripDrag(event, strip, null, isPool)}
        role="button" aria-label={`Strip ${strip.id}`} aria-pressed={whole || (!selection && selected)}
        aria-description={isPool ? undefined : strip.nestingFinished ? "Fertig" : "Offen"}
        aria-keyshortcuts={isPool ? undefined : "Shift+Enter"} tabIndex={0} onKeyDown={keyboardSelect} />
      {layout.items.map((item, index) => <SvgPart key={item.plate.id ?? index} item={item} strip={strip} offsetX={offsetX} cncSettings={cncSettings}
        selected={partIds.has(String(item.plate.id)) || (!selection && selected && activePartId != null && String(item.plate.id) === String(activePartId))} selectable
        onPointerDown={(event, plate) => startStripDrag(event, strip, plate, isPool)} onKeyDown={keyboardSelect} />)}
      {(whole || (!readOnly && !isPool && String(pressing) === String(strip.id))) &&
        <rect data-selected-nesting-strip={whole || undefined} x={x} y={strip.y} width={strip.placedWidth} height={strip.placedHeight}
          fill="none" stroke="#fbbf24" strokeWidth={whole ? 4 : 2} strokeDasharray={whole ? undefined : "5 4"}
          pointerEvents="none" vectorEffect="non-scaling-stroke" />}
      {!isPool && strip.nestingFinished && <text data-nesting-strip-finished={strip.id}
        x={x + strip.placedWidth - 7} y={strip.y + Math.min(42, strip.placedHeight * 0.7)}
        fontSize={Math.min(42, strip.placedHeight * 0.65)} fontWeight="700" fill="#064e3b"
        textAnchor="end" pointerEvents="none" aria-hidden="true">✓</text>}
    </g>;
  };

  return <div ref={viewportRef} className="relative h-full w-full touch-none overflow-hidden overscroll-contain bg-slate-950" style={{ touchAction: "none" }}>
    <svg ref={svgRef} viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`} preserveAspectRatio="xMidYMid meet" className="h-full w-full touch-none select-none" onPointerDown={startPan} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onContextMenu={event => { if (event.target.closest("[data-nesting-strip]")) event.preventDefault(); }} role="group" aria-label="SVG-Nesting mit CNC-Bearbeitungen">
      <defs><pattern id="nesting-grid" width="100" height="100" patternUnits="userSpaceOnUse"><path d="M 100 0 L 0 0 0 100" fill="none" stroke="#1e293b" strokeWidth="2" /></pattern></defs>
      <rect x={initialViewBox.x - initialViewBox.width * 4} y={initialViewBox.y - initialViewBox.height * 4} width={initialViewBox.width * 9} height={initialViewBox.height * 9} fill="#020617" />
      <rect x={initialViewBox.x - initialViewBox.width * 4} y={initialViewBox.y - initialViewBox.height * 4} width={initialViewBox.width * 9} height={initialViewBox.height * 9} fill="url(#nesting-grid)" />
      {tablet && <rect data-nesting-pool="true" {...poolDropArea} rx="28" fill="#0f172a"
        stroke={drag?.pointer && !drag.isPool && pointIn(drag.pointer, poolDropArea) ? "#38bdf8" : "#475569"}
        strokeWidth="2" strokeDasharray="8 5" vectorEffect="non-scaling-stroke" />}
      {result.nestingPlates.map(sheet => <g key={`sheet-${sheet.id}`}><rect {...plateRect(sheet)} fill="#7f1d1d" stroke="#b91c1c" strokeWidth="5" vectorEffect="non-scaling-stroke" /><text x={plateRect(sheet).x + 40} y={plateRect(sheet).y + 80} fill="#fecaca" fontSize="62">Platte {sheet.id + 1}</text>{(sheet.freeSpaces ?? []).map((space, index) => <rect data-unused-space="true" key={index} x={space.x + sheet.id * sheetOffset} y={space.y} width={space.width} height={space.height} fill="#ef4444" opacity="0.62" />)}</g>)}
      {result.strips.map(strip => renderStrip(strip, getStripLayout(strip, settings)))}
      <text x="0" y={pool.baseY - 120} fill="#cbd5e1" fontSize="76" fontWeight="600">{settings.nestingMode === "2d" ? "Bauteil-Pool" :
        pool.strips.some(({ strip }) => isIndividualPartIn1D(strip, settings)) ? "Strip-Pool · Strips und Einzelbauteile" : "Strip-Pool"}</text>
      {pool.strips.map(({ strip, layout }) => renderStrip(strip, layout, true))}
    </svg>
    <div className="absolute bottom-4 left-4 flex gap-1 rounded-lg border border-slate-700 bg-slate-900/90 p-1 shadow-xl"><button type="button" onClick={() => zoomCentered(0.85)} className="rounded px-3 py-2 text-white hover:bg-slate-700" aria-label="Vergrößern">+</button><button type="button" onClick={() => zoomCentered(1.15)} className="rounded px-3 py-2 text-white hover:bg-slate-700" aria-label="Verkleinern">−</button><button type="button" onClick={() => setViewBox(initialViewBox)} className="rounded px-3 py-2 text-xs text-slate-300 hover:bg-slate-700">Einpassen</button></div>
  </div>;
}
