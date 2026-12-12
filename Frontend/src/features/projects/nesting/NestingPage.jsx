import { isNestingStale } from "@Engine/nesting/partListFreshness.js";
import { visiblePartList } from "@Engine/shared/part-list.js";
import { awaitProjectSaves } from "../../../shared/cache/project-save-status.js";
import { useEditorCommands } from "../../../shared/workspace/editor-commands.js";
import { useEditorHistory, useUnsavedEditorWarning } from "../../../shared/workspace/editor-history.js";
import { useMemo, useRef, useState } from 'react'
import SideBar from '../../../shared/components/sideBar.jsx';
import axios from 'axios';
import { useParams } from 'react-router';
import { useEffect } from "react";
import ProjectBar from '../../../shared/components/projectBar.jsx';
import MobileWorkspaceGuard from '../../../shared/components/MobileWorkspaceGuard.jsx';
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
import {getProjectFile, uploadProjectFile} from "../../../shared/cache/project-cache.js";
import { getGlobalFile } from "../../../shared/cache/global-cache.js";
import {downloadFile, uploadJSONFile} from "../../../shared/api/file-api.js";
import { calculateEdgeRequirements } from "@Engine/nesting/edge-requirements.js";
import { CALCULATION_SOURCES } from "@Engine/contracts/project/calculation-source.js";
import {
    filterPartListByMaterial,
    replaceNestingMaterial
} from "./recalculateMaterial.js";
import { getProjectRecord } from "../../../shared/projects/project-records.js";
import CutPlanPanel from "./CutPlanPanel.jsx";
import EticketPrintDialog from "./EticketPrintDialog.jsx";
import { createNestingEticketData } from "./eticketData.js";
import { DEFAULT_ETICKET_SETTINGS, normalizeEticketSettings } from "@Engine/eticket/index.js";
import { migrateNestingPartIdentities } from "@Engine/nesting/partIdentity.js";

const RECALCULATE_LONG_PRESS_MS = 650;

const edgeLengthFormatter = new Intl.NumberFormat("de-DE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
});

function NestingView() {
    const { projectId } = useParams();
    return <NestingEditor key={projectId} projectId={projectId} />;
}

