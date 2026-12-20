import { isNestingStale } from "@Engine/nesting/partListFreshness.js";
import { migrateNestingPartIdentities } from "@Engine/nesting/partIdentity.js";
import { countUnplacedParts, setCutPartFinished } from "@Engine/nesting/cutStatus.js";
import { createProjectProductionSource, loadProductionCncSettings } from "../productionSource.js";
import { useUnsavedEditorWarning } from "../../../shared/workspace/editor-history.js";
import { awaitProjectSaves } from "../../../shared/cache/project-save-status.js";
import { TabletEditorPanel, TabletPanelButtons } from "../../../shared/workspace/TabletEditorPanels.jsx";
import { useTabletEditorPanels } from "../../../shared/workspace/useTabletEditorPanels.js";
import { useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { useParams } from "react-router";
import SideBar from "../../../shared/components/sideBar.jsx";
import ProjectBar from "../../../shared/components/projectBar.jsx";
import CutScene from "./cutScene.jsx";
import EticketPrintDialog from "../nesting/EticketPrintDialog.jsx";
import { createNestingEticketData } from "../nesting/eticketData.js";
import { getStripLayout } from "@Engine/nesting/placement/manualStripPlacement.js";
import { DEFAULT_ETICKET_SETTINGS, normalizeEticketSettings } from "@Engine/eticket/index.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getCutStripLayout(strip, settings) {
    const stripRotation = Number(strip.rotation) === 90 ? 90 : 0;
    let plateRotation = 0;
    if (strip.packingMode === "2d" && !strip.mergedStrip) {
        plateRotation = Number(strip.plates?.[0]?.nestingRotation) === 90 ? 90 : 0;
    } else if ((strip.layoutType ?? strip.type) === "horizontal") {
        plateRotation = 90;
    }
    const isHorizontallyOriented = (plateRotation + stripRotation) % 180 === 90;
    const cutRotation = isHorizontallyOriented
        ? (stripRotation + 90) % 180
        : stripRotation;

    // Die Cut-Ansicht zeigt die Außenbreite quer und die Strip-Länge längs.
    return getStripLayout(strip, { ...settings, rotation: cutRotation });
}

function getFinishedPartKeys(nestingData = []) {
    const finishedKeys = new Set();
    const collectFromStrip = (strip) => {
        (strip.plates ?? []).forEach((plate, index) => {
            if (plate.finished) {
                finishedKeys.add(`${strip.id}-${plate.id ?? index}-${index}`);
            }
        });
    };

    nestingData.forEach((sheet) => {
        (sheet.strips ?? []).forEach(collectFromStrip);
        (sheet.nestingPlates ?? []).forEach((nestingPlate) => {
            (nestingPlate.strips ?? []).forEach(collectFromStrip);
        });
    });

    return finishedKeys;
}

function getStripStacks(strips = [], settings = {}) {
    const stacksByWidth = new Map();

    strips.forEach((strip, originalIndex) => {
        const layout = getCutStripLayout(strip, settings);
        const width = Number(layout.placedWidth) || 0;
        const length = Number(layout.placedHeight) || 0;
        const widthKey = (Math.round(width * 1000) / 1000).toFixed(3);

        if (!stacksByWidth.has(widthKey)) {
            stacksByWidth.set(widthKey, {
                width: Number(widthKey),
                strips: []
            });
        }

        stacksByWidth.get(widthKey).strips.push({
            strip,
            layout,
            originalIndex,
            width,
            length
        });
    });

    return [...stacksByWidth.values()]
        .map((stack) => ({
            ...stack,
            strips: [...stack.strips].sort((left, right) => (
                left.length - right.length || left.originalIndex - right.originalIndex
            ))
        }))
        .sort((left, right) => left.width - right.width);
}

function makePartSelection(stripEntry, itemLayout, itemIndex) {
    const { strip, originalIndex } = stripEntry;
    const { plate, width, height } = itemLayout;
    return {
        key: `${strip.id}-${plate.id ?? itemIndex}-${itemIndex}`,
        stripId: strip.id, stripOriginalIndex: originalIndex, plate, width, height
    };
}

