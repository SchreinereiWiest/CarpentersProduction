import { countUnplacedParts, getPlacedCutParts } from "@Engine/nesting/cutStatus.js";
import { getPlateSeparationCuts } from "@Engine/nesting/cutPlan.js";
import { getPlacedNestingStrips, nestingStripPartsKey, setNestingStripsFinished } from "@Engine/nesting/nestingStatus.js";
import { nestingMaterialKey, resolveNestingSelection, sameNestingId as samePlacement, toggleNestingSelection } from "@Engine/nesting/selection.js";
import { validateStripMerge } from "@Engine/nesting/placement/mergePlacedStrips.js";
import { isPartGroup } from "@Engine/shared/part-list.js";
import { isNestingStale } from "@Engine/nesting/partListFreshness.js";
import { visiblePartList } from "@Engine/shared/part-list.js";
import { awaitProjectSaves } from "../../../shared/cache/project-save-status.js";
import { useEditorCommands } from "../../../shared/workspace/editor-commands.js";
import { useEditorHistory, useUnsavedEditorWarning } from "../../../shared/workspace/editor-history.js";
import { useCallback, useId, useMemo, useRef, useState } from 'react'
import SideBar from '../../../shared/components/sideBar.jsx';
import axios from 'axios';
import { useParams } from 'react-router';
import { useEffect } from "react";
import ProjectBar from '../../../shared/components/projectBar.jsx';
import { calculateNesting } from '@Engine/nesting/nestingAlgorythm.js';
import { findStorageMaterial } from '@Engine/nesting/helper/parseStorageMaterial.js';
import NestingScene from './nestingscene.jsx';
import { defaultSettings } from '@Engine/nesting/helper/defaults.js';
import {
    configureStripPlacement,
    findFreeSpaceAt,
    getStripLayout,
    isIndividualPartIn1D,
    isIndividualPartPlacement
} from '@Engine/nesting/placement/manualStripPlacement.js';
import { canSplitPoolStrip, createIndividualPartPlacement, splitPoolStripIntoIndividualParts } from "@Engine/nesting/placement/individualPartPlacement.js";
import { createEmptyNestingPlate, nestStrips } from '@Engine/nesting/placement/nestingPlate.js';
import { nestWithRemainingPlates } from '@Engine/nesting/placement/nestRemaining.js';
import { sortPlates } from '@Engine/nesting/placement/sortPlates.js';
import { placeStrip as placeStripOnNestingPlate } from '@Engine/nesting/placement/placeStrip.js';
import {
    rebuildStripsAtSavedPositions,
    saveStripPositions
} from '@Engine/nesting/placement/rebuildStripPositions.js';
import NestingSettingsModal from "./nestingSettingsModal.jsx"
import { calculateEdgeRequirements } from "@Engine/nesting/edge-requirements.js";
import { CALCULATION_SOURCES } from "@Engine/contracts/project/calculation-source.js";
import {
    filterPartListByMaterial,
    replaceNestingMaterial
} from "./recalculateMaterial.js";
import { createProjectProductionSource, loadProductionCncSettings } from "../productionSource.js";
import CutPlanPanel from "./CutPlanPanel.jsx";
import EticketPrintDialog from "./EticketPrintDialog.jsx";
import { createNestingEticketData } from "./eticketData.js";
import { DEFAULT_ETICKET_SETTINGS, normalizeEticketSettings } from "@Engine/eticket/index.js";
import { migrateNestingPartIdentities } from "@Engine/nesting/partIdentity.js";
import { TabletEditorPanel, TabletPanelButtons } from "../../../shared/workspace/TabletEditorPanels.jsx";
import { useTabletEditorPanels } from "../../../shared/workspace/useTabletEditorPanels.js";
import { useWorkspaceViewport } from "../../../shared/workspace/workspace-viewport.js";
import SidebarIcon from "../../../shared/components/SidebarIcon.jsx";

const RECALCULATE_LONG_PRESS_MS = 650;

const partDescription = part => `${part.original?.Objektname || "Bauteil"} · PID ${part.original?.praxisPartNumber ?? part.original?.PID ?? "–"} · ${part.originalWidth ?? part.width} × ${part.originalHeight ?? part.height} mm`;

function StripStatus({ strip }) {
    return <span className={`shrink-0 ${strip.nestingFinished ? "text-emerald-300" : "text-slate-400"}`}>
        <span aria-hidden="true">{strip.nestingFinished ? "✓" : "○"}</span> {strip.nestingFinished ? "Fertig" : "Offen"}
    </span>;
}
const ACTIVE_SHEET_PANEL_TOP = "top-20 xl:top-24";
const noPlacementSpace = strip => isIndividualPartPlacement(strip)
    ? "Dort ist nicht genug freie Fläche für dieses Bauteil."
    : "Dort ist nicht genug freie Fläche für diesen Strip.";

const edgeLengthFormatter = new Intl.NumberFormat("de-DE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
});

function NestingView() {
    const { projectId } = useParams();
    const source = useMemo(() => createProjectProductionSource(projectId), [projectId]);
    return <div className="flex h-screen overflow-hidden bg-gray-900 text-white">
        <SideBar selected={2} />

        <NestingEditor key={projectId} source={source} header={<ProjectBar selected={4} />} />
    </div>;
}

function validatePraxisParts(parts, materials) {
    const rows = visiblePartList(parts).flatMap(root => isPartGroup(root) ? (root.Children ?? []) : [root]);
    if (!rows.length) throw new Error("Lege mindestens ein Bauteil an, bevor du das Nesting berechnest.");
    const available = new Set(materials.filter(material => material.kind !== "edge")
        .map(material => String(material.materialNumber ?? "").trim().toLowerCase()).filter(Boolean));
    const invalid = rows.find(row => !available.has(String(row.MID ?? "").trim().toLowerCase()));
    if (invalid) throw new Error(`Wähle für „${invalid.Objektname}“ ein gültiges Plattenmaterial.`);
    const invalidSize = rows.find(row => ["L", "B", "T"].some(field => !Number.isFinite(Number(row[field])) || Number(row[field]) <= 0));
    if (invalidSize) throw new Error(`Prüfe die Maße von „${invalidSize.Objektname}“.`);
}

function alignMaterialSettings(parts, oldNesting, settings) {
    if (!oldNesting?.length) return settings;
    const key = row => JSON.stringify([row.MID, Number(row.T)]);
    const old = new Map(oldNesting.map((sheet, index) => [key(sheet), settings[index] ?? sheet.settings]));
    const rows = visiblePartList(parts).flatMap(root => isPartGroup(root) ? (root.Children ?? []) : [root]);
    return [...new Set(rows.map(key))].map(material => old.get(material) ?? {});
}