function NestingEditor({ projectId }) {

    const [customer, setCustomer] = useState(null);
    const [project, setProject] = useState(null);
    const [cncSettings, setCncSettings] = useState(() => ({
        eticket: { ...normalizeEticketSettings(DEFAULT_ETICKET_SETTINGS), printerConfigured: false }
    }));

    const [content, setContent] = useState(null);
    const [storageMaterials, setStorageMaterials] = useState([]);

    const editor = useEditorHistory({ nestingResult: undefined, settings: [defaultSettings] });
    const { nestingResult, settings } = editor.history.present;
    const setNestingResult = update => editor.commit(current => {
        const next = typeof update === "function" ? update(current.nestingResult) : update;
        return next === current.nestingResult ? current : { ...current, nestingResult: next };
    });
    const setSettings = update => editor.sync(current => ({
        ...current,
        settings: typeof update === "function" ? update(current.settings) : update
    }));
    const editorRef = useRef(null);
    const savePending = useRef(false);
    const [savingLayout, setSavingLayout] = useState(false);
    const [savedLayout, setSavedLayout] = useState(null);
    const [saveMessage, setSaveMessage] = useState("");
    const dirty = Boolean(nestingResult && savedLayout !== nestingResult && (editor.canUndo || editor.canRedo));
    useUnsavedEditorWarning(dirty);

    const [loadingGeneratedData, setLoadingGeneratedData] = useState(false);
    const [loadingListData, setLoadingListData] = useState(false);

    const [showSettings, setShowSettings] = useState(false);
    const [rebuildOnRemove, setRebuildOnRemove] = useState(true);
    const recalculatePressTimerRef = useRef(null);
    const longRecalculationTriggeredRef = useRef(false);

    async function loadStorageMaterials() {
        try {
            const response = await axios.get("/api/materials/get");
            const materials = Array.isArray(response.data?.materials)
                ? response.data.materials
                : [];
            setStorageMaterials(materials);
            return materials;
        } catch (error) {
            console.error("Storage-Materialien konnten nicht geladen werden", error);
            setStorageMaterials([]);
            return [];
        }
    }

    const loadListData = async () => {

            setLoadingListData(true);

            try {

                const data =
                    await getProjectFile({

                        projectId,

                        file: "list.json",

                        loadFromServer: {download: downloadFile, path:`/api/projects/generated/${projectId}/list`}

                    });


                // Datei existiert bereits
                if (data) {
                    return data;
                }

                //datei existiert nicht -> neu erstellen und hochladen
                console.warn("Keine datei vorhanden!");

            } catch (error) {

                console.error(
                    "Generated data konnte nicht geladen werden",
                    error
                );

            } finally {

                setLoadingListData(false);

            }

        };

    async function createdata(userSettings, materialCatalog) {
        if (!projectId) {
            return;
        }

        const processedData = await loadListData();

        if (!processedData) return;
        setContent(visiblePartList(processedData));

        // 3. Wieder mit der lokalen Variable weiterarbeiten
        const materials = Array.isArray(materialCatalog)
            ? materialCatalog
            : await loadStorageMaterials();
        const nestingData = calculateNesting(processedData, userSettings, materials);
        nestingData.forEach((plate, index) => {
            setSettings(prev => {
                const newSettings = [...prev];

                newSettings[index] = {
                    ...newSettings[index],
                    ...plate.settings
                };
                return newSettings;
            });
        });
        
        editor.sync(current => ({ ...current, nestingResult: nestingData }));


        return nestingData;
    }

    async function UploadData(materialCatalog) {
        // Datei existiert nicht
                const generatedData = await createdata(settings, materialCatalog);
                
                editor.sync(current => ({ ...current, nestingResult: generatedData }));

                if (!generatedData) return;

                const response = await uploadProjectFile({
                
                    projectId,
        
                    file: "nesting.json",
        
                    data: generatedData,
                    calculationSource: CALCULATION_SOURCES.CLIENT,
                    uploadFunction: {upload: uploadJSONFile, path:`/api/projects/generated/${projectId}/nesting`}
                });

                const authoritativeData = response?.data ?? generatedData;
                editor.reset({ nestingResult: authoritativeData, settings: authoritativeData.map(sheet => ({ ...defaultSettings, ...sheet.settings })) });
                setSavedLayout(authoritativeData);
                void response?.syncPromise?.then((syncResponse) => {
                    if (syncResponse?.calculationSource === CALCULATION_SOURCES.SERVER && Array.isArray(syncResponse.data)) {
                        editor.sync(current => current.nestingResult === authoritativeData ? { ...current, nestingResult: syncResponse.data } : current);
                        setSavedLayout(syncResponse.data);
                    }
                });
                return authoritativeData;

            }

    async function recalculateActiveMaterial() {
        if (!projectId || !activeSheet || !Array.isArray(nestingResult) || savePending.current) return;
        savePending.current = true;
        setSavingLayout(true);
        setSaveMessage("");
        try {
            const processedData = await loadListData();
            if (!processedData) return;
            setContent(visiblePartList(processedData));

            const materialContent = filterPartListByMaterial(processedData, activeSheet);
            if (materialContent.length === 0) return;

            const materials = storageMaterials.length > 0
                ? storageMaterials
                : await loadStorageMaterials();
            const [recalculatedSheet] = calculateNesting(
                materialContent,
                [activeSettingsForSheet],
                materials
            );
            if (!recalculatedSheet) return;

            const generatedData = replaceNestingMaterial(
                nestingResult,
                activeSheetIndex,
                recalculatedSheet
            );

            editor.commit(current => {
                const nextSettings = [...current.settings];
                nextSettings[activeSheetIndex] = { ...nextSettings[activeSheetIndex], ...recalculatedSheet.settings };
                return { nestingResult: generatedData, settings: nextSettings };
            });

            const response = await uploadProjectFile({
                projectId,
                file: "nesting.json",
                data: generatedData,
                calculationSource: CALCULATION_SOURCES.CLIENT,
                uploadFunction: {
                    upload: uploadJSONFile,
                    path: `/api/projects/generated/${projectId}/nesting`
                }
            });

            const syncResult = response?.syncPromise ? await response.syncPromise : response;
            await awaitProjectSaves([syncResult]);
            const authoritativeData = syncResult?.data ?? response?.data ?? generatedData;
            editor.sync(current => current.nestingResult === generatedData ? { ...current, nestingResult: authoritativeData } : current);
            setSavedLayout(authoritativeData);
            setSaveMessage(syncResult?.status === "pending" || syncResult?.status === "local" ? "Lokal gespeichert" : "Gespeichert");
            return authoritativeData;
        } catch (error) {
            console.error("Nesting-Berechnung konnte nicht gespeichert werden", error);
            setSaveMessage("Speichern fehlgeschlagen");
        } finally {
            savePending.current = false;
            setSavingLayout(false);
        }
    }

    const startRecalculatePress = (event) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;

        clearTimeout(recalculatePressTimerRef.current);
        longRecalculationTriggeredRef.current = false;
        recalculatePressTimerRef.current = setTimeout(() => {
            longRecalculationTriggeredRef.current = true;
            void UploadData();
        }, RECALCULATE_LONG_PRESS_MS);
    };

    const finishRecalculatePress = () => {
        clearTimeout(recalculatePressTimerRef.current);
        recalculatePressTimerRef.current = null;
    };

    const handleRecalculateClick = () => {
        if (longRecalculationTriggeredRef.current) {
            longRecalculationTriggeredRef.current = false;
            return;
        }

        void recalculateActiveMaterial();
    };

    useEffect(() => () => {
        clearTimeout(recalculatePressTimerRef.current);
    }, []);

    async function saveNestingLayout() {
        if (!canSaveLayout || savePending.current) return;
        savePending.current = true;
        setSavingLayout(true);
        setSaveMessage("");
        try {
            const result = await awaitProjectSaves([uploadProjectFile({
                projectId,
                file: "nesting.json",
                data: nestingResult,
                uploadFunction: {
                    upload: uploadJSONFile,
                    path: `/api/projects/generated/${projectId}/nesting`
                }
            })]);
            setSavedLayout(nestingResult);
            setSaveMessage(result.status === "local" ? "Lokal gespeichert" : "Gespeichert");
        } catch (error) {
            console.error("Nesting-Layout konnte nicht gespeichert werden", error);
            setSaveMessage("Speichern fehlgeschlagen");
        } finally {
            savePending.current = false;
            setSavingLayout(false);
        }
    }

    //fetch project and customer data
    useEffect(() => {
        const fetchProject = async () => {
            const project = await getProjectRecord(projectId);
            setProject(project);
            if (project.customer) {
                setCustomer(project.customer);
            } else if (project.customerId) {
                const customerdata = await axios.get(`/api/customers/get/${project.customerId}`);
                setCustomer(customerdata.data.customer);
            } else {
                setCustomer(null);
            }

        };

        fetchProject();
    }, [projectId]);

    useEffect(() => {
        if (!projectId) return;
        Promise.allSettled([
            getGlobalFile({
                file: "settings-cnc.json",
                loadFromServer: { download: downloadFile, path: "/api/settings/cnc" }
            }),
            axios.get("/api/etickets/settings")
        ]).then(([cncResult, eticketResult]) => {
            const data = cncResult.status === "fulfilled" ? cncResult.value : null;
            const publicEticket = eticketResult.status === "fulfilled" ? eticketResult.value.data : null;
            const source = publicEticket ?? data?.eticket ?? DEFAULT_ETICKET_SETTINGS;
            setCncSettings({
                ...(data ?? {}),
                eticket: {
                    ...normalizeEticketSettings(source),
                    printerConfigured: publicEticket?.printerConfigured ?? Boolean(data?.eticket?.printer?.host)
                }
            });
        });
    }, [projectId]);

    //fetch nesting json file
    useEffect(() => {

        if (!projectId) {
            return;
        }

        const loadGeneratedData = async () => {

            setLoadingGeneratedData(true);

            try {

                const [materials, { data, calculationSource }] = await Promise.all([
                    loadStorageMaterials(),
                    getProjectFile({
                        projectId,
                        file: "nesting.json",
                        includeCalculationSource: true,
                        loadFromServer: {download: downloadFile, path:`/api/projects/generated/${projectId}/nesting`}
                    })
                ]);


                // Datei existiert bereits
                if (data) {
                    const migratedData = migrateNestingPartIdentities(data);

                    migratedData.forEach((sheet) => {
                        const storageMaterial = findStorageMaterial(
                            sheet.MID,
                            sheet.T,
                            materials
                        );
                        sheet.storageMaterialFound = Boolean(storageMaterial);
                        sheet.storageMaterialFallback = !storageMaterial;
                        sheet.storageMaterialName = storageMaterial?.name ?? null;
                        sheet.storageMaterialHasGrain = storageMaterial?.maser === true;
                        sheet.settings = {
                            ...defaultSettings,
                            ...sheet.settings,
                            allowRotation: storageMaterial?.maser === true
                                ? false
                                : (sheet.settings?.allowRotation ?? defaultSettings.allowRotation)
                        };
                    });

                    editor.reset({
                        nestingResult: migratedData,
                        settings: migratedData.map(sheet => ({ ...defaultSettings, ...sheet.settings }))
                    });
                    setSavedLayout(migratedData);

                    return;

                }

                // Die Serverkennung entscheidet, wer das initiale Nesting erzeugt.
                // Ohne Kennung bleibt das Verhalten zu älteren Backends kompatibel.
                if (calculationSource !== CALCULATION_SOURCES.SERVER) {
                    await UploadData(materials);
                }


            } catch (error) {

                console.error(
                    "Generated data konnte nicht geladen werden",
                    error
                );

            } finally {

                const processedData = await loadListData();

                if (processedData) setContent(visiblePartList(processedData));
                setLoadingGeneratedData(false);

            }


        };


        loadGeneratedData();

        

    }, [projectId]);


    const [activeSheetIndex, setActiveSheetIndex] = useState(0);
    const activeSheet = nestingResult?.[activeSheetIndex];
    const nestingStale = useMemo(() => isNestingStale(content, nestingResult), [content, nestingResult]);
    const activeMaterialEdgeRequirements = useMemo(
        () => calculateEdgeRequirements(nestingResult, nestingResult?.[activeSheetIndex]?.MID, storageMaterials),
        [nestingResult, activeSheetIndex, storageMaterials]
    );
    const activeSettingsForSheet = settings[activeSheetIndex] ?? activeSheet?.settings ?? defaultSettings;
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
    const activeEticketData = activePartSelection?.plate?.original?.PID
        ? createNestingEticketData({
            projectId,
            project,
            customer,
            plate: activePartSelection.plate,
            productionPath: isDirect2DNesting ? "2d" : "1d"
        })
        : null;

    const removeStrip = (stripToRemove) => {
        setPlacementMessage("");
        const pooledStrip = {
            ...stripToRemove,
            cutOrientation: stripToRemove.cutOrientation ?? stripToRemove.type ?? "vertical",
            rotation: stripToRemove.rotation ?? 0
        };
        const activeSettings = settings[activeSheetIndex] ?? activeSheet?.settings ?? defaultSettings;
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

                const activeSettings = settings[index] ?? sheet.settings ?? defaultSettings;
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
        if (!activePoolStrip) return;

        const options = {
            cutOrientation: option === "cutOrientation"
                ? value
                : activePoolStrip.cutOrientation ?? activePoolStrip.type,
            rotation: option === "rotation" ? value : activePoolStrip.rotation ?? 0
        };
        const configuredStrip = configureStripPlacement(activePoolStrip, options, settings[activeSheetIndex]);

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
        // Prüft den manuellen Drop und legt bei Bedarf die neue Platte dauerhaft an.
        const poolStrip = activeSheet?.emptyStrips?.find((strip) => strip.id === stripId);
        const existingTargetPlate = activeSheet?.nestingPlates?.find(
            (plate) => plate.id === placement.sheet
        );
        const activeSettings = settings[activeSheetIndex] ?? defaultSettings;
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

    // console.log(content);

    const canSaveLayout = Boolean(projectId && nestingResult && !loadingGeneratedData && !loadingListData);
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

    return (
    <div className="bg-gray-900 text-white h-screen flex overflow-hidden">

    <SideBar selected={2} />

    <MobileWorkspaceGuard title="Nesting-Editor" />

    <main ref={editorRef} {...editor.captureProps} className="flex-1 flex flex-col overflow-hidden">

        {/* bleibt immer oben */}
        <div className="sticky top-0 z-20 bg-gray-900 border-b border-gray-700">
            <ProjectBar selected={4} />
            {nestingStale && <p role="status" className="bg-amber-950 px-4 py-2 text-sm text-amber-200">
                Die Teileliste wurde geändert. Prüfe das vorhandene Nesting oder berechne es erneut.
            </p>}
        </div>

            {/* Content-Bereich */} <div className="relative flex-1 overflow-hidden"> {/* Navigation der Hauptplatten
                */} <div data-tour="project-nesting-sheets" className="absolute xl:top-4 top-2 xl:left-4 left-2 xl:right-4 right-2 z-20">
                    <div className="bg-gray-800/95 backdrop-blur border border-gray-700 rounded-xl shadow-xl xl:p-3 p-2">
                        <div className="flex items-center xl:gap-3 gap-2">
                            <div className="xl:text-sm text-xs text-gray-400 whitespace-nowrap"> Hauptplatten </div>
                            <div className="flex gap-2 overflow-x-auto"> {nestingResult?.map( (sheetPlate, index) => {
                                const
                                isActive = index === activeSheetIndex; return ( <button key={index} onClick={()=> {
                                    setActiveSheetIndex(index);
                                    setActiveStrip(null);
                                    setActivePartSelection(null);
                                    setShowEticket(false);
                                    setPlacementMessage("");
                                }} className={` flex items-center xl:gap-3 gap-2 xl:px-4 px-2 py-2
                                    rounded-lg border transition-all duration-200 whitespace-nowrap ${ isActive ?
                                    "bg-blue-600 border-blue-500 text-white xl:shadow-lg shadow-md shadow-blue-900/30" : "bg-gray-900 border-gray-700 text-gray-400 hover:bg-gray-700 hover:text-white" } `} > <span
                                        className="text-xs text-gray-400"> #{index + 1}
                                    </span>
                                    <span
                                        className="font-medium xl:text-md text-sm"
                                        title={sheetPlate.storageMaterialFallback
                                            ? "Storage-Material nicht gefunden; Standard-Plattenmaße werden verwendet"
                                            : "Plattenmaße aus dem Storage"}
                                    >
                                        {sheetPlate.MID}{sheetPlate.storageMaterialFallback ? "*" : ""}
                                    </span> #
                                    <span className="text-xs opacity-70"> {sheetPlate.T} mm </span>
                                </button> ); } )}
                            </div>
                        </div>
                    </div>

                </div>

                {activeSheet && ( <div className="absolute xl:top-24 xl:left-4 top-20 left-2 z-20">
                    <div className="bg-gray-800/90 backdrop-blur border border-gray-700 rounded-lg xl:px-4 px-2 py-3 shadow-lg">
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

                {activeStrip && ( <div data-tour="project-nesting-selection" className="absolute bottom-4 right-4 z-20 max-w-sm">
                    <div className="bg-gray-800/90 backdrop-blur border border-gray-700 rounded-lg xl:px-4 px-2 py-3 shadow-lg">
                        <div className="text-gray-400 mb-1"><span className="xl:text-sm text-xs">{isDirect2DNesting ? "Aktives Bauteil" : "Aktiver Strip"}</span> <span className="ml-8 font-semibold text-white xl:text-l text-sm">{activeStrip.id}</span></div>
                        <div className="font-semibold text-white xl:text-lg text-sm"> {activeStrip.placedWidth} x {activeStrip.placedHeight} </div>
                        {activeStrip?.plates?.map(plate => (
                        <button type="button" onClick={() => selectPart({ strip: activeStrip, plate })} className={`block w-full rounded border px-2 py-1 text-left xl:text-lm text-sm ${String(activePartSelection?.plate?.id ?? "") === String(plate.id) ? "border-amber-300 bg-amber-400/10 text-amber-200" : "border-transparent text-gray-500 hover:border-gray-700 hover:text-gray-200"}`} key={plate.id}> {plate.originalWidth} × {plate.originalHeight} · PID {plate.original?.PID ?? "–"} · {plate.original?.Objektname} </button>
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
                                                className={`rounded border px-2 py-1 ${activePoolStrip.cutOrientation === orientation || (!activePoolStrip.cutOrientation && activePoolStrip.type === orientation) ? "border-blue-500 bg-blue-600 text-white" : "border-gray-700 bg-gray-900 text-gray-400 hover:text-white"}`}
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
                                                disabled={rotation === 90 && !activeSettingsForSheet.allowRotation}
                                                className={`rounded border px-2 py-1 ${Number(activePoolStrip.rotation ?? 0) === rotation ? "border-blue-500 bg-blue-600 text-white" : "border-gray-700 bg-gray-900 text-gray-400 hover:text-white"} ${rotation === 90 && !activeSettingsForSheet.allowRotation ? "cursor-not-allowed opacity-40" : ""}`}
                                            >
                                                {rotation}°
                                            </button>
                                        ))}
                                    </div>
                                </div>
                                {placementMessage && <div className="text-amber-300">{placementMessage}</div>}
                            </div>
                        )}
                    </div>

                </div> )}

                <div data-tour="project-nesting-actions" className="absolute xl:top-24 top-20 right-4 z-20">
    <div className="
        flex
        items-center
        xl:gap-3 gap-2
        bg-gray-800/90
        backdrop-blur
        border
        border-gray-700
        rounded-lg
        xl:px-4 px-2
        xl:py-3 py-2
        shadow-lg
    ">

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

        <button type="button" title="Strg+Z" disabled={savingLayout || !editor.canUndo} onClick={() => restoreLayout("undo")} className="rounded border border-gray-700 px-2 py-1 text-xs disabled:opacity-40">Rückgängig</button>
        <button type="button" title="Strg+Y" disabled={savingLayout || !editor.canRedo} onClick={() => restoreLayout("redo")} className="rounded border border-gray-700 px-2 py-1 text-xs disabled:opacity-40">Wiederholen</button>
        <button
            type="button"
            title="Strg+S"
            disabled={!canSaveLayout || savingLayout}
            className="flex items-center rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 whitespace-nowrap text-gray-400 transition hover:bg-gray-700 hover:text-white disabled:opacity-40"
            onClick={saveNestingLayout}
        >
            {savingLayout ? "Speichert …" : "Speichern"}
        </button>
        <span role="status" className="text-xs text-gray-400">{saveMessage === "Speichern fehlgeschlagen" ? saveMessage : dirty ? "Ungespeicherte Änderungen" : saveMessage}</span>

        <button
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
            onContextMenu={(event) => event.preventDefault()}
            title="Klick: aktuelles Material neu berechnen. Gedrückt halten: alle Materialien neu berechnen."
        >
            <span className="xl:font-medium">
                Neu berechnen
            </span>
        </button>

    </div>
</div>

                {( <div className="absolute xl:top-44 top-38 right-4 z-20">
                    <div className="bg-gray-800/90 backdrop-blur border border-gray-700 rounded-lg xl:px-4 px-2 xl:py-3 py-2 shadow-lg">
                        <div className="text-gray-400 mb-1"><span className="text-sm"> Legende: </span> </div>
                        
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

                </div> )}

                {showSettings && (

                    <NestingSettingsModal
                        settings={settings[activeSheetIndex]}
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
                        settings={settings[activeSheetIndex] ?? defaultSettings}
                        cncSettings={cncSettings}
                        onRemoveStrip={removeStrip}
                        onPlaceStrip={placePoolStrip}
                        onInvalidPlacement={() => setPlacementMessage("Dort ist nicht genug freie Fläche für diesen Strip.")}
                    />

                </div>
            </div>

            {showEticket && activeEticketData && (
                <EticketPrintDialog
                    ticket={activeEticketData}
                    configuredSettings={cncSettings.eticket}
                    onClose={() => setShowEticket(false)}
                />
            )}

    </main>

</div>);
}
export default NestingView