function findCutSelection(nesting, pid, instance) {
    for (const [sheetIndex, sheet] of nesting.entries()) {
        const stacks = getStripStacks(sheet.strips ?? [], sheet.settings);
        for (const [stackIndex, stack] of stacks.entries()) {
            for (const entry of stack.strips) {
                const index = entry.layout.items.findIndex(({ plate }) =>
                    String(plate.original?.PID) === pid && (!instance || String(plate.id) === instance));
                if (index >= 0) return { sheetIndex, stackIndex, part: makePartSelection(entry, entry.layout.items[index], index) };
            }
        }
    }
    return null;
}

function CuttingView() {
    const { projectId } = useParams();
    const source = useMemo(() => createProjectProductionSource(projectId), [projectId]);
    return <div className="flex h-screen overflow-hidden bg-gray-900 text-white">
        <SideBar selected={2} />

        <CuttingEditor key={projectId} source={source} header={<ProjectBar selected={5} />} />
    </div>;
}

export function CuttingEditor({ source, header, pid, instance, revision, title }) {
    const tabletPanels = useTabletEditorPanels();
    const tablet = tabletPanels.compact;
    const praxis = source.kind === "praxis";
    const [nestingResult, setNestingResult] = useState(null);
    const [parts, setParts] = useState(null);
    const [storedStale, setStoredStale] = useState(false);
    const [loadingGeneratedData, setLoadingGeneratedData] = useState(true);
    const [loadError, setLoadError] = useState("");
    const [activeSheetIndex, setActiveSheetIndex] = useState(0);
    const [activeStackIndex, setActiveStackIndex] = useState(0);
    const [selectedPart, setSelectedPart] = useState(null);
    const [savingFinishedPart, setSavingFinishedPart] = useState(false);
    const saving = useRef(false);
    const savedDocument = useRef(null);
    useUnsavedEditorWarning(praxis && savingFinishedPart, { guardHistory: true });
    const [finishedSaveError, setFinishedSaveError] = useState("");
    const [materialCatalog, setMaterialCatalog] = useState(null);
    const [materialLoadError, setMaterialLoadError] = useState("");
    const [metadata, setMetadata] = useState(() => praxis ? null : { projectId: source.id });
    const [showEticket, setShowEticket] = useState(false);
    const [cncSettings, setCncSettings] = useState(() => ({
        eticket: { ...normalizeEticketSettings(DEFAULT_ETICKET_SETTINGS), enabled: false, printerConfigured: false }
    }));

    useEffect(() => {
        const controller = new AbortController();

        const loadMaterials = async () => {
            setMaterialLoadError("");
            try {
                const response = await axios.get("/api/materials/get", {
                    signal: controller.signal
                });
                setMaterialCatalog(
                    Array.isArray(response.data?.materials) ? response.data.materials : []
                );
            } catch (error) {
                if (error.code === "ERR_CANCELED") return;
                console.error("Materialien konnten nicht geladen werden", error);
                setMaterialCatalog([]);
                setMaterialLoadError("Kantenmaterialien konnten nicht geladen werden.");
            }
        };

        loadMaterials();
        return () => controller.abort();
    }, []);

    useEffect(() => {
        let active = true;
        source.loadMetadata().then(result => { if (active) setMetadata(result); }).catch(() => {});
        loadProductionCncSettings().then(result => { if (active) setCncSettings(result); });

        source.loadNesting().then(({ data, stale }) => {
            if (!active) return;
            savedDocument.current = data;
            setStoredStale(Boolean(stale));
            const nesting = data && migrateNestingPartIdentities(data);
            setNestingResult(nesting);
            if (pid && nesting) {
                const found = findCutSelection(nesting, pid, instance);
                if (found) {
                    setActiveSheetIndex(found.sheetIndex);
                    setActiveStackIndex(found.stackIndex);
                    setSelectedPart(found.part);
                } else {
                    setLoadError("Das Etikett gehört zu keinem platzierten Bauteil im aktuellen Zuschnitt.");
                }
            }
        }).catch(error => {
            if (active) setLoadError(error.message || "Das gespeicherte Nesting konnte nicht geladen werden.");
        }).finally(() => { if (active) setLoadingGeneratedData(false); });

        source.loadParts().then(data => { if (active) setParts(data); }).catch(() => {});
        return () => { active = false; };
    }, [source, praxis, pid, instance]);

    const activeSheet = nestingResult?.[activeSheetIndex];
    const finishedPartKeys = useMemo(() => getFinishedPartKeys(activeSheet ? [activeSheet] : []), [activeSheet]);
    const nestingStale = storedStale || isNestingStale(parts, nestingResult);
    const unplaced = praxis ? countUnplacedParts(nestingResult) : 0;
    const productionBlocked = praxis && (nestingStale || unplaced > 0);
    const settings = activeSheet?.settings;
    const stacks = useMemo(
        () => getStripStacks(activeSheet?.strips ?? [], settings),
        [activeSheet, settings]
    );
    const activeStack = stacks[activeStackIndex] ?? null;
    const hasIndividualParts = activeStack?.strips.some(
        ({ strip }) => strip.packingMode === "2d" && !strip.mergedStrip
    ) ?? false;
    const mixedStack = hasIndividualParts && activeStack.strips.some(({ strip }) => strip.packingMode !== "2d" || strip.mergedStrip);
    const isDirect2DNesting = hasIndividualParts && !mixedStack;
    const selectedStripEntry = useMemo(() => {
        if (!activeStack || !selectedPart) return null;

        return activeStack.strips.find(({ strip, originalIndex }) => (
            selectedPart.stripOriginalIndex != null
                ? originalIndex === selectedPart.stripOriginalIndex
                : strip.id === selectedPart.stripId
        )) ?? null;
    }, [activeStack, selectedPart]);
    const displayedStripEntry = selectedStripEntry ?? activeStack?.strips[0] ?? null;
    const materialsByReference = useMemo(() => {
        const references = new Map();
        (materialCatalog ?? []).forEach((material) => {
            if (material.id) references.set(String(material.id), material);
            if (material.materialNumber) {
                references.set(String(material.materialNumber), material);
            }
        });
        return references;
    }, [materialCatalog]);
    const activeEticketData = metadata && !productionBlocked && cncSettings.eticket.enabled && selectedPart?.plate?.original?.PID
        ? createNestingEticketData({
            ...metadata,
            praxisRevision: revision,
            title,
            plate: selectedPart.plate,
            productionPath: selectedStripEntry?.strip?.packingMode === "2d" && !selectedStripEntry.strip.mergedStrip ? "2d" : "1d"
        })
        : null;

    const getEdgeMaterialNumber = (reference) => {
        if (!reference) return "–";

        const normalizedReference = String(reference);
        const material = materialsByReference.get(normalizedReference);
        if (material) return material.materialNumber || material.name || "–";
        if (materialCatalog === null) return "Wird geladen …";
        return UUID_PATTERN.test(normalizedReference) ? "Material nicht gefunden" : normalizedReference;
    };

    const selectStripPart = (stripEntry, itemLayout, itemIndex) =>
        setSelectedPart(makePartSelection(stripEntry, itemLayout, itemIndex));

    const changeSheet = (index) => {
        setActiveSheetIndex(index);
        setActiveStackIndex(0);
        setSelectedPart(null);
        setShowEticket(false);
    };

    const changeStack = (index) => {
        setActiveStackIndex(index);
        setSelectedPart(null);
        setShowEticket(false);
    };

    const toggleSelectedPartFinished = async () => {
        if (!selectedPart?.key || selectedPart.plate.id == null || saving.current || productionBlocked) return;
        const finished = !finishedPartKeys.has(selectedPart.key);
        const partId = selectedPart.plate.id;
        const data = setCutPartFinished(nestingResult, activeSheetIndex, partId, finished);

        saving.current = true;
        setSavingFinishedPart(true);
        setFinishedSaveError("");
        try {
            const { responses: [response] } = await awaitProjectSaves([
                source.saveCutStatus({ data, expectedData: savedDocument.current, sheetIndex: activeSheetIndex, partId, finished })
            ], { includeResults: true });
            savedDocument.current = response?.data ?? data;
            setNestingResult(savedDocument.current);
        } catch (error) {
            setFinishedSaveError(error.response?.data?.message || error.message || "Fertig-Status konnte nicht gespeichert werden.");
        } finally {
            saving.current = false;
            setSavingFinishedPart(false);
        }
    };

    return (
        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                {header && <div className="z-20 border-b border-gray-700 bg-gray-900">{header}</div>}
                {nestingStale && <p role="status" className="bg-amber-950 px-4 py-2 text-sm text-amber-200">
                    Der Zuschnitt basiert auf einem älteren Stand der Teileliste. {praxis
                        ? "Berechne das Nesting neu, um Etiketten zu drucken und Bauteile fertigzumelden."
                        : "Prüfe das Nesting vor dem Zuschnitt."}
                </p>}
                {unplaced > 0 && <p role="status" className="bg-amber-950 px-4 py-2 text-sm text-amber-200">
                    {unplaced} {unplaced === 1 ? "Bauteil ist" : "Bauteile sind"} auf keiner Platte platziert.
                    Vervollständige das Nesting vor dem Zuschnitt.
                </p>}
                {loadError && <p role="alert" className="px-4 py-2 text-sm text-red-300">{loadError}</p>}
                {praxis && !loadingGeneratedData && !nestingResult?.length && <p className="px-4 py-2 text-sm text-gray-300">
                    Für diesen Vorgang ist noch kein Nesting gespeichert.
                </p>}
                <TabletPanelButtons panels={tabletPanels} items={[["left", "Maße & Kanten"], ["right", "Stapel & Bauteile"]]} />
                <div className={`relative min-h-0 flex-1 overflow-hidden ${tablet ? "flex flex-col" : ""}`}>
                    <div data-tour="project-cut-sheets" className={tablet ? "shrink-0 p-2" : "absolute top-2 xl:top-4 left-2 xl:left-4 right-2 xl:right-4 z-20"}>
                        <div className="bg-gray-800/95 backdrop-blur border border-gray-700 rounded-xl shadow-xl p-2 xl:p-3">
                            <div className="flex items-center gap-2 xl:gap-3">
                                <div className="text-xs xl:text-sm text-gray-400 whitespace-nowrap">
                                    Hauptplatten
                                </div>
                                <div className="h-5 w-px bg-gray-700" />
                                <div className="flex gap-2 overflow-x-auto">
                                    {nestingResult?.map((sheetPlate, index) => {
                                        const isActive = index === activeSheetIndex;
                                        return (
                                            <button
                                                key={`${sheetPlate.MID}-${sheetPlate.T}-${index}`}
                                                onClick={() => changeSheet(index)}
                                                className={`flex items-center gap-2 xl:gap-3 px-2 xl:px-4 py-2 rounded-lg border transition-all duration-200 whitespace-nowrap ${isActive
                                                    ? "bg-blue-600 border-blue-500 text-white shadow-lg shadow-blue-900/30"
                                                    : "bg-gray-900 border-gray-700 text-gray-400 hover:bg-gray-700 hover:text-white"
                                                    }`}
                                            >
                                                <span className="text-xs text-gray-400">#{index + 1}</span>
                                                <span className="font-medium text-sm">{sheetPlate.MID}</span>
                                                <span className="text-xs opacity-70">{sheetPlate.T} mm</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>
                    </div>

                    <div data-tablet-layout={tablet || undefined} className={tablet ? "tablet-editor-stage relative min-h-0 flex-1" : "contents"}>
                    <TabletEditorPanel panels={tabletPanels} name="right">
                    <div data-tour="project-cut-stack" className={`flex flex-col gap-2 xl:gap-3 ${tablet ? "p-2" : "absolute top-20 xl:top-24 right-2 xl:right-4 z-20 w-[min(24rem,calc(100%-1rem))]"}`}>
                        <div className="flex items-center gap-1 xl:gap-3 bg-gray-800/90 backdrop-blur border border-gray-700 rounded-lg px-2 xl:px-4 py-2 xl:py-3 shadow-lg">
                            <span className="rounded-lg border border-gray-700 bg-gray-900 px-2 xl:px-4 py-2 whitespace-nowrap text-gray-400 text-xs xl:text-sm">
                                Stapel {stacks.length ? activeStackIndex + 1 : 0} | {stacks.length}
                            </span>
                            <button
                                onClick={() => changeStack(Math.max(0, activeStackIndex - 1))}
                                disabled={activeStackIndex <= 0}
                                className="rounded-lg border border-gray-700 bg-gray-900 px-2 xl:px-4 py-2 whitespace-nowrap text-gray-400 transition hover:bg-gray-700 hover:text-white disabled:opacity-40 disabled:hover:bg-gray-900 disabled:hover:text-gray-400"
                            >
                                Prev
                            </button>
                            <button
                                onClick={() => changeStack(Math.min(stacks.length - 1, activeStackIndex + 1))}
                                disabled={activeStackIndex >= stacks.length - 1}
                                className="rounded-lg border border-gray-700 bg-gray-900 px-2 xl:px-4 py-2 whitespace-nowrap text-gray-400 transition hover:bg-gray-700 hover:text-white disabled:opacity-40 disabled:hover:bg-gray-900 disabled:hover:text-gray-400"
                            >
                                Next
                            </button>
                        </div>

                        <div className="max-h-[calc(100vh-13rem)] overflow-y-auto rounded-lg border border-gray-700 bg-gray-800/90 px-2 py-2 shadow-lg backdrop-blur xl:px-4 xl:py-3">
                            <div className="text-xs text-gray-400">{selectedStripEntry?.strip.packingMode === "2d" && !selectedStripEntry.strip.mergedStrip ? "Einzelbauteil" : "Bauteile im Strip"}</div>
                            {selectedStripEntry ? (
                                <>
                                    <div className="mt-1 text-sm font-semibold text-white xl:text-base">
                                        {selectedStripEntry.layout.items.length} Bauteile
                                    </div>
                                    <div className="mt-3 space-y-2">
                                        {selectedStripEntry.layout.items.map((itemLayout, itemIndex) => {
                                            const plate = itemLayout.plate;
                                            const origin = plate.original?.Herkunftsobjekt ?? plate.Herkunftsobjekt;
                                            const partKey = `${selectedStripEntry.strip.id}-${plate.id ?? itemIndex}-${itemIndex}`;
                                            const isSelected = selectedPart?.key === partKey;
                                            const isFinished = finishedPartKeys.has(partKey);

                                            return (
                                                <button
                                                    key={partKey}
                                                    type="button"
                                                    onClick={() => selectStripPart(selectedStripEntry, itemLayout, itemIndex)}
                                                    className={`w-full rounded-lg border px-3 py-2 text-left transition ${isSelected
                                                        ? "border-blue-500 bg-blue-600/30"
                                                        : "border-gray-700 bg-gray-900 hover:border-gray-600 hover:bg-gray-700"
                                                        }`}
                                                >
                                                    <div className="flex items-start justify-between gap-3">
                                                        <div className="min-w-0">
                                                            <div className="text-sm font-medium text-white">
                                                                <span>
                                                                    {plate.original?.Objektname ?? plate.Objektname ?? `Bauteil ${itemIndex + 1}`}
                                                                </span>
                                                                {origin && (
                                                                    <span className="ml-2 text-xs font-normal text-gray-400">
                                                                        ({origin})
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="mt-0.5 text-xs text-gray-400">
                                                                {itemLayout.width} × {itemLayout.height} mm
                                                            </div>
                                                        </div>
                                                        {isFinished && (
                                                            <span className="shrink-0 rounded bg-emerald-900/70 px-2 py-0.5 text-[11px] text-emerald-300">
                                                                Fertig
                                                            </span>
                                                        )}
                                                    </div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                    {activeEticketData && (
                                        <button
                                            type="button"
                                            onClick={() => setShowEticket(true)}
                                            className="mt-3 w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow hover:bg-blue-500"
                                        >
                                            Eticket drucken
                                        </button>
                                    )}
                                    {selectedPart && (
                                        <button
                                            type="button"
                                            onClick={toggleSelectedPartFinished}
                                            disabled={savingFinishedPart || productionBlocked}
                                            className={`mt-3 w-full rounded border px-3 py-2 text-sm transition ${finishedPartKeys.has(selectedPart.key)
                                                ? "border-gray-500 bg-gray-700 text-gray-200 hover:bg-gray-600"
                                                : "border-emerald-600 bg-emerald-700 text-white hover:bg-emerald-600"
                                                } disabled:cursor-wait disabled:opacity-60`}
                                        >
                                            {savingFinishedPart
                                                ? "Speichert …"
                                                : finishedPartKeys.has(selectedPart.key)
                                                ? "Als offen markieren"
                                                : "Als fertig markieren"}
                                        </button>
                                    )}
                                    {finishedSaveError && (
                                        <div role="alert" className="mt-2 text-xs text-red-300">
                                            {finishedSaveError}
                                        </div>
                                    )}
                                </>
                            ) : (
                                <div className="mt-2 text-sm text-gray-400">
                                    Bauteil anklicken, um alle Bauteile des zugehörigen Strips anzuzeigen.
                                </div>
                            )}
                        </div>
                    </div></TabletEditorPanel>

                    <TabletEditorPanel panels={tabletPanels} name="left">
                    <div data-tour="project-cut-part" className={tablet ? "p-2" : "absolute top-20 xl:top-24 left-2 xl:left-4 z-20 max-w-[min(24rem,calc(100%-1rem))]"}>
                        <div className="bg-gray-800/90 backdrop-blur border border-gray-700 rounded-lg px-2 xl:px-4 py-2 xl:py-3 shadow-lg max-h-[calc(100vh-12rem)] overflow-y-auto">
                            {activeStack ? (
                                <>
                                    <div className="text-xs text-gray-400 mb-1">
                                        {mixedStack ? "Stapel mit Strips und Einzelbauteilen" : isDirect2DNesting ? "Bauteil-Stapel" : "Strip-Stapel"}
                                    </div>
                                    <div className="font-semibold text-white text-sm xl:text-lg">
                                        Außenbreite {activeStack.strips[0].strip.plates[0].originalWidth} mm
                                    </div>
                                    {displayedStripEntry && (
                                        <div className="mt-1 text-sm text-gray-300">
                                            {displayedStripEntry.strip.packingMode === "2d" && !displayedStripEntry.strip.mergedStrip ? "Bauteil-Außenmaße" : "Strip-Außenmaße"} {displayedStripEntry.width} × {displayedStripEntry.length} mm
                                        </div>
                                    )}
                                    <div className="text-xs text-gray-400 mt-1">
                                        {activeStack.strips.length} {mixedStack ? "Strips / Einzelbauteile" : isDirect2DNesting ? "Bauteile" : "Strips"}, nach Länge sortiert
                                    </div>

                                    <div className="border-t border-gray-700 mt-3 pt-3">
                                        {selectedPart ? (
                                            <>
                                                <div className="text-xs text-blue-300 mb-1">Aktuelles Bauteil</div>
                                                <div className="font-semibold text-white text-sm xl:text-base">
                                                    {selectedPart.plate.original?.Objektname ?? selectedPart.plate.Objektname ?? "Bauteil"}
                                                </div>
                                                <div className="text-sm text-gray-300 mt-1">
                                                    {selectedPart.width} × {selectedPart.height} mm
                                                </div>
                                                {selectedPart.plate.original?.PID && (
                                                    <div className="text-xs text-gray-400 mt-1">
                                                        PID: {selectedPart.plate.original.praxisPartNumber ?? selectedPart.plate.original.PID}
                                                    </div>
                                                )}
                                                <div className="text-xs text-gray-400 mt-2 space-y-1">
                                                    <div>Kante Oben: {getEdgeMaterialNumber(selectedPart.plate.EdgeT)}</div>
                                                    <div>Kante Rechts: {getEdgeMaterialNumber(selectedPart.plate.EdgeR)}</div>
                                                    <div>Kante Links: {getEdgeMaterialNumber(selectedPart.plate.EdgeL)}</div>
                                                    <div>Kante Unten: {getEdgeMaterialNumber(selectedPart.plate.EdgeB)}</div>
                                                </div>
                                                {materialLoadError && (
                                                    <div className="mt-2 text-xs text-amber-300">
                                                        {materialLoadError}
                                                    </div>
                                                )}
                                            </>
                                        ) : (
                                            <div className="text-sm text-gray-400">
                                                Strip oder Bauteil anklicken, um die Informationen anzuzeigen.
                                            </div>
                                        )}
                                    </div>
                                </>
                            ) : (
                                <div className="text-sm text-gray-400">
                                    {loadingGeneratedData
                                        ? "Nesting-Daten werden geladen …"
                                        : "Keine Strips für diese Hauptplatte vorhanden."}
                                </div>
                            )}
                        </div>
                    </div></TabletEditorPanel>

                    <div data-tour="project-cut-canvas" className="absolute inset-0">
                        <CutScene
                            key={`${activeSheetIndex}-${activeStackIndex}`}
                            stack={activeStack}
                            onSelectPart={setSelectedPart}
                            onBackgroundClick={() => setSelectedPart(null)}
                            selectedPartKey={selectedPart?.key}
                            finishedPartKeys={finishedPartKeys}
                            cncSettings={cncSettings}
                        />
                    </div>
                    </div>
                </div>
            {showEticket && activeEticketData && (
                <EticketPrintDialog
                    ticket={activeEticketData}
                    configuredSettings={cncSettings.eticket}
                    onClose={() => setShowEticket(false)}
                />
            )}
        </section>
    );
}

export default CuttingView;