export function NestingEditor({ source, header, revision, title }) {
    const tabletPanels = useTabletEditorPanels();
    const tablet = tabletPanels.compact;
    const { width, height } = useWorkspaceViewport();
    const narrowPanel = width < 1000 || height < 700;
    const panelDensity = tablet && (height < 1000 || narrowPanel) ? (narrowPanel ? "short" : "compact") : undefined;
    const compactActions = width < 1300;
    const [actionsOpen, setActionsOpen] = useState(false);
    const actionsId = useId();
    const praxis = source.kind === "praxis";
    const [metadata, setMetadata] = useState(() => praxis ? null : { projectId: source.id });
    const [cncSettings, setCncSettings] = useState(() => ({
        eticket: { ...normalizeEticketSettings(DEFAULT_ETICKET_SETTINGS), enabled: false, printerConfigured: false }
    }));
    const [content, setContent] = useState(null);
    const [storageMaterials, setStorageMaterials] = useState([]);
    const [catalogError, setCatalogError] = useState(false);

    const editor = useEditorHistory({ nestingResult: undefined, settings: [defaultSettings] });
    const { nestingResult, settings } = editor.history.present;
    const { reset } = editor;
    const setNestingResult = update => editor.commit(current => {
        const next = typeof update === "function" ? update(current.nestingResult) : update;
        return next === current.nestingResult ? current : { ...current, nestingResult: next };
    });
    const setSettings = update => {
        const action = praxis ? editor.commit : editor.sync;
        action(current => ({ ...current, settings: update(current.settings) }));
    };
    const editorRef = useRef(null);
    const savePending = useRef(false);
    const [savingLayout, setSavingLayout] = useState(false);
    const [savedLayout, setSavedLayout] = useState(null);
    const [savedDocument, setSavedDocument] = useState(null);
    const [savedSettings, setSavedSettings] = useState(null);
    const [storedStale, setStoredStale] = useState(false);
    const [saveMessage, setSaveMessage] = useState("");
    const [saveError, setSaveError] = useState("");
    const dirty = Boolean(nestingResult && savedLayout !== nestingResult && (editor.canUndo || editor.canRedo))
        || (praxis && savedSettings && settings !== savedSettings);
    useUnsavedEditorWarning(Boolean(dirty || (praxis && savingLayout)), { guardHistory: praxis });

    const [loadingGeneratedData, setLoadingGeneratedData] = useState(true);
    const [showSettings, setShowSettings] = useState(false);
    const [rebuildOnRemove, setRebuildOnRemove] = useState(true);
    const recalculatePressTimerRef = useRef(null);
    const longRecalculationTriggeredRef = useRef(false);

    async function readMaterials() {
        try {
            const { data } = await axios.get("/api/materials/get");
            return { materials: Array.isArray(data?.materials) ? data.materials : [], unavailable: false };
        } catch {
            return { materials: [], unavailable: true };
        }
    }

    async function getCalculationMaterials() {
        if (storageMaterials.length) return storageMaterials;
        const { materials, unavailable } = await readMaterials();
        setCatalogError(unavailable);
        if (praxis && unavailable) throw new Error("Der Materialkatalog konnte nicht geladen werden.");
        setStorageMaterials(materials);
        return materials;
    }

    function resultsState(data, plannedSettings) {
        return {
            nestingResult: data,
            settings: plannedSettings?.length ? plannedSettings.map(setting => ({ ...defaultSettings, ...setting }))
                : data?.length ? data.map(sheet => ({ ...defaultSettings, ...sheet.settings })) : [defaultSettings]
        };
    }

    function acceptNesting(data, plannedSettings, stale = false) {
        const next = resultsState(data, plannedSettings);
        reset(next);
        setSavedLayout(next.nestingResult ?? null);
        setSavedSettings(next.settings);
        setStoredStale(stale);
    }

    useEffect(() => {
        let active = true;
        source.loadMetadata().then(result => { if (active) setMetadata(result); }).catch(() => {});
        loadProductionCncSettings().then(result => { if (active) setCncSettings(result); });

        async function load() {
            try {
                const [file, parts, catalog] = await Promise.all([
                    source.loadNesting(), source.loadParts().catch(error => {
                        if (praxis) throw error;
                        return null;
                    }), readMaterials()
                ]);
                if (!active) return;
                setSavedDocument(file.data ?? null);
                setContent(visiblePartList(parts));
                setStorageMaterials(catalog.materials);
                setCatalogError(catalog.unavailable);

                if (file.data) {
                    const data = migrateNestingPartIdentities(file.data).map(sheet => {
                        const material = findStorageMaterial(sheet.MID, sheet.T, catalog.materials);
                        const hasGrain = material?.maser ?? sheet.storageMaterialHasGrain ?? false;
                        return {
                            ...sheet,
                            storageMaterialFound: Boolean(material),
                            storageMaterialFallback: !material,
                            storageMaterialName: material?.name ?? null,
                            storageMaterialHasGrain: hasGrain,
                            settings: {
                                ...defaultSettings,
                                ...sheet.settings,
                                allowRotation: hasGrain ? false : (sheet.settings?.allowRotation ?? defaultSettings.allowRotation)
                            }
                        };
                    });
                    acceptNesting(data, file.settings, file.stale);
                } else if (!praxis && parts && file.calculationSource !== CALCULATION_SOURCES.SERVER) {
                    const data = calculateNesting(parts, [defaultSettings], catalog.materials);
                    const queued = await source.saveNesting(data, { calculationSource: CALCULATION_SOURCES.CLIENT });
                    if (!active) return;
                    acceptNesting(queued?.data ?? data);
                    setSavedDocument(queued?.data ?? data);
                    void queued?.syncPromise?.then(result => {
                        if (active && result?.calculationSource === CALCULATION_SOURCES.SERVER && Array.isArray(result.data)) {
                            editor.sync(current => current.nestingResult === (queued?.data ?? data)
                                ? resultsState(result.data) : current);
                            setSavedLayout(result.data);
                            setSavedDocument(result.data);
                        }
                    });
                } else {
                    acceptNesting(undefined, file.settings);
                }
            } catch (error) {
                if (active) setSaveError(error.message || "Das Nesting konnte nicht geladen werden.");
            } finally {
                if (active) setLoadingGeneratedData(false);
            }
        }

        void load();
        return () => { active = false; };
    // Each adapter represents a single mounted production context.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [source]);

    async function recalculate({ all = false } = {}) {
        if (loadingGeneratedData || savePending.current || (!all && !activeSheet)) return;
        const hasManualPlacements = (all ? nestingResult ?? [] : [activeSheet]).some(sheet =>
            [...(sheet?.strips ?? []), ...(sheet?.emptyStrips ?? [])].some(strip => strip.mergedStrip ||
                isIndividualPartIn1D(strip, sheet.settings ?? defaultSettings)));
        if ((praxis || tablet || hasManualPlacements) && nestingResult?.length && !window.confirm(all
            ? "Das Nesting neu berechnen? Die manuelle Anordnung und Fertigmarkierungen werden ersetzt."
            : "Dieses Material neu berechnen? Seine manuelle Anordnung und Fertigmarkierungen werden ersetzt.")) return;

        savePending.current = true;
        setSavingLayout(true);
        setSaveMessage("");
        setSaveError("");
        try {
            const parts = await source.loadParts();
            if (!parts) throw new Error("Für die Berechnung fehlt eine Teileliste.");
            setContent(visiblePartList(parts));
            const materials = await getCalculationMaterials();
            if (praxis) validatePraxisParts(parts, materials);
            const input = all ? parts : filterPartListByMaterial(parts, activeSheet);
            if (!input.length) throw new Error("Für dieses Material sind keine Bauteile vorhanden. Berechne das gesamte Nesting neu.");
            const calculationSettings = all
                ? (praxis ? alignMaterialSettings(parts, nestingResult, settings) : settings)
                : [settings[activeSheetIndex] ?? activeSettingsForSheet];
            const computed = calculateNesting(input, calculationSettings, materials);
            if (!computed.length && praxis) throw new Error("Die Berechnung hat keine Platten erzeugt.");
            const data = all ? computed : replaceNestingMaterial(nestingResult, activeSheetIndex, computed[0]);
            const nextSettings = all ? data.map(sheet => sheet.settings)
                : settings.map((setting, index) => index === activeSheetIndex ? computed[0].settings : setting);
            const response = await source.saveNesting(data, {
                settings: nextSettings, calculationSource: CALCULATION_SOURCES.CLIENT, calculated: true,
                expectedData: savedDocument
            });
            const sync = response?.syncPromise ? await response.syncPromise : response;
            const result = await awaitProjectSaves([sync]);
            const authoritative = sync?.data ?? response?.data ?? data;
            const next = resultsState(authoritative, praxis ? (response?.settings ?? nextSettings) : undefined);
            if (all) {
                reset(next);
                setActiveSheetIndex(0);
            } else {
                editor.commit(next);
            }
            clearSelection();
            setCutPlanBoardId(null);
            setSavedLayout(next.nestingResult);
            setSavedDocument(authoritative);
            setSavedSettings(next.settings);
            setStoredStale(Boolean(response?.stale));
            setSaveMessage(result.status === "local" ? "Lokal gespeichert" : "Gespeichert");
        } catch (error) {
            setSaveError(error.response?.data?.message || error.message || "Die Berechnung konnte nicht gespeichert werden.");
        } finally {
            savePending.current = false;
            setSavingLayout(false);
        }
    }

    const startRecalculatePress = event => {
        if (praxis || (event.pointerType === "mouse" && event.button !== 0)) return;
        clearTimeout(recalculatePressTimerRef.current);
        longRecalculationTriggeredRef.current = false;
        recalculatePressTimerRef.current = setTimeout(() => {
            longRecalculationTriggeredRef.current = true;
            void recalculate({ all: true });
        }, RECALCULATE_LONG_PRESS_MS);
    };
    const finishRecalculatePress = () => clearTimeout(recalculatePressTimerRef.current);
    const handleRecalculateClick = () => {
        if (longRecalculationTriggeredRef.current) {
            longRecalculationTriggeredRef.current = false;
            return;
        }
        void recalculate();
    };
    useEffect(() => () => clearTimeout(recalculatePressTimerRef.current), []);

    async function saveNestingLayout() {
        if (!canSaveLayout || savePending.current) return;
        savePending.current = true;
        setSavingLayout(true);
        setSaveMessage("");
        setSaveError("");
        try {
            const settingsOnly = praxis && (!nestingResult || nestingResult === savedLayout);
            const response = settingsOnly
                ? await source.saveSettings(settings)
                : await source.saveNesting(nestingResult, { settings, expectedData: savedDocument });
            const result = await awaitProjectSaves([response], { includeResults: true });
            setSavedLayout(nestingResult ?? null);
            if (!settingsOnly) setSavedDocument(result.responses[0]?.data ?? nestingResult ?? null);
            setSavedSettings(settings);
            if (response?.stale !== undefined) setStoredStale(response.stale);
            setSaveMessage(result.status === "local" ? "Lokal gespeichert" : "Gespeichert");
        } catch (error) {
            setSaveError(error.response?.data?.message || error.message || "Das Nesting konnte nicht gespeichert werden.");
        } finally {
            savePending.current = false;
            setSavingLayout(false);
        }
    }

    const [activeSheetIndex, setActiveSheetIndex] = useState(0);
    const [cutPlanBoardId, setCutPlanBoardId] = useState(null);
    const activeSheet = nestingResult?.[activeSheetIndex];
    const cutPlanBoard = activeSheet?.nestingPlates?.find(board => samePlacement(board.id, cutPlanBoardId))
        ?? activeSheet?.nestingPlates?.[0];
    const nestingStale = storedStale || isNestingStale(content, nestingResult);
    const unplaced = praxis ? countUnplacedParts(nestingResult) : 0;
    const activeMaterialEdgeRequirements = calculateEdgeRequirements(nestingResult, activeSheet?.MID, storageMaterials);
    const sheetSettings = (praxis && activeSheet?.settings) || settings[activeSheetIndex] || activeSheet?.settings || defaultSettings;
    const hasGrain = activeSheet?.storageMaterialHasGrain === true;
    const activeSettingsForSheet = hasGrain && sheetSettings.allowRotation
        ? { ...sheetSettings, allowRotation: false } : sheetSettings;
    const plannedSettings = settings[activeSheetIndex] ?? defaultSettings;
    const settingsAwaitCalculation = praxis && activeSheet && Object.keys(plannedSettings)
        .some(key => JSON.stringify(plannedSettings[key]) !== JSON.stringify(activeSheet.settings[key] ?? defaultSettings[key]));
    const isDirect2DNesting = activeSettingsForSheet.nestingMode === "2d";

    const [stripSelection, setStripSelection] = useState(null);
    const [activePartSelection, setActivePartSelection] = useState(null);
    const [multiSelection, setMultiSelection] = useState(null);
    const [labelPartId, setLabelPartId] = useState(null);
    const [showEticket, setShowEticket] = useState(false);
    const [placementMessage, setPlacementMessage] = useState("");
    const clearSelection = useCallback(() => {
        setStripSelection(null);
        setActivePartSelection(null);
        setMultiSelection(null);
        setLabelPartId(null);
        setShowEticket(false);
        setPlacementMessage("");
    }, [setPlacementMessage, setShowEticket]);
    useEffect(() => {
        if (!showEticket && !stripSelection && !multiSelection) return;
        const escape = event => {
            if (event.key !== "Escape") return;
            if (showEticket) setShowEticket(false);
            else clearSelection();
        };
        window.addEventListener("keydown", escape, true);
        return () => window.removeEventListener("keydown", escape, true);
    }, [clearSelection, multiSelection, showEticket, stripSelection]);
    const activeStrip = (stripSelection?.isPool ? activeSheet?.emptyStrips : activeSheet?.strips)?.find(
        strip => samePlacement(strip.id, stripSelection?.strip.id)
    );
    const activePoolStrip = stripSelection?.isPool ? activeStrip : null;
    const activePart = activeStrip?.plates?.find(part => samePlacement(part.id, activePartSelection?.plate.id));
    const selectedIndividual = isIndividualPartIn1D(activeStrip, activeSettingsForSheet);
    const selectedPartPlacement = !activeStrip?.mergedStrip && (isDirect2DNesting || selectedIndividual);
    const hasMixedPlacements = [...(activeSheet?.strips ?? []), ...(activeSheet?.emptyStrips ?? [])]
        .some(strip => isDirect2DNesting ? strip.mergedStrip : isIndividualPartPlacement(strip));
    const basePartRotation = selectedIndividual && Number(activePoolStrip?.plates[0]?.nestingRotation) === 90 ? 90 : 0;
    const displayedRotation = (Number(activePoolStrip?.rotation ?? 0) + basePartRotation) % 180;
    const canSplitSelectedStrip = !loadingGeneratedData && !savingLayout && canSplitPoolStrip(activePoolStrip, activeSettingsForSheet);
    const selectStrip = (strip, isPool = false) => {
        if (strip && !isPool) setCutPlanBoardId(strip.sheet);
        setMultiSelection(null);
        setLabelPartId(null);
        setStripSelection(strip ? { strip, isPool } : null);
        if ((isDirect2DNesting || isIndividualPartPlacement(strip)) && strip?.plates?.length === 1) {
            setActivePartSelection({ strip, plate: strip.plates[0] });
        } else if (!strip?.plates?.some(plate => String(plate.id) === String(activePartSelection?.plate?.id))) {
            setActivePartSelection(null);
        }
        setPlacementMessage("");
    };
    const selectPart = ({ strip, plate, isPool = stripSelection?.isPool ?? false }) => {
        if (!strip || !plate) return;
        if (!isPool) setCutPlanBoardId(strip.sheet);
        setMultiSelection(null);
        setLabelPartId(null);
        setStripSelection({ strip, isPool });
        setActivePartSelection({ strip, plate });
        setPlacementMessage("");
    };
    const selectStripById = (stripId) => {
        const strip = [
            ...(activeSheet?.strips ?? []),
            ...(activeSheet?.emptyStrips ?? [])
        ].find(candidate => String(candidate.id) === String(stripId));
        if (strip) selectStrip(strip, activeSheet.emptyStrips?.includes(strip));
    };
    const boardFor = strip => activeSheet?.nestingPlates?.find(board => samePlacement(board.id, strip.sheet)
        && board.strips?.some(entry => samePlacement(entry.id, strip.id)));
    const changeMultiSelection = (strip, plate, { start = false, isPool = false } = {}) => {
        if (savePending.current) return;
        const board = !isPool && boardFor(strip);
        if (!board || (!start && multiSelection && !samePlacement(board.id, multiSelection.boardId))) {
            clearSelection();
            if (!start) {
                selectStrip(strip, isPool);
                if (plate) selectPart({ strip, plate, isPool });
            }
            return;
        }
        const canonical = board.strips.find(entry => samePlacement(entry.id, strip.id));
        setCutPlanBoardId(board.id);
        setMultiSelection(previous => toggleNestingSelection(start ? null : previous, activeSheet, board.id, canonical, plate));
        if (start || samePlacement(plate?.id, labelPartId) || (!plate && canonical.plates.some(part => samePlacement(part.id, labelPartId)))) {
            setLabelPartId(null);
        }
        setStripSelection(null);
        setActivePartSelection(null);
        setPlacementMessage("");
    };

    const resolved = resolveNestingSelection(activeSheet, multiSelection);
    const selectedRows = resolved ? resolved.groups.flatMap(({ strip, parts }) => parts.map(plate => ({ strip, plate })))
        : activePart && !activePoolStrip ? [{ strip: activeStrip, plate: activePart }] : [];
    const selectedStrips = resolved ? resolved.groups.filter(({ parts }) => parts.length).map(({ strip }) => strip)
        : activeStrip && !activePoolStrip ? [activeStrip] : [];
    const finishedCount = selectedStrips.filter(strip => strip.nestingFinished).length;
    const finishing = selectedStrips.length > finishedCount;
    const savedSheetIndex = savedLayout?.findIndex(sheet => nestingMaterialKey(sheet) === nestingMaterialKey(activeSheet)) ?? -1;
    const savedSheet = savedLayout?.[savedSheetIndex];
    const savedParts = selectedRows.length ? getPlacedCutParts(savedSheet) : null;
    const isSavedPart = plate => {
        const saved = savedParts?.get(String(plate.id));
        return saved && String(saved.original?.PID ?? "") === String(plate.original?.PID ?? "");
    };
    const savedStrips = selectedStrips.length ? getPlacedNestingStrips(savedSheet) : null;
    const statusTargets = selectedStrips.map(strip => {
        const savedStrip = savedStrips?.get(String(strip.id));
        return savedStrip && nestingStripPartsKey(savedStrip) === nestingStripPartsKey(strip) ? savedStrip : null;
    });
    const finishBlocked = !selectedStrips.length ? ""
        : praxis && nestingStale ? "Aktualisiere zuerst das Nesting."
        : statusTargets.some(strip => !strip) ? "Speichere zuerst die ausgewählten Strips." : "";
    const ticketSelection = resolved ? selectedRows.find(({ plate }) => samePlacement(plate.id, labelPartId))
        : activePart ? { strip: activeStrip, plate: activePart } : null;
    const ticketPart = ticketSelection?.plate;
    const canChooseEticket = cncSettings.eticket.enabled === true && !activePoolStrip && (metadata?.projectId || metadata?.praxisId)
        && (!praxis || (!dirty && !nestingStale && !unplaced && revision != null));
    const canPrintPart = plate => canChooseEticket && plate?.id != null && String(plate.original?.PID ?? "").trim() && isSavedPart(plate);
    const activeEticketData = canPrintPart(ticketPart)
        ? createNestingEticketData({
            ...metadata,
            praxisRevision: revision,
            title,
            plate: ticketPart,
            productionPath: ticketSelection.strip.packingMode === "2d" && !ticketSelection.strip.mergedStrip ? "2d" : "1d"
        })
        : null;

    const toggleFinished = async () => {
        if (!selectedStrips.length || finishBlocked || savePending.current || !savedDocument) return;
        const material = nestingMaterialKey(activeSheet);
        const updatedLayouts = new WeakMap();
        const withFinished = layout => {
            if (!layout) return layout;
            if (!updatedLayouts.has(layout)) {
                const index = layout.findIndex(sheet => nestingMaterialKey(sheet) === material);
                updatedLayouts.set(layout, setNestingStripsFinished(layout, index, statusTargets, finishing));
            }
            return updatedLayouts.get(layout);
        };
        savePending.current = true;
        setSavingLayout(true);
        setSaveError("");
        try {
            const data = withFinished(savedDocument);
            const result = await awaitProjectSaves([source.saveNestingStatus({
                data, expectedData: savedDocument, sheetIndex: savedSheetIndex,
                stripIds: statusTargets.map(strip => strip.id), finished: finishing
            })], { includeResults: true });
            setSavedDocument(result.responses[0]?.data ?? data);
            setSavedLayout(withFinished(savedLayout));
            editor.mapSnapshots(snapshot => ({ ...snapshot, nestingResult: withFinished(snapshot.nestingResult) }));
            setSaveMessage(result.status === "local" ? "Fertigstatus lokal gespeichert" : "Fertigstatus gespeichert");
        } catch (error) {
            setSaveError(error.response?.data?.message || error.message || "Fertigstatus konnte nicht gespeichert werden.");
        } finally {
            savePending.current = false;
            setSavingLayout(false);
        }
    };

    const replaceActiveSheet = nextSheet => setNestingResult(current => current?.map((sheet, index) =>
        index === activeSheetIndex && sheet === activeSheet ? nextSheet : sheet
    ));

    const merge = resolved && validateStripMerge(activeSheet, multiSelection, activeSettingsForSheet);
    const mergeSelection = () => {
        if (!merge?.ok || savePending.current) return;
        replaceActiveSheet(merge.sheet);
        clearSelection();
    };

    const splitSelectedStrip = () => {
        if (!canSplitSelectedStrip || savePending.current) return;
        const split = splitPoolStripIntoIndividualParts(activeSheet, activePoolStrip.id, activeSettingsForSheet);
        if (split === activeSheet) {
            setPlacementMessage("Der Strip konnte nicht aufgelöst werden. Prüfe Bauteilmaße und Zuordnungen.");
            return;
        }

        const index = activeSheet.emptyStrips.indexOf(activePoolStrip);
        replaceActiveSheet(split);
        selectStrip(split.emptyStrips[index], true);
    };

    const removeStrip = stripToRemove => {
        if (loadingGeneratedData || savePending.current || !activeSheet) return;
        const strip = activeSheet.strips.find(candidate => samePlacement(candidate.id, stripToRemove.id));
        const containsStrip = board => board.strips.some(candidate => samePlacement(candidate.id, stripToRemove.id));
        const sourceBoard = activeSheet.nestingPlates.find(board => samePlacement(board.id, stripToRemove.sheet) && containsStrip(board))
            ?? activeSheet.nestingPlates.find(containsStrip);
        if (!strip || !sourceBoard) return;

        const activeSettings = activeSettingsForSheet;
        const pooledStrip = {
            ...strip,
            layoutType: strip.layoutType ?? strip.type,
            cutOrientation: strip.cutOrientation ?? strip.type ?? "vertical",
            rotation: strip.rotation ?? 0
        };
        const emptyStrips = [...(activeSheet.emptyStrips ?? []), pooledStrip];
        const remaining = activeSheet.strips.filter(candidate => !samePlacement(candidate.id, strip.id));
        let next;
        try {
            if (!rebuildOnRemove) {
                const rebuilt = rebuildStripsAtSavedPositions(
                    [sourceBoard], saveStripPositions([sourceBoard], strip.id), activeSettings
                );
                const rebuiltById = new Map(rebuilt.strips.map(candidate => [String(candidate.id), candidate]));
                const board = {
                    ...rebuilt.nestingPlates[0],
                    strips: sourceBoard.strips.map(candidate => rebuiltById.get(String(candidate.id))).filter(Boolean)
                };
                next = {
                    ...activeSheet, emptyStrips,
                    strips: remaining.map(candidate => rebuiltById.get(String(candidate.id)) ?? candidate),
                    nestingPlates: activeSheet.nestingPlates.map(plate => plate === sourceBoard ? board : plate)
                };
            } else if (activeSettings.nestingMode === "2d" && ![...emptyStrips, ...remaining].some(candidate => candidate.mergedStrip)) {
                const sourceParts = new Map((activeSheet.plates ?? []).map(part => [part.id, part]));
                const partGap = Math.max(0, Number(activeSettings.gap) || 0);
                const preparedParts = remaining.flatMap(candidate => candidate.plates.map(placedPart => {
                    const part = sourceParts.get(placedPart.id) ?? placedPart;
                    const originalWidth = Number(part.originalWidth ?? part.width) || 0;
                    const originalHeight = Number(part.originalHeight ?? part.height) || 0;
                    return { ...part, originalWidth, originalHeight, width: originalWidth + partGap, height: originalHeight + partGap };
                }));
                const layout = nestWithRemainingPlates(sortPlates(preparedParts), activeSettings.defaultSheet, activeSettings);
                const rotation = activeSettings.allowRotation === true ? 0 : 90;
                const unplaced = (layout.remainingPlates ?? []).map(part => createIndividualPartPlacement(part, {
                    rotation,
                    width: rotation === 90 ? part.height : part.width,
                    height: rotation === 90 ? part.width : part.height,
                    cutOrientation: "vertical",
                    partGap,
                    cutGap: activeSettings.cutGap
                }));
                next = {
                    ...activeSheet,
                    strips: layout.strips,
                    nestingPlates: layout.nestingPlates.length ? layout.nestingPlates
                        : [createEmptyNestingPlate(activeSettings.defaultSheet, activeSettings, 0)],
                    emptyStrips: [...emptyStrips, ...unplaced]
                };
                [next] = setNestingStripsFinished([next], 0, remaining.filter(strip => strip.nestingFinished), true);
            } else {
                // Pack the existing placement objects again. The split parts keep their own IDs and geometry.
                const mixed = [...emptyStrips, ...remaining].some(candidate => candidate.mergedStrip || isIndividualPartIn1D(candidate, activeSettings));
                const candidates = remaining.map(candidate => ({
                    ...candidate,
                    layoutType: candidate.layoutType ?? candidate.type,
                    cutOrientation: candidate.cutOrientation ?? candidate.type
                }));
                const packed = nestStrips(candidates, activeSettings.defaultSheet, activeSettings, mixed ? activeSheet.nestingPlates : []);
                const nestingPlates = mixed ? packed : packed.filter(plate => plate.strips.length).map((plate, id) => ({
                    ...plate, id,
                    strips: plate.strips.map(candidate => ({ ...candidate, sheet: id })),
                    plates: (plate.plates ?? []).map(part => ({ ...part, sheet: id })),
                    freeSpaces: plate.freeSpaces.map(space => ({ ...space, sheet: id })),
                    cuts: (plate.cuts ?? []).map(cut => ({ ...cut, sheet: id }))
                }));
                const strips = nestingPlates.flatMap(plate => plate.strips);
                const placedIds = new Set(strips.map(candidate => candidate.id));
                next = {
                    ...activeSheet, strips,
                    nestingPlates: nestingPlates.length ? nestingPlates : [createEmptyNestingPlate(activeSettings.defaultSheet, activeSettings, 0)],
                    emptyStrips: [...emptyStrips, ...candidates.filter(candidate => !placedIds.has(candidate.id))]
                };
            }
        } catch (error) {
            setPlacementMessage(error.message || "Die Platzierungen konnten nicht wiederhergestellt werden.");
            return;
        }
        replaceActiveSheet(next);
        selectStrip(pooledStrip, true);
    };

    const updatePoolStripPlacement = (option, value) => {
        if (!activePoolStrip || loadingGeneratedData || savePending.current) return;
        if (option === "rotation" && !activeSettingsForSheet.allowRotation && (selectedIndividual || activePoolStrip.mergedStrip || value === 90)) return;

        const options = option === "rotation"
            ? { rotation: (value + basePartRotation) % 180 }
            : { cutOrientation: value };
        const configuredStrip = configureStripPlacement(activePoolStrip, options, activeSettingsForSheet);
        replaceActiveSheet({
            ...activeSheet,
            emptyStrips: activeSheet.emptyStrips.map(strip => strip === activePoolStrip ? configuredStrip : strip)
        });
        selectStrip(configuredStrip, true);
    };

    const placePoolStrip = (stripId, placement) => {
        if (!activeSheet || loadingGeneratedData || savePending.current) return false;
        const poolStrip = activeSheet.emptyStrips?.find(strip => samePlacement(strip.id, stripId));
        const existing = activeSheet.nestingPlates.find(plate => samePlacement(plate.id, placement.sheet));
        const activeSettings = activeSettingsForSheet;
        const target = existing ?? (placement.createNewPlate
            ? createEmptyNestingPlate(activeSettings.defaultSheet, activeSettings, placement.sheet) : null);
        const cutGap = Number(activeSettings.cutGap) || 0;
        const layout = poolStrip && getStripLayout(poolStrip, activeSettings);
        const { x, y } = placement;
        const freeSpace = layout && target && findFreeSpaceAt(target, layout, x, y, cutGap);
        if (!freeSpace) {
            setPlacementMessage(noPlacementSpace(poolStrip));
            return false;
        }

        // Old rest plates can still have free spaces with the ID from the original calculation.
        const spaces = target.freeSpaces.map(space => ({ ...space, sheet: target.id }));
        const board = {
            ...target,
            strips: [...(target.strips ?? [])],
            plates: [...(target.plates ?? [])],
            cuts: getPlateSeparationCuts(activeSheet, target),
            freeSpaces: spaces
        };
        const placed = { ...poolStrip, placedWidth: layout.placedWidth, placedHeight: layout.placedHeight };
        placeStripOnNestingPlate(placed, { x, y, space: spaces[target.freeSpaces.indexOf(freeSpace)], cutGap }, [board], spaces, activeSettings);

        replaceActiveSheet({
            ...activeSheet,
            strips: [...activeSheet.strips, placed],
            emptyStrips: activeSheet.emptyStrips.filter(strip => strip !== poolStrip),
            nestingPlates: existing ? activeSheet.nestingPlates.map(plate => plate === existing ? board : plate)
                : [...activeSheet.nestingPlates, board]
        });
        selectStrip(null);
        return true;
    };

    const placeOnNewPlate = () => {
        if (!activePoolStrip) return;
        const sheet = Math.max(-1, ...activeSheet.nestingPlates.map(plate => plate.id)) + 1;
        placePoolStrip(activePoolStrip.id, { sheet, x: 0, y: 0, createNewPlate: true });
    };

    const canSaveLayout = !loadingGeneratedData && (praxis ? Boolean(dirty && savedSettings) : Boolean(nestingResult));
    const restoreLayout = action => {
        clearSelection();
        editor[action]();
    };
    useEditorCommands({
        scopeRef: editorRef,
        page: true,
        save: canSaveLayout ? saveNestingLayout : undefined,
        isSaving: savingLayout,
        undo: () => restoreLayout("undo"),
        redo: () => restoreLayout("redo"),
        canUndo: !savingLayout && editor.canUndo,
        canRedo: !savingLayout && editor.canRedo
    });

    const showActions = !compactActions || actionsOpen;
    const saveButton = <button
        type="button"
        title="Strg+S"
        disabled={!canSaveLayout || savingLayout}
        className={`flex items-center rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 whitespace-nowrap text-gray-400 transition hover:bg-gray-700 hover:text-white disabled:opacity-40 ${tablet ? "min-h-11 shrink-0" : ""}`}
        onClick={saveNestingLayout}
    >
        {savingLayout ? "Speichert …" : "Speichern"}
    </button>;
    const controls = <div data-tour="project-nesting-actions" className={tablet
        ? "flex min-w-0 items-center gap-1.5"
        : praxis
        ? "flex shrink-0 flex-wrap items-center gap-2 border-b border-gray-700 p-2"
        : "absolute right-4 top-20 z-20 flex max-w-[calc(100%-2rem)] items-start gap-2 rounded-lg border border-gray-700 bg-gray-800/90 p-2 shadow-lg backdrop-blur xl:top-24"}>
        {compactActions && <button type="button" className="ui-button min-h-11 shrink-0 px-2 aria-expanded:border-blue-500"
            title="Nesting-Aktionen" aria-label="Nesting-Aktionen" aria-controls={actionsId} aria-expanded={showActions}
            onClick={() => setActionsOpen(open => !open)}><SidebarIcon name="wrench" /></button>}
        {tablet && saveButton}
        <div id={actionsId} className={showActions
            ? `flex items-center gap-1.5 ${tablet ? "min-w-0 overflow-x-auto [scrollbar-width:thin] [&>button]:min-h-11 [&>button]:shrink-0" : "flex-wrap"}`
            : "hidden"}>
        {tablet && activeSheet && <button type="button" className="ui-button"
            disabled={loadingGeneratedData || savingLayout} onClick={() => recalculate()}>Material neu berechnen</button>}
        {(tablet || praxis) && <button type="button" className="ui-button ui-button--primary"
            disabled={loadingGeneratedData || savingLayout} onClick={() => recalculate({ all: true })}>
            {tablet && activeSheet ? "Alles neu berechnen" : "Nesting berechnen"}
        </button>}

        <button
            type="button"
            role="switch"
            aria-checked={rebuildOnRemove}
            title={rebuildOnRemove ? "Rebuild beim Entfernen aktiv" : "Rebuild beim Entfernen aus"}
            onClick={() => setRebuildOnRemove((enabled) => !enabled)}
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 whitespace-nowrap transition ${rebuildOnRemove ? "border-blue-500 bg-blue-600 text-white" : "border-gray-700 bg-gray-900 text-gray-400 hover:bg-gray-700 hover:text-white"}`}
        >
            <span>Rebuild</span>
        </button>

        <button
            onClick={() => setShowSettings(true)}
            className="
                flex
                items-center
                xl:gap-3 gap-2
                rounded-lg
                border
                border-gray-700
                bg-gray-900
                xl:px-4 px-2
                py-2
                whitespace-nowrap
                text-gray-400
                transition-all
                duration-200
                hover:bg-gray-700
                hover:text-white
            "
        >
            Einstellungen
        </button>

        {!tablet && saveButton}
        {!tablet && <span role="status" className="text-xs text-gray-400">{dirty ? "Ungespeicherte Änderungen" : saveMessage}</span>}

        {!tablet && <button
            className="
                flex
                items-center
                xl:gap-3 gap-2
                rounded-lg
                border
                border-gray-700
                bg-gray-900
                xl:px-4 px-2
                py-2
                whitespace-nowrap
                text-gray-400
                transition-all
                duration-200
                hover:bg-gray-700
                hover:text-white
            "
            onPointerDown={startRecalculatePress}
            onPointerUp={finishRecalculatePress}
            onPointerCancel={finishRecalculatePress}
            onPointerLeave={finishRecalculatePress}
            onClick={handleRecalculateClick}
            disabled={loadingGeneratedData || savingLayout || (!activeSheet && praxis)}
            onContextMenu={(event) => event.preventDefault()}
            title={praxis ? "Aktuelles Material neu berechnen" : "Klick: aktuelles Material neu berechnen. Gedrückt halten: alle Materialien neu berechnen."}
        >
            <span className="xl:font-medium">
                {praxis ? "Material neu berechnen" : "Neu berechnen"}
            </span>
        </button>}
        </div>
    </div>;

    const sheets = nestingResult?.length > 0 && <div role="group" aria-label="Hauptplatten" data-tour="project-nesting-sheets"
        className={tablet
            ? "editor-floating-list left-2 max-w-36"
            : "absolute z-20 inset-x-2 top-2 flex items-center gap-2 rounded-xl border border-gray-700 bg-gray-800/95 p-2 shadow-xl backdrop-blur xl:inset-x-4 xl:top-4 xl:gap-3 xl:p-3"}>
        <span className={`whitespace-nowrap text-xs text-gray-400 ${tablet ? "" : "xl:text-sm"}`}>Hauptplatten</span>
        <div className={tablet ? "grid min-w-0 gap-1" : "flex min-w-0 gap-2 overflow-x-auto"}>
            {nestingResult.map((sheetPlate, index) => {
                const active = index === activeSheetIndex;
                return <button key={index} type="button" aria-pressed={active} disabled={savingLayout}
                    onClick={() => {
                        setActiveSheetIndex(index);
                        setCutPlanBoardId(null);
                        clearSelection();
                    }}
                    className={`flex items-center whitespace-nowrap rounded-lg border px-2 text-xs ${tablet
                        ? "min-w-0 gap-1.5 py-1.5"
                        : "shrink-0 gap-2 py-2 xl:gap-3 xl:px-4"} ${active
                        ? "border-blue-500 bg-blue-600 text-white" : "border-gray-700 bg-gray-900 text-gray-400 hover:bg-gray-700 hover:text-white"}`}>
                    <span className="opacity-70">#{index + 1}</span>
                    <span className={tablet ? "truncate font-medium" : "text-sm font-medium"} title={sheetPlate.storageMaterialFallback
                        ? `${sheetPlate.MID}: Standard-Plattenmaße` : sheetPlate.MID}>
                        {sheetPlate.MID}{sheetPlate.storageMaterialFallback ? "*" : ""}
                    </span>
                    <span className="opacity-70">{sheetPlate.T} mm</span>
                </button>;
            })}
        </div>
    </div>;

    const productionActions = <>
        {activeEticketData && <button type="button" onClick={() => setShowEticket(true)} disabled={savingLayout}
            className="w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50">
            Etikett drucken
        </button>}
        {selectedStrips.length > 0 && <button type="button" className="ui-button w-full" onClick={toggleFinished}
            disabled={savingLayout || loadingGeneratedData || Boolean(finishBlocked) || !savedDocument}>
            {selectedStrips.length === 1 ? "Strip" : "Ausgewählte Strips"} als {finishing ? "fertig" : "offen"} markieren
        </button>}
        {finishBlocked && <p className="text-xs text-amber-300">{finishBlocked}</p>}
    </>;

    return (
    <section ref={editorRef} {...editor.captureProps} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {header && <div className="z-20 border-b border-gray-700 bg-gray-900">{header}</div>}
        {nestingStale && <p role="status" className="bg-amber-950 px-4 py-2 text-sm text-amber-200">
            Die Teileliste wurde geändert. Prüfe das vorhandene Nesting oder berechne es erneut.
        </p>}
        {unplaced > 0 && <p role="status" className="bg-amber-950 px-4 py-2 text-sm text-amber-200">
            {unplaced} {unplaced === 1 ? "Bauteil ist" : "Bauteile sind"} auf keiner Platte platziert.
        </p>}
        {saveError && <p role="alert" className="bg-red-950 px-4 py-2 text-sm text-red-200">{saveError}</p>}
        {praxis && catalogError && <p role="status" className="px-4 py-2 text-sm text-amber-300">Materialkatalog derzeit nicht verfügbar.</p>}
        {settingsAwaitCalculation && <p role="status" className="px-3 py-1 text-sm text-gray-300">
            Die gewählten Einstellungen wirken bei der nächsten Berechnung.
        </p>}
        {praxis && !tablet && controls}
        {(praxis || tablet) && !nestingResult?.length && !loadingGeneratedData && <p className="px-3 py-1 text-sm text-gray-300">
            Es ist noch kein Nesting gespeichert.
        </p>}
        <TabletPanelButtons panels={tabletPanels} items={[["left", "Schnittplan"], ["bottom", "Legende"],
            ["right", resolved ? `Auswahl (${selectedRows.length})` : "Auswahl"]]}>
            {controls}
        </TabletPanelButtons>
        {tablet && (placementMessage || dirty || saveMessage) && <p role="status" className={`px-3 py-1 text-xs ${placementMessage ? "text-amber-300" : "text-gray-400"}`}>
            {placementMessage || (dirty ? "Ungespeicherte Änderungen" : saveMessage)}
        </p>}
            <div className={`relative min-h-0 flex-1 overflow-hidden ${tablet ? "flex flex-col" : ""}`}>
                {!tablet && sheets}
                <div data-tablet-layout={tablet || undefined} data-nesting-density={panelDensity}
                    className={tablet ? "tablet-editor-stage relative min-h-0 flex-1" : "contents"}>
                {tablet && tabletPanels.active !== "left" && sheets}
                <TabletEditorPanel panels={tabletPanels} name="left">
                {activeSheet && ( <div className={tablet ? "p-2" : `absolute left-2 z-20 xl:left-4 ${ACTIVE_SHEET_PANEL_TOP}`}>
                    <div className="nesting-panel-content bg-gray-800/90 backdrop-blur border border-gray-700 rounded-lg xl:px-4 px-2 py-3 shadow-lg">
                        <div className="text-xs text-gray-400 mb-1"> Aktive Hauptplatte </div>
                        <div className="font-semibold text-white xl:text-md text-sm"> Platte #{activeSheetIndex + 1} </div>
                        <div className="xl:text-sm text-xs text-gray-400 mt-1">{activeSheet.MID}</div>
                        {activeMaterialEdgeRequirements.byEdgeMaterial.length > 0 && (
                            <div className="mt-1 text-xs text-gray-500">
                                {activeMaterialEdgeRequirements.byEdgeMaterial.map((requirement) => (
                                    <span className="mr-3 whitespace-nowrap" key={requirement.materialNumber}>
                                        {requirement.materialNumber}: {edgeLengthFormatter.format(requirement.meters)} m
                                    </span>
                                ))}
                            </div>
                        )}
                        <div className="flex gap-4 mt-2 text-xs text-gray-500"> <span>
                                {activeSheet.nestingPlates?.length ?? 0} {""}Nesting-Platten </span>
                            <span> {activeSheet.strips?.length ?? 0} {hasMixedPlacements ? "Strips / Einzelbauteile" : isDirect2DNesting ? "Bauteile" : "Strips"} </span>
                            <span> {activeSheet.emptyStrips?.length ?? 0} im Pool </span>
                        </div>
                        <CutPlanPanel
                            key={activeSheetIndex}
                            sheet={activeSheet}
                            activeStripId={activeStrip?.id}
                            onSelectStrip={selectStripById}
                            boardId={cutPlanBoard?.id}
                            onSelectBoard={boardId => {
                                if (samePlacement(boardId, cutPlanBoard?.id)) return;
                                setCutPlanBoardId(boardId);
                                clearSelection();
                            }}
                        />
                    </div>
                </div> )}
                </TabletEditorPanel>

                <TabletEditorPanel panels={tabletPanels} name="right">
                {resolved && <div data-tour="project-nesting-selection" className={tablet ? "p-2" : "absolute bottom-4 right-4 z-20 w-96 max-w-[calc(100%_-_2rem)]"}>
                    <div className="nesting-panel-content rounded-lg border border-gray-700 bg-gray-800/95 px-3 py-3 shadow-lg backdrop-blur">
                        <h2 className="text-sm font-semibold text-white">Aktive Auswahl ({resolved.groups.filter(group => group.whole).length} Strips / {selectedRows.length} Bauteile)</h2>
                        <p className="mt-1 text-xs text-gray-400" aria-live="polite">{finishedCount} von {selectedStrips.length} Strips fertig</p>
                        <div className="my-2 max-h-[min(32dvh,16rem)] space-y-2 overflow-y-auto overscroll-contain">
                            {resolved.groups.map(({ strip, parts, whole }) => (
                                <fieldset key={strip.id} className="rounded border border-gray-700 px-2 pb-1">
                                    <legend className="px-1 text-xs text-gray-300">Strip {strip.id} · <StripStatus strip={strip} /></legend>
                                    <label className="flex min-h-8 items-center gap-2 text-xs text-gray-200">
                                        <input type="checkbox" checked={whole} disabled={savingLayout} onChange={() => changeMultiSelection(strip, null)} />
                                        Ganzer Strip {strip.id}
                                    </label>
                                    {strip.plates.map(plate => {
                                        const selected = parts.some(part => samePlacement(part.id, plate.id));
                                        return <div key={plate.id} className="flex items-center justify-between gap-2 border-t border-gray-700 text-xs">
                                            <label className="flex min-h-9 flex-1 items-center gap-2 py-1 text-gray-100">
                                                <input type="checkbox" checked={selected} disabled={savingLayout} onChange={() => changeMultiSelection(strip, plate)} />
                                                <span>{partDescription(plate)}</span>
                                            </label>
                                            {selected && canPrintPart(plate)
                                                && <button type="button" className="ui-button shrink-0" disabled={savingLayout}
                                                    aria-label={`Etikett für ${partDescription(plate)} auswählen`}
                                                    aria-pressed={samePlacement(labelPartId, plate.id)} onClick={() => setLabelPartId(plate.id)}>
                                                    Etikett
                                                </button>}
                                        </div>;
                                    })}
                                </fieldset>
                            ))}
                        </div>
                        <div className="space-y-2">
                            {productionActions}
                            <button type="button" className="ui-button w-full" onClick={mergeSelection} disabled={!merge?.ok || savingLayout}>
                                Zu Strip zusammenfassen
                            </button>
                            {!merge?.ok && <p className="text-xs text-gray-300">{merge?.reason}</p>}
                            <button type="button" className="ui-button w-full" onClick={clearSelection}>Auswahl aufheben</button>
                        </div>
                    </div>
                </div>}
                {activeStrip && ( <div data-tour="project-nesting-selection" className={tablet ? "p-2" : "absolute bottom-4 right-4 z-20 max-w-sm"}>
                    <div className="nesting-panel-content bg-gray-800/90 backdrop-blur border border-gray-700 rounded-lg xl:px-4 px-2 py-3 shadow-lg">
                        <div className="text-gray-400 mb-1">
                            <span className="xl:text-sm text-xs">{selectedPartPlacement ? "Aktives Bauteil" : "Aktiver Strip"}</span>
                            {!selectedIndividual && <span className="ml-8 font-semibold text-white xl:text-l text-sm">{activeStrip.id}</span>}
                            {selectedIndividual && activePoolStrip && <span className="ml-2 text-xs">· Einzelbauteil im Strip-Pool</span>}
                            {!activePoolStrip && <span className="ml-2 text-xs"><StripStatus strip={activeStrip} /></span>}
                        </div>
                        <div className="font-semibold text-white xl:text-lg text-sm"> {activeStrip.placedWidth} x {activeStrip.placedHeight} </div>
                        <div className="max-h-[min(28dvh,14rem)] overflow-y-auto overscroll-contain">
                        {activeStrip.plates?.map(plate => (
                        <button type="button" onClick={() => selectPart({ strip: activeStrip, plate })} disabled={savingLayout}
                            aria-pressed={samePlacement(activePart?.id, plate.id)}
                            className={`flex w-full flex-wrap items-center justify-between gap-x-2 rounded border px-2 py-1 text-left text-sm ${samePlacement(activePart?.id, plate.id) ? "border-amber-300 bg-amber-400/10 text-amber-200" : "border-transparent text-gray-300 hover:border-gray-700 hover:text-gray-200"}`}
                            key={plate.id}>{partDescription(plate)}</button>
                        ))}
                        </div>
                        {!activePoolStrip && <div className="mt-3 space-y-2">{productionActions}</div>}
                        {!selectedPartPlacement && (
                            <div className="text-gray-400 xl:text-lm text-sm pt-1">{activeStrip.plates?.length ?? 0} Bauteile · Rest: {activeStrip.remainingHeight}</div>
                        )}
                        {activePoolStrip && (
                            <div className="mt-3 space-y-2 text-xs">
                                <div>
                                    <div className="mb-1 text-gray-400">Schnittlage auf der Nesting-Platte</div>
                                    <div className="flex gap-2">
                                        {["vertical", "horizontal"].map((orientation) => (
                                            <button
                                                key={orientation}
                                                type="button"
                                                aria-pressed={(activePoolStrip.cutOrientation ?? activePoolStrip.type) === orientation}
                                                onClick={() => updatePoolStripPlacement("cutOrientation", orientation)}
                                                disabled={savingLayout}
                                                className={`rounded border px-2 py-1 disabled:opacity-40 ${activePoolStrip.cutOrientation === orientation || (!activePoolStrip.cutOrientation && activePoolStrip.type === orientation) ? "border-blue-500 bg-blue-600 text-white" : "border-gray-700 bg-gray-900 text-gray-400 hover:text-white"}`}
                                            >
                                                {orientation === "vertical" ? "Vertikal" : "Horizontal"}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                                <div>
                                    <div className="mb-1 text-gray-400">{selectedPartPlacement ? "Bauteil-Drehung" : "Strip-Drehung"}</div>
                                    <div className="flex gap-2">
                                        {[0, 90].map((rotation) => (
                                            <button
                                                key={rotation}
                                                type="button"
                                                onClick={() => updatePoolStripPlacement("rotation", rotation)}
                                                aria-pressed={displayedRotation === rotation}
                                                disabled={savingLayout || (!activeSettingsForSheet.allowRotation && (selectedIndividual || activePoolStrip.mergedStrip || rotation === 90))}
                                                className={`rounded border px-2 py-1 disabled:cursor-not-allowed disabled:opacity-50 ${displayedRotation === rotation ? "border-blue-500 bg-blue-600 text-white" : "border-gray-700 bg-gray-900 text-gray-400 hover:text-white"}`}
                                            >
                                                {rotation}°
                                            </button>
                                        ))}
                                    </div>
                                </div>
                                {canSplitSelectedStrip && <button type="button" className="ui-button" onClick={splitSelectedStrip}>Strip auflösen</button>}
                                {(tablet || selectedIndividual) && <button type="button" className="ui-button" disabled={savingLayout}
                                    onClick={placeOnNewPlate}>Auf neue Platte legen</button>}
                            </div>
                        )}
                        {!tablet && placementMessage && <div role="status" className="mt-2 text-xs text-amber-300">{placementMessage}</div>}
                    </div>

                </div> )}
                {!activeStrip && !resolved && tablet && <p className="p-3 text-sm text-gray-400">Wähle ein Bauteil im Plan.</p>}
                </TabletEditorPanel>

                {!praxis && !tablet && controls}

                <TabletEditorPanel panels={tabletPanels} name="bottom">
                {( <div className={tablet ? "p-2" : `absolute right-4 z-20 ${praxis ? `${ACTIVE_SHEET_PANEL_TOP} hidden 2xl:block` : "top-38 xl:top-44"}`}>
                    <div className="nesting-panel-content bg-gray-800/90 backdrop-blur border border-gray-700 rounded-lg xl:px-4 px-2 xl:py-3 py-2 shadow-lg">
                        <div className="text-gray-400 mb-1"><span className="text-sm"> Legende: </span> </div>
                        
                        <div className={panelDensity ? "grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-x-3" : undefined}>
                        {content?.map(list => (
                            
                        <div className="flex gap-4 xl:mt-2 mt-1 xl:text-lm text-sm text-white" key={list.PID}> 
                            <div className="flex items-center gap-2">
                                <div
                                    className="w-4 h-4 rounded-sm"
                                    style={{ backgroundColor: list.color }}
                                />

                                <span>
                                    {list.Objektname}
                                </span>
                            </div>
                        </div>
                        ))}
                        </div>
                    </div>

                </div> )}
                </TabletEditorPanel>

                {showSettings && (

                    <NestingSettingsModal
                        settings={plannedSettings}
                        saveLabel={praxis ? "Übernehmen" : undefined}
                        activeSheet={activeSheetIndex}
                        rotationLocked={activeSheet?.storageMaterialHasGrain === true}
                        setSettings={setSettings}
                        onClose={() => setShowSettings(false)}
                    />

                )}

                <div data-tour="project-nesting-canvas" className="absolute inset-0">
                    <NestingScene
                        key={activeSheetIndex}
                        result={activeSheet}
                        setActiveStrip={selectStrip}
                        activeStrip={activeStrip}
                        activePartId={activePart?.id}
                        onSelectPart={selectPart}
                        selection={resolved}
                        onMultiSelect={changeMultiSelection}
                        onClearSelection={clearSelection}
                        settings={activeSettingsForSheet}
                        cncSettings={cncSettings}
                        tablet={tablet}
                        readOnly={loadingGeneratedData || savingLayout}
                        onRemoveStrip={removeStrip}
                        onPlaceStrip={placePoolStrip}
                        onInvalidPlacement={strip => setPlacementMessage(noPlacementSpace(strip))}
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

    </section>);
}
export default NestingView
