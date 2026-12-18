import { countUnplacedParts } from "@Engine/nesting/cutStatus.js";
import { isPartGroup } from "@Engine/shared/part-list.js";
import { isNestingStale } from "@Engine/nesting/partListFreshness.js";
import { visiblePartList } from "@Engine/shared/part-list.js";
import { awaitProjectSaves } from "../../../shared/cache/project-save-status.js";
import { useEditorCommands } from "../../../shared/workspace/editor-commands.js";
import { useEditorHistory, useUnsavedEditorWarning } from "../../../shared/workspace/editor-history.js";
import { useId, useMemo, useRef, useState } from 'react'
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
    canPlaceStrip,
    configureStripPlacement
} from '@Engine/nesting/placement/manualStripPlacement.js';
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
const ACTIVE_SHEET_PANEL_TOP = "top-20 xl:top-24";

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
        eticket: { ...normalizeEticketSettings(DEFAULT_ETICKET_SETTINGS), printerConfigured: false }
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
                setContent(visiblePartList(parts));
                setStorageMaterials(catalog.materials);
                setCatalogError(catalog.unavailable);

                if (file.data) {
                    const data = migrateNestingPartIdentities(file.data).map(sheet => {
                        const material = findStorageMaterial(sheet.MID, sheet.T, catalog.materials);
                        return {
                            ...sheet,
                            storageMaterialFound: Boolean(material),
                            storageMaterialFallback: !material,
                            storageMaterialName: material?.name ?? null,
                            storageMaterialHasGrain: material?.maser === true,
                            settings: {
                                ...defaultSettings,
                                ...sheet.settings,
                                allowRotation: material?.maser === true ? false : (sheet.settings?.allowRotation ?? defaultSettings.allowRotation)
                            }
                        };
                    });
                    acceptNesting(data, file.settings, file.stale);
                } else if (!praxis && parts && file.calculationSource !== CALCULATION_SOURCES.SERVER) {
                    const data = calculateNesting(parts, [defaultSettings], catalog.materials);
                    const queued = await source.saveNesting(data, { calculationSource: CALCULATION_SOURCES.CLIENT });
                    if (!active) return;
                    acceptNesting(queued?.data ?? data);
                    void queued?.syncPromise?.then(result => {
                        if (active && result?.calculationSource === CALCULATION_SOURCES.SERVER && Array.isArray(result.data)) {
                            editor.sync(current => current.nestingResult === (queued?.data ?? data)
                                ? resultsState(result.data) : current);
                            setSavedLayout(result.data);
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
        if ((praxis || tablet) && nestingResult?.length && !window.confirm(all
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
                settings: nextSettings, calculationSource: CALCULATION_SOURCES.CLIENT, calculated: true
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
            setActiveStrip(null);
            setActivePartSelection(null);
            setSavedLayout(next.nestingResult);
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
            const response = praxis && (!nestingResult || nestingResult === savedLayout)
                ? await source.saveSettings(settings)
                : await source.saveNesting(nestingResult, { settings });
            const result = await awaitProjectSaves([response]);
            setSavedLayout(nestingResult ?? null);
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
    const activeSheet = nestingResult?.[activeSheetIndex];
    const nestingStale = storedStale || isNestingStale(content, nestingResult);
    const unplaced = praxis ? countUnplacedParts(nestingResult) : 0;
    const activeMaterialEdgeRequirements = calculateEdgeRequirements(nestingResult, activeSheet?.MID, storageMaterials);
    const activeSettingsForSheet = (praxis && activeSheet?.settings) || settings[activeSheetIndex] || activeSheet?.settings || defaultSettings;
    const plannedSettings = settings[activeSheetIndex] ?? defaultSettings;
    const settingsAwaitCalculation = praxis && activeSheet && Object.keys(plannedSettings)
        .some(key => JSON.stringify(plannedSettings[key]) !== JSON.stringify(activeSheet.settings[key] ?? defaultSettings[key]));
    const isDirect2DNesting = activeSettingsForSheet.nestingMode === "2d";

    const [activeStrip, setActiveStrip] = useState(null);
    const [activePartSelection, setActivePartSelection] = useState(null);
    const [showEticket, setShowEticket] = useState(false);
    const [placementMessage, setPlacementMessage] = useState("");
    const activePoolStrip = activeSheet?.emptyStrips?.find(
        (strip) => strip.id === activeStrip?.id
    );
    const selectStrip = (strip) => {
        setActiveStrip(strip);
        if (isDirect2DNesting && strip?.plates?.length === 1) {
            setActivePartSelection({ strip, plate: strip.plates[0] });
        } else if (!strip?.plates?.some(plate => String(plate.id) === String(activePartSelection?.plate?.id))) {
            setActivePartSelection(null);
        }
        setPlacementMessage("");
    };
    const selectPart = ({ strip, plate }) => {
        if (!strip || !plate) return;
        setActiveStrip(strip);
        setActivePartSelection({ strip, plate });
        setPlacementMessage("");
    };
    const selectStripById = (stripId) => {
        const strip = [
            ...(activeSheet?.strips ?? []),
            ...(activeSheet?.emptyStrips ?? [])
        ].find(candidate => String(candidate.id) === String(stripId));
        if (strip) selectStrip(strip);
    };
    const activeEticketData = metadata && (!praxis || (!dirty && !nestingStale && !unplaced)) && activePartSelection?.plate?.original?.PID
        ? createNestingEticketData({
            ...metadata,
            praxisRevision: revision,
            title,
            plate: activePartSelection.plate,
            productionPath: isDirect2DNesting ? "2d" : "1d"
        })
        : null;

    const removeStrip = (stripToRemove) => {
        if (savePending.current) return;
        setPlacementMessage("");
        const pooledStrip = {
            ...stripToRemove,
            cutOrientation: stripToRemove.cutOrientation ?? stripToRemove.type ?? "vertical",
            rotation: stripToRemove.rotation ?? 0
        };
        const activeSettings = activeSettingsForSheet;
        setActiveStrip(pooledStrip);

        if (!rebuildOnRemove) {
            // Positionen sichern, Platte ohne den ausgesonderten Strip neu aufbauen
            // und alle übrigen Strips an ihren bisherigen Koordinaten einsetzen.
            setNestingResult((currentResult) =>
                currentResult?.map((sheet, index) => {
                    if (index !== activeSheetIndex) return sheet;

                    const removed = sheet.strips.find(
                        (candidate) => candidate.id === stripToRemove.id
                    );
                    if (!removed) return sheet;

                    const savedPositions = saveStripPositions(
                        sheet.nestingPlates,
                        removed.id
                    );
                    const rebuilt = rebuildStripsAtSavedPositions(
                        sheet.nestingPlates,
                        savedPositions,
                        activeSettings
                    );

                    return {
                        ...sheet,
                        strips: rebuilt.strips,
                        nestingPlates: rebuilt.nestingPlates,
                        emptyStrips: [...(sheet.emptyStrips ?? []), pooledStrip]
                    };
                })
            );
            return;
        }

        if (activeSettings.nestingMode === "2d") {
            // 2D packt die noch platzierten Teile ohne das entfernte Teil neu.
            setNestingResult((currentResult) =>
                currentResult?.map((sheet, index) => {
                    if (index !== activeSheetIndex) return sheet;

                    const removed = sheet.strips.find(
                        (candidate) => candidate.id === stripToRemove.id
                    );
                    if (!removed) return sheet;

                    const remainingPartIds = new Set(
                        sheet.strips
                            .filter((candidate) => candidate.id !== removed.id)
                            .flatMap((candidate) => (candidate.plates ?? []).map((part) => part.id))
                    );
                    const sourceParts = (sheet.strips ?? [])
                        .filter((candidate) => candidate.id !== removed.id)
                        .flatMap((candidate) => (candidate.plates ?? []).map((placedPart) => (
                            (sheet.plates ?? []).find((part) => part.id === placedPart.id) ?? placedPart
                        )))
                        .filter((part) => remainingPartIds.has(part.id));
                    const partGap = Math.max(0, Number(activeSettings.gap) || 0);
                    const preparedParts = sourceParts.map((part) => {
                        const originalWidth = Number(part.originalWidth ?? part.width) || 0;
                        const originalHeight = Number(part.originalHeight ?? part.height) || 0;

                        return {
                            ...part,
                            originalWidth,
                            originalHeight,
                            width: originalWidth + partGap,
                            height: originalHeight + partGap
                        };
                    });
                    const layout = nestWithRemainingPlates(
                        sortPlates(preparedParts),
                        activeSettings.defaultSheet,
                        activeSettings
                    );
                    const unplacedPool = (layout.remainingPlates ?? []).map((part) => {
                        const originalWidth = Number(part.originalWidth ?? part.width) || 0;
                        const originalHeight = Number(part.originalHeight ?? part.height) || 0;
                        const rotation = activeSettings.allowRotation === true ? 0 : 90;
                        const partWidth = rotation === 90 ? originalHeight : originalWidth;
                        const partHeight = rotation === 90 ? originalWidth : originalHeight;
                        const footprintWidth = partWidth + partGap;
                        const footprintHeight = partHeight + partGap;
                        const poolPart = {
                            ...part,
                            originalWidth,
                            originalHeight,
                            width: partWidth,
                            height: partHeight,
                            placedWidth: partWidth,
                            placedHeight: partHeight,
                            rotation,
                            nestingRotation: rotation,
                            nestingX: 0,
                            nestingY: 0,
                            nestingFootprintWidth: footprintWidth,
                            nestingFootprintHeight: footprintHeight
                        };

                        return {
                            id: part.id,
                            type: "vertical",
                            layoutType: "vertical",
                            packingMode: "2d",
                            individualPart: true,
                            partGap,
                            cutGap: activeSettings.cutGap,
                            cutOrientation: "vertical",
                            rotation: 0,
                            x: 0,
                            y: 0,
                            sheet: 0,
                            width: footprintWidth,
                            height: footprintHeight,
                            placedWidth: footprintWidth,
                            placedHeight: footprintHeight,
                            plates: [poolPart],
                            cuts: []
                        };
                    });
                    const nestingPlates = layout.nestingPlates.length > 0
                        ? layout.nestingPlates
                        : [createEmptyNestingPlate(activeSettings.defaultSheet, activeSettings, 0)];

                    return {
                        ...sheet,
                        strips: layout.strips,
                        nestingPlates,
                        emptyStrips: [...(sheet.emptyStrips ?? []), pooledStrip, ...unplacedPool]
                    };
                })
            );
            return;
        }

        // 1D legt nach dem Entfernen die übrigen Strips weiterhin neu.
        setNestingResult((currentResult) =>
            currentResult?.map((sheet, index) => {
                if (index !== activeSheetIndex) return sheet;

                const strip = sheet.strips.find(
                    (candidate) => candidate.id === stripToRemove.id
                );
                if (!strip) return sheet;

                const activeSettings = praxis ? (sheet.settings ?? defaultSettings) : (settings[index] ?? sheet.settings ?? defaultSettings);
                const remainingStrips = sheet.strips
                    .filter((candidate) => candidate.id !== stripToRemove.id)
                    .map((candidate) => ({
                        ...candidate,
                        layoutType: candidate.layoutType ?? candidate.type,
                        cutOrientation: candidate.cutOrientation ?? candidate.type
                    }));
                const nestingPlates = nestStrips(
                    remainingStrips,
                    activeSettings.defaultSheet,
                    activeSettings
                )
                    .filter((nestingPlate) => nestingPlate.strips.length > 0)
                    .map((nestingPlate, id) => ({
                        ...nestingPlate,
                        id,
                        strips: nestingPlate.strips.map((placedStrip) => ({
                            ...placedStrip,
                            sheet: id
                        })),
                        plates: (nestingPlate.plates ?? []).map((placedPlate) => ({
                            ...placedPlate,
                            sheet: id
                        })),
                        freeSpaces: nestingPlate.freeSpaces.map((space) => ({
                            ...space,
                            sheet: id
                        })),
                        cuts: (nestingPlate.cuts ?? []).map((cut) => ({
                            ...cut,
                            sheet: id
                        }))
                    }));
                const placedStripIds = new Set(
                    nestingPlates.flatMap((nestingPlate) =>
                        nestingPlate.strips.map((placedStrip) => placedStrip.id)
                    )
                );
                const unplacedStrips = remainingStrips.filter(
                    (candidate) => !placedStripIds.has(candidate.id)
                );

                const pooledStrip = {
                    ...strip,
                    layoutType: strip.layoutType ?? strip.type,
                    cutOrientation: strip.cutOrientation ?? strip.type ?? "vertical",
                    rotation: strip.rotation ?? 0
                };

                const nextNestingPlates = nestingPlates.length > 0
                    ? nestingPlates
                    : [createEmptyNestingPlate(activeSettings.defaultSheet, activeSettings, 0)];

                return {
                    ...sheet,
                    strips: nextNestingPlates.flatMap((nestingPlate) => nestingPlate.strips),
                    nestingPlates: nextNestingPlates,
                    emptyStrips: [...(sheet.emptyStrips ?? []), pooledStrip, ...unplacedStrips]
                };
            })
        );
    };

    const updatePoolStripPlacement = (option, value) => {
        // Rotation verändert die Geometrie; Schnittlage bleibt davon unabhängig.
        if (!activePoolStrip || savePending.current) return;

        const options = {
            cutOrientation: option === "cutOrientation"
                ? value
                : activePoolStrip.cutOrientation ?? activePoolStrip.type,
            rotation: option === "rotation" ? value : activePoolStrip.rotation ?? 0
        };
        const configuredStrip = configureStripPlacement(activePoolStrip, options, activeSettingsForSheet);

        setNestingResult((currentResult) =>
            currentResult?.map((sheet, index) => {
                if (index !== activeSheetIndex) return sheet;
                return {
                    ...sheet,
                    emptyStrips: (sheet.emptyStrips ?? []).map((strip) =>
                        strip.id === configuredStrip.id ? configuredStrip : strip
                    )
                };
            })
        );
        setPlacementMessage("");
        setActiveStrip(configuredStrip);
    };

    const placePoolStrip = (stripId, placement) => {
        if (savePending.current) return false;
        // Prüft den manuellen Drop und legt bei Bedarf die neue Platte dauerhaft an.
        const poolStrip = activeSheet?.emptyStrips?.find((strip) => strip.id === stripId);
        const existingTargetPlate = activeSheet?.nestingPlates?.find(
            (plate) => plate.id === placement.sheet
        );
        const activeSettings = activeSettingsForSheet;
        const targetPlate = existingTargetPlate ?? (
            placement.createNewPlate
                ? createEmptyNestingPlate(activeSettings.defaultSheet, activeSettings, placement.sheet)
                : null
        );
        const sourceNestingPlates = existingTargetPlate
            ? activeSheet.nestingPlates
            : targetPlate
                ? [...(activeSheet?.nestingPlates ?? []), targetPlate]
                : [];
        const targetSpace = targetPlate?.freeSpaces?.find(
            (space) => space.x === placement.x && space.y === placement.y
        );

        if (
            !poolStrip ||
            !targetPlate ||
            !targetSpace ||
            poolStrip.placedWidth > targetSpace.width ||
            poolStrip.placedHeight > targetSpace.height ||
            !canPlaceStrip(targetPlate, poolStrip, placement.x, placement.y, activeSettings.cutGap)
        ) {
            setPlacementMessage("Dort ist nicht genug freie Fläche für diesen Strip.");
            return false;
        }

        const placedStrip = {
            ...poolStrip,
            sheet: targetPlate.id,
            x: placement.x,
            y: placement.y
        };

        const nestingPlates = sourceNestingPlates.map((plate) => ({
            ...plate,
            strips: [...(plate.strips ?? [])],
            plates: [...(plate.plates ?? [])],
            cuts: [...(plate.cuts ?? [])],
            freeSpaces: [...(plate.freeSpaces ?? [])]
        }));
        const availableSpaces = nestingPlates.flatMap((plate) => plate.freeSpaces);
        const placeSpace = availableSpaces.find(
            (space) => space.sheet === targetPlate.id && space.x === placement.x && space.y === placement.y
        );

        placeStripOnNestingPlate(
            placedStrip,
            { x: placement.x, y: placement.y, space: placeSpace },
            nestingPlates,
            availableSpaces,
            activeSettings
        );

        for (const plate of nestingPlates) {
            plate.freeSpaces = availableSpaces.filter((space) => space.sheet === plate.id);
        }

        setNestingResult((currentResult) =>
            currentResult?.map((sheet, index) => {
                if (index !== activeSheetIndex) return sheet;

                return {
                    ...sheet,
                    strips: [...sheet.strips, placedStrip],
                    emptyStrips: (sheet.emptyStrips ?? []).filter((strip) => strip.id !== stripId),
                    nestingPlates
                };
            })
        );
        setPlacementMessage("");
        setActiveStrip(null);
        return true;
    };

    const placeOnNewPlate = () => {
        const sheet = Math.max(-1, ...activeSheet.nestingPlates.map(plate => plate.id)) + 1;
        placePoolStrip(activePoolStrip.id, { sheet, x: 0, y: 0, createNewPlate: true });
    };

    const canSaveLayout = !loadingGeneratedData && (praxis ? Boolean(dirty && savedSettings) : Boolean(nestingResult));
    const restoreLayout = action => {
        setActiveStrip(null);
        setActivePartSelection(null);
        setPlacementMessage("");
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
    const controls = <div data-tour="project-nesting-actions" className={tablet
        ? "flex min-w-0 items-center gap-1.5"
        : praxis
        ? "flex shrink-0 flex-wrap items-center gap-2 border-b border-gray-700 p-2"
        : "absolute right-4 top-20 z-20 flex max-w-[calc(100%-2rem)] items-start gap-2 rounded-lg border border-gray-700 bg-gray-800/90 p-2 shadow-lg backdrop-blur xl:top-24"}>
        {compactActions && <button type="button" className="ui-button min-h-11 shrink-0 px-2 aria-expanded:border-blue-500"
            title="Nesting-Aktionen" aria-label="Nesting-Aktionen" aria-controls={actionsId} aria-expanded={showActions}
            onClick={() => setActionsOpen(open => !open)}><SidebarIcon name="wrench" /></button>}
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

        <button
            type="button"
            title="Strg+S"
            disabled={!canSaveLayout || savingLayout}
            className="flex items-center rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 whitespace-nowrap text-gray-400 transition hover:bg-gray-700 hover:text-white disabled:opacity-40"
            onClick={saveNestingLayout}
        >
            {savingLayout ? "Speichert …" : "Speichern"}
        </button>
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
                        setActiveStrip(null);
                        setActivePartSelection(null);
                        setShowEticket(false);
                        setPlacementMessage("");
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
        <TabletPanelButtons panels={tabletPanels} items={[["left", "Schnittplan"], ["bottom", "Legende"], ["right", "Auswahl"]]}>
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
                            <span> {activeSheet.strips?.length ?? 0} {isDirect2DNesting ? "Bauteile" : "Strips"} </span>
                            <span> {activeSheet.emptyStrips?.length ?? 0} im Pool </span>
                        </div>
                        <CutPlanPanel
                            key={activeSheetIndex}
                            sheet={activeSheet}
                            activeStripId={activeStrip?.id}
                            onSelectStrip={selectStripById}
                        />
                    </div>
                </div> )}
                </TabletEditorPanel>

                <TabletEditorPanel panels={tabletPanels} name="right">
                {activeStrip && ( <div data-tour="project-nesting-selection" className={tablet ? "p-2" : "absolute bottom-4 right-4 z-20 max-w-sm"}>
                    <div className="nesting-panel-content bg-gray-800/90 backdrop-blur border border-gray-700 rounded-lg xl:px-4 px-2 py-3 shadow-lg">
                        <div className="text-gray-400 mb-1"><span className="xl:text-sm text-xs">{isDirect2DNesting ? "Aktives Bauteil" : "Aktiver Strip"}</span> <span className="ml-8 font-semibold text-white xl:text-l text-sm">{activeStrip.id}</span></div>
                        <div className="font-semibold text-white xl:text-lg text-sm"> {activeStrip.placedWidth} x {activeStrip.placedHeight} </div>
                        {activeStrip?.plates?.map(plate => (
                        <button type="button" onClick={() => selectPart({ strip: activeStrip, plate })} className={`block w-full rounded border px-2 py-1 text-left xl:text-lm text-sm ${String(activePartSelection?.plate?.id ?? "") === String(plate.id) ? "border-amber-300 bg-amber-400/10 text-amber-200" : "border-transparent text-gray-500 hover:border-gray-700 hover:text-gray-200"}`} key={plate.id}> {plate.originalWidth} × {plate.originalHeight} · PID {plate.original?.praxisPartNumber ?? plate.original?.PID ?? "–"} · {plate.original?.Objektname} </button>
                        ))}
                        {activeEticketData && (
                            <button type="button" onClick={() => setShowEticket(true)} className="mt-3 w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow hover:bg-blue-500">
                                Eticket drucken
                            </button>
                        )}
                        {!activeEticketData && !isDirect2DNesting && <p className="mt-3 text-[11px] leading-relaxed text-gray-500">Für den Etikettendruck zuerst ein Einzelbauteil im Strip oder im Schnittplan auswählen.</p>}
                        {!isDirect2DNesting && (
                            <div className="text-gray-500 xl:text-lm text-sm pt-1"> Rest: {activeStrip.remainingHeight} </div>
                        )}
                        {activePoolStrip && (
                            <div className="mt-3 space-y-2 text-xs">
                                <div>
                                    <div className="mb-1 text-gray-400">Schnittlage auf der Nesting-Platte</div>
                                    <div className="flex gap-2">
                                        {["vertical", "horizontal"].map((orientation) => (
                                            <button
                                                key={orientation}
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
                                    <div className="mb-1 text-gray-400">{isDirect2DNesting ? "Bauteil-Drehung" : "Strip-Drehung"}</div>
                                    <div className="flex gap-2">
                                        {[0, 90].map((rotation) => (
                                            <button
                                                key={rotation}
                                                onClick={() => updatePoolStripPlacement("rotation", rotation)}
                                                disabled={savingLayout || (rotation === 90 && !activeSettingsForSheet.allowRotation)}
                                                className={`rounded border px-2 py-1 ${Number(activePoolStrip.rotation ?? 0) === rotation ? "border-blue-500 bg-blue-600 text-white" : "border-gray-700 bg-gray-900 text-gray-400 hover:text-white"} ${rotation === 90 && !activeSettingsForSheet.allowRotation ? "cursor-not-allowed opacity-40" : ""}`}
                                            >
                                                {rotation}°
                                            </button>
                                        ))}
                                    </div>
                                </div>
                                {tablet && <button type="button" className="ui-button" disabled={savingLayout}
                                    onClick={placeOnNewPlate}>Auf neue Platte legen</button>}
                                {!tablet && placementMessage && <div className="text-amber-300">{placementMessage}</div>}
                            </div>
                        )}
                    </div>

                </div> )}
                {!activeStrip && tablet && <p className="p-3 text-sm text-gray-400">Wähle ein Bauteil im Plan.</p>}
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
                        onSelectPart={selectPart}
                        settings={activeSettingsForSheet}
                        cncSettings={cncSettings}
                        tablet={tablet}
                        readOnly={savingLayout}
                        onRemoveStrip={removeStrip}
                        onPlaceStrip={placePoolStrip}
                        onInvalidPlacement={() => setPlacementMessage("Dort ist nicht genug freie Fläche für diesen Strip.")}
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
