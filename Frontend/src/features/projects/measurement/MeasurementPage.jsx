import { PageHeader } from "../../../shared/components/ui/WorkspaceUi.jsx";
import { TabletEditorPanel, TabletPanelButtons } from "../../../shared/workspace/TabletEditorPanels.jsx";
import { useTabletEditorPanels } from "../../../shared/workspace/useTabletEditorPanels.js";
import { awaitProjectSaves } from "../../../shared/cache/project-save-status.js";
import { activeEditorModal, useEditorCommands, useEditorForm } from "../../../shared/workspace/editor-commands.js";
import { useEditorHistory, useUnsavedEditorWarning } from "../../../shared/workspace/editor-history.js";
import { isEditableTarget } from "../../../shared/workspace/keybindings.js";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { jsPDF } from "jspdf";
import QRCode from "qrcode";
import { getExposeProfile, getExposeProfileId, resetExposeProfile, saveExposeProfile } from "@EngineBrowser/project-pdf/exposeProfiles.js";
import { createProjectPDF } from "@EngineBrowser/project-pdf/createProjectPDF.js";
import { buildMeasurementDocumentAssets, getDocumentAssetUsage } from "./expose/documentAssets.js";
import { getDocumentVisualSourceKey, isDocumentView } from "@EngineBrowser/project-pdf/documentPages.js";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { createMeasurementPrintDocuments } from "@EngineBrowser/measurement-pdf/createMeasurementPDF.js";
import SideBar from "../../../shared/components/sideBar.jsx";
import ProjectBar from "../../../shared/components/projectBar.jsx";
import useCompanySettings from "../../../shared/hooks/useCompanySettings.js";
import {
  getProjectAssetBlob,
  getProjectAssetUrl,
  storeLocalProjectAsset
} from "../../../shared/cache/project-asset-cache.js";
import {
  getProjectFile,
  invalidateProjectFileCache,
  uploadProjectFile
} from "../../../shared/cache/project-cache.js";
import { getGlobalFile } from "../../../shared/cache/global-cache.js";
import {
  downloadFile,
  uploadJSONFile
} from "../../../shared/api/file-api.js";
import AufmasEditor from "./components/editor/AufmasEditor.jsx";
import AufmasIcon from "./components/common/AufmasIcon.jsx";
import {
  ObjectOverviewPanel,
  ProgressPanel,
  PropertiesPanel,
  ToolPanel,
  ViewStrip
} from "./components/panels/AufmasPanels.jsx";
import {
  DEFAULT_DISPLAY,
  DEFAULT_TODOS,
  DEFAULT_VIEWS,
  ensureWorkspaceViews
} from "./config/defaults.js";
import { parseDxf } from "./import/dxf.js";
import { renderPdfPages } from "./import/pdf.js";
import { isListedAufmasObject } from "./domain/objects.js";
import {
  getAufmasWorkspaceCache,
  setAufmasWorkspaceCache
} from "./state/workspaceCache.js";
import { mimeFromFile, viewNameForPage } from "./utils/fileMetadata.js";
import ImagesView from "./views/images/ImagesView.jsx";
import { isProjectImageFile } from "./views/images/projectImages.js";
import ExposeView from "./views/expose/ExposeView.jsx";
import MeasurementPrintDialog from "./views/print/MeasurementPrintDialog.jsx";
import AufmasThreeView from "./views/three/AufmasThreeView.jsx";
import MeasurementReviewDialog from "./components/review/MeasurementReviewDialog.jsx";
import { getProjectRecord } from "../../../shared/projects/project-records.js";
import {
  getLocalProject,
  saveLocalProject
} from "../../../shared/offline/local-projects.js";
import {
  DEFAULT_EXPOSE,
  normalizeExpose
} from "./expose/exposeDefaults.js";
import { appendPartsListPDF } from "../part-list/createPDF.js";

const imageDimensions = (source) =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () =>
      resolve({ width: image.naturalWidth || 1, height: image.naturalHeight || 1 });
    image.onerror = () => reject(new Error("Bildabmessungen konnten nicht gelesen werden."));
    image.src = source;
  });

const blobToDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Bild konnte nicht für den PDF-Druck gelesen werden."));
    reader.readAsDataURL(blob);
  });

const safePdfName = (value) =>
  String(value || "projekt")
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase() || "projekt";

const normalizeExposeVariants = (variants, legacyExpose) => {
  const entries = variants && typeof variants === "object"
    ? Object.entries(variants)
    : [];
  const normalized = Object.fromEntries(entries.map(([id, value]) => [
    String(id),
    normalizeExpose(value)
  ]));
  if (!normalized.default) normalized.default = normalizeExpose(legacyExpose ?? DEFAULT_EXPOSE);
  return normalized;
};

const createWorkspaceId = (prefix) =>
  `${prefix}-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`}`;

function NewViewModal({ onClose, onCreate }) {
  const formRef = useEditorForm();
  const [name, setName] = useState("");
  const [type, setType] = useState("front");
  const [content, setContent] = useState("project");

  const submit = (event) => {
    event.preventDefault();
    if (!name.trim()) return;
    onCreate({ name: name.trim(), type, content });
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <form ref={formRef} onSubmit={submit} className="w-full max-w-lg rounded-xl border border-[#3b4e5b] bg-[#17212a] p-5 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="new-view-title">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="new-view-title" className="text-lg font-semibold text-[#edf4f8]">Neue Ansicht</h2>
            <p className="mt-1 text-xs leading-relaxed text-[#7d909d]">Lege eine bemaßte Front oder eine weitere, unabhängig editierbare Exposé-Variante an.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1.5 text-[#8799a5] hover:bg-[#24333d] hover:text-white" aria-label="Dialog schließen">✕</button>
        </div>
        <label className="mt-5 block text-xs font-semibold text-[#bac8d1]">
          Name
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder={type === "expose" ? "z. B. Exposé Kunde" : "z. B. Front Schrankwand"} className="mt-2 w-full rounded-md border border-[#3a4b57] bg-[#0f171e] px-3 py-2.5 text-sm text-white outline-none focus:border-[#66a6d1]" />
        </label>
        <fieldset className="mt-4">
          <legend className="text-xs font-semibold text-[#bac8d1]">Art der Ansicht</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {[["front", "Bemaßte Front", "Bild wählen und anschließend bemaßen"], ["expose", "Neues Exposé", "Eigene, frei editierbare Variante"]].map(([value, label, description]) => (
              <label key={value} className={`cursor-pointer rounded-lg border p-3 ${type === value ? "border-[#65a5ce] bg-[#213b4b]" : "border-[#344550] bg-[#111a21] hover:border-[#4a6576]"}`}>
                <input type="radio" name="view-type" value={value} checked={type === value} onChange={() => { setType(value); setContent(value === "expose" ? "project" : "image"); }} className="sr-only" />
                <span className="block text-sm font-semibold text-[#e1ebf1]">{label}</span>
                <span className="mt-1 block text-[10px] leading-relaxed text-[#758895]">{description}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="mt-4 block text-xs font-semibold text-[#bac8d1]">
          Inhalt
          <select value={type === "front" ? "image" : content} onChange={(event) => setContent(event.target.value)} disabled={type === "front"} className="mt-2 w-full rounded-md border border-[#3a4b57] bg-[#0f171e] px-3 py-2.5 text-sm text-white outline-none focus:border-[#66a6d1] disabled:text-[#8da0ac]">
            {type === "front" ? <option value="image">Bild aus dem Bilderbereich auswählen</option> : <>
              <option value="project">Automatisch aus den Projektinhalten aufbauen</option>
              <option value="empty">Leere, frei gestaltbare Exposé-Seiten</option>
            </>}
          </select>
        </label>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-[#3b4d59] px-4 py-2 text-xs font-semibold text-[#afbdc6] hover:bg-[#22313b]">Abbrechen</button>
          <button type="submit" data-editor-save disabled={!name.trim()} className="rounded-md bg-[#356a8b] px-4 py-2 text-xs font-semibold text-white hover:bg-[#427fa5] disabled:opacity-40">Erstellen</button>
        </div>
      </form>
    </div>
  );
}

export default function AufmasWorkspace() {
  const { projectId } = useParams();
  const [params] = useSearchParams();
  const openExpose = params.get("view") === "expose";
  return <AufmasWorkspaceEditor key={`${projectId}:${openExpose}`} projectId={projectId} openExpose={openExpose} />;
}

function AufmasWorkspaceEditor({ projectId, openExpose }) {
  const tabletPanels = useTabletEditorPanels();
  const navigate = useNavigate();
  const { settings: companySettings } = useCompanySettings();
  const cachedWorkspace = useMemo(
    () => getAufmasWorkspaceCache(projectId),
    [projectId]
  );
  const [project, setProject] = useState(
    () => cachedWorkspace?.project ?? null
  );
  const editor = useEditorHistory(() => ({
    objects: cachedWorkspace?.objects ?? [],
    views: ensureWorkspaceViews(cachedWorkspace?.views, cachedWorkspace?.objects),
    variables: cachedWorkspace?.variables ?? [],
    todos: cachedWorkspace?.todos ?? DEFAULT_TODOS,
    exposes: normalizeExposeVariants(cachedWorkspace?.exposes, cachedWorkspace?.expose)
  }));
  const { objects, views, variables, todos, exposes } = editor.history.present;
  const editorRef = useRef(null);
  const pendingSave = useRef(null);
  const updateModel = (key, update, system = false) => (system ? editor.sync : editor.commit)(current => {
    const value = typeof update === "function" ? update(current[key]) : update;
    return Object.is(current[key], value) ? current : { ...current, [key]: value };
  });
  const setObjects = update => updateModel("objects", update);
  const setViews = (update, system) => updateModel("views", update, system);
  const setTodos = update => updateModel("todos", update);
  const setExposes = update => updateModel("exposes", update);
  const [activeViewId, setActiveViewId] = useState(
    () => openExpose
      ? cachedWorkspace?.views?.find(view => view.type === "expose" && (view.exposeId ?? "default") === "default")?.id ?? DEFAULT_VIEWS[0].id
      : cachedWorkspace?.activeViewId ?? DEFAULT_VIEWS[0].id
  );
  const [exposeImageTarget, setExposeImageTarget] = useState(null);
  const [exposeReturnFocus, setExposeReturnFocus] = useState(null);
  const [viewCreatorOpen, setViewCreatorOpen] = useState(false);
  const [pendingImageView, setPendingImageView] = useState(null);
  const [selectedId, setSelectedId] = useState(
    () => cachedWorkspace?.selectedId ?? null
  );
  const [activeTool, setActiveTool] = useState(
    () => cachedWorkspace?.activeTool ?? "measurement"
  );
  const [display, setDisplay] = useState(() => ({
    ...DEFAULT_DISPLAY,
    ...(cachedWorkspace?.display ?? {}),
    objectLabels:
      cachedWorkspace?.display?.objectLabels ??
      cachedWorkspace?.display?.pointLabels ??
      true
  }));
  const [pdfPages, setPdfPages] = useState(
    () => cachedWorkspace?.pdfPages ?? {}
  );
  const [dxfLayers, setDxfLayers] = useState(
    () => cachedWorkspace?.dxfLayers ?? {}
  );
  const [photos, setPhotos] = useState(() => cachedWorkspace?.photos ?? []);
  const [cabinets, setCabinets] = useState(
    () => cachedWorkspace?.cabinets ?? []
  );
  const [partsList, setPartsList] = useState(
    () => cachedWorkspace?.partsList ?? []
  );
  const [materials, setMaterials] = useState([]);
  const [partsListPreviewImages, setPartsListPreviewImages] = useState(null);
  const [exposePlanImages, setExposePlanImages] = useState({});
  const [nesting, setNesting] = useState(
    () => cachedWorkspace?.nesting ?? []
  );
  const [isCompleted, setIsCompleted] = useState(() =>
    Boolean(cachedWorkspace?.isCompleted)
  );
  const [hydrated, setHydrated] = useState(() => Boolean(cachedWorkspace));
  const [loading, setLoading] = useState(() => !cachedWorkspace);
  const [importing, setImporting] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [printDialogOpen, setPrintDialogOpen] = useState(false);
  const [measurementPrintLayout, setMeasurementPrintLayout] = useState("direct");
  const [measurementPrintOutput, setMeasurementPrintOutput] = useState("both");
  const settings = companySettings.userInterface;
  const measurementPrintSettings = useMemo(() => ({
    measurementLabelSizePercent: settings?.measurementLabelSizePercent ?? 100,
    measurementLabelOffsetY: settings?.measurementLabelOffsetY ?? -30,
    measurementFormFieldWidthMm: settings?.measurementFormFieldWidthMm ?? 32,
    measurementFormFieldHeightMm: settings?.measurementFormFieldHeightMm ?? 10,
    snapTolerance: Math.min(50, Math.max(0, (settings?.lineLockThresholdCm ?? 5) * 10))
  }), [settings]);
  const [printingExpose, setPrintingExpose] = useState(false);
  const [documentSourcesReady, setDocumentSourcesReady] = useState(false);
  const [viewsCollapsed, setViewsCollapsed] = useState(false);
  const [exposeFocus, setExposeFocus] = useState(false);
  const [measurementScans, setMeasurementScans] = useState([]);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [saveStatus, setSaveStatus] = useState(
    () => cachedWorkspace?.saveStatus ?? (cachedWorkspace ? "saved" : "loading")
  );
  const [notice, setNotice] = useState(null);
  const initialSavedPayload = useMemo(() =>
    cachedWorkspace
      ? JSON.stringify({
          version: 1,
          views: cachedWorkspace.views ?? DEFAULT_VIEWS,
          objects: cachedWorkspace.objects ?? [],
          variables: cachedWorkspace.variables ?? [],
          todos: cachedWorkspace.todos ?? DEFAULT_TODOS,
          expose: normalizeExpose(cachedWorkspace.exposes?.default ?? cachedWorkspace.expose ?? DEFAULT_EXPOSE),
          exposes: normalizeExposeVariants(cachedWorkspace.exposes, cachedWorkspace.expose),
          completed: Boolean(cachedWorkspace.isCompleted)
        })
      : "", [cachedWorkspace]
  );
  const lastSavedPayload = useRef(initialSavedPayload);
  const [savedSerialised, setSavedSerialised] = useState(initialSavedPayload);
  const recordSavedPayload = useCallback(revision => {
    lastSavedPayload.current = revision;
    setSavedSerialised(revision);
  }, []);

  const activeView = views.find((view) => view.id === activeViewId) ?? views[0];
  const partsListDocument = useMemo(() => {
    if (activeView?.type !== "expose" || !partsList.length) return null;
    const document = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const pages = appendPartsListPDF(document, partsList, { numberPages: false });
    return { document, pages };
  }, [activeView?.type, partsList]);
  const partsListPdfPages = useMemo(() => partsListDocument?.pages.map((page, index) => ({
    ...page,
    dataUrl: partsListPreviewImages?.source === partsListDocument
      ? partsListPreviewImages.images?.[index]?.dataUrl : undefined,
    previewFailed: partsListPreviewImages?.source === partsListDocument && partsListPreviewImages.error
  })) ?? [], [partsListDocument, partsListPreviewImages]);
  const activeExposeId = activeView?.type === "expose"
    ? String(activeView.exposeId || "default")
    : "default";
  const exposeDocument = exposes[activeExposeId] ?? exposes.default;
  const [previewProfile, setPreviewProfile] = useState(null);
  const [documentCustomer, setDocumentCustomer] = useState(null);
  const exposeReadOnly = isCompleted || openExpose || tabletPanels.compact;
  const activePrintProfile = exposeReadOnly && previewProfile?.exposeId === activeExposeId
    ? previewProfile.id : getExposeProfileId(exposeDocument);
  const expose = useMemo(() => getExposeProfile(exposeDocument, activePrintProfile), [exposeDocument, activePrintProfile]);
  const updateExposeDocument = useCallback((update) => {
    setExposes(current => ({
      ...current,
      [activeExposeId]: update(current[activeExposeId] ?? current.default)
    }));
  }, [activeExposeId]);
  const setExpose = useCallback((valueOrUpdater) => {
    updateExposeDocument(document => {
      const current = getExposeProfile(document, activePrintProfile);
      const next = typeof valueOrUpdater === "function" ? valueOrUpdater(current) : valueOrUpdater;
      return saveExposeProfile(document, activePrintProfile, next);
    });
  }, [activePrintProfile, updateExposeDocument]);
  const setPrintProfile = id => {
    if (exposeReadOnly) setPreviewProfile({ exposeId: activeExposeId, id });
    else updateExposeDocument(document => ({ ...document, activePrintProfile: id }));
  };
  useEffect(() => {
    if (!project?.customerId || project.customer) return;
    const controller = new AbortController();
    axios.get(`/api/customers/get/${project.customerId}`, { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setDocumentCustomer(data.customer);
    }).catch(() => { /* The project can be printed without access to CRM. */ });
    return () => controller.abort();
  }, [project?.customerId, project?.customer]);

  const restorePrintProfile = () => updateExposeDocument(document => resetExposeProfile(document, activePrintProfile));
  const activeObjects = useMemo(
    () => objects.filter((object) => object.viewId === activeView?.id),
    [activeView?.id, objects]
  );
  const listedObjects = useMemo(
    () => objects.filter(isListedAufmasObject),
    [objects]
  );
  const activeListedObjects = useMemo(
    () => activeObjects.filter(isListedAufmasObject),
    [activeObjects]
  );
  const selected =
    activeObjects.find((object) => object.id === selectedId) ?? null;
  const activeImage = activeView?.imageFileId
    ? photos.find((photo) => photo.id === activeView.imageFileId)
    : null;
  const activePlanPage = useMemo(
    () =>
      activeView?.planFileId
        ? pdfPages[`${activeView.planFileId}:${activeView.pageNumber || 1}`]
        : activeImage
          ? { dataUrl: activeImage.url, imageFileId: activeImage.id }
          : null,
    [activeImage, activeView, pdfPages]
  );
  const activeDxf = dxfLayers[activeView?.id] ?? { shapes: [], snapPoints: [] };

  const showNotice = useCallback((message, type = "info") => {
    setNotice({ message, type });
    window.setTimeout(() => setNotice(null), 4200);
  }, []);

  const loadMeasurementScans = useCallback(async () => {
    try {
      if (await getLocalProject(projectId)) {
        setMeasurementScans([]);
        return;
      }

      const { data } = await axios.get(
        `/api/measurement-ocr/projects/${projectId}/scans`
      );
      setMeasurementScans(data.scans ?? []);
    } catch (error) {
      if (error.response?.status !== 404) {
        console.warn("Aufmaß-Scans konnten nicht geladen werden", error);
      }
    }
  }, [projectId]);

  useEffect(() => {
    const initial = window.setTimeout(loadMeasurementScans, 0);
    const interval = window.setInterval(loadMeasurementScans, 12_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
    };
  }, [loadMeasurementScans]);

  useEffect(() => {
    if (cachedWorkspace) return undefined;
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const [loadedProject, saved] = await Promise.all([
          getProjectRecord(projectId),
          getProjectFile({
            projectId,
            file: "aufmas.json",
            loadFromServer: {
              download: downloadFile,
              path: `/api/projects/generated/${projectId}/aufmas`
            }
          }).catch((error) => {
            if (
              error.response?.status !== 404 &&
              error.code !== "OFFLINE_RESOURCE_UNAVAILABLE"
            )
              console.warn("Aufmaßdaten konnten nicht geladen werden", error);
            return null;
          })
        ]);
        if (cancelled) return;
        setProject(loadedProject);
        if (saved) {
          const loadedObjects = Array.isArray(saved.objects) ? saved.objects : [];
          const loadedViews = ensureWorkspaceViews(saved.views, loadedObjects);
          const loadedExposes = normalizeExposeVariants(saved.exposes, saved.expose);
          editor.reset({
            views: loadedViews,
            objects: loadedObjects,
            variables: Array.isArray(saved.variables) ? saved.variables : [],
            todos: Array.isArray(saved.todos) ? saved.todos : DEFAULT_TODOS,
            exposes: loadedExposes
          });
          setIsCompleted(Boolean(saved.completed));
          setActiveViewId((openExpose
            ? loadedViews.find(view => view.type === "expose" && (view.exposeId ?? "default") === "default")
            : null)?.id ?? loadedViews[0].id);
          recordSavedPayload(JSON.stringify({
            version: 1,
            views: loadedViews,
            objects: saved.objects ?? [],
            variables: saved.variables ?? [],
            todos: saved.todos ?? DEFAULT_TODOS,
            expose: loadedExposes.default,
            exposes: loadedExposes,
            completed: Boolean(saved.completed)
          }));
        }
        setSaveStatus("saved");
      } catch (error) {
        console.error("Aufmaß konnte nicht initialisiert werden", error);
        showNotice(
          "Projekt und Aufmaßdaten konnten nicht geladen werden.",
          "error"
        );
        setSaveStatus("error");
      } finally {
        if (!cancelled) {
          setHydrated(true);
          setLoading(false);
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [cachedWorkspace, openExpose, projectId, showNotice]);

  useEffect(() => {
    let cancelled = false;
    const refreshProject = async () => {
      try {
        const latestProject = await getProjectRecord(projectId);
        if (!cancelled && latestProject) setProject(latestProject);
      } catch (error) {
        console.warn("Projektbilder konnten nicht aktualisiert werden", error);
      }
    };

    // A cached workspace may still contain the project state from before an
    // upload in Project Settings. Refresh it immediately and whenever the app
    // regains focus so the image library follows the actual project files.
    if (cachedWorkspace) void refreshProject();
    window.addEventListener("focus", refreshProject);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refreshProject);
    };
  }, [cachedWorkspace, projectId]);

  useEffect(() => {
    let cancelled = false;
    const loadGenerated = async (file) => getProjectFile({
        projectId,
        file: `${file}.json`,
        loadFromServer: {
          download: downloadFile,
          path: `/api/projects/generated/${projectId}/${file}`
        }
      }).catch((error) => {
        if (
          error.response?.status !== 404 &&
          error.code !== "OFFLINE_RESOURCE_UNAVAILABLE"
        ) {
          console.warn(`${file}.json konnte nicht geladen werden`, error);
        }
        return null;
      });
    Promise.all([
      loadGenerated("cabinet"),
      loadGenerated("list"),
      loadGenerated("nesting")
    ]).then(([loadedCabinets, loadedPartsList, loadedNesting]) => {
      if (cancelled) return;
      if (Array.isArray(loadedCabinets)) setCabinets(loadedCabinets);
      if (Array.isArray(loadedPartsList)) setPartsList(loadedPartsList);
      if (Array.isArray(loadedNesting)) setNesting(loadedNesting);
      setDocumentSourcesReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    axios.get("/api/materials/get")
      .then((response) => {
        if (!cancelled) setMaterials(Array.isArray(response.data?.materials) ? response.data.materials : []);
      })
      .catch((error) => console.warn("Materialien für die Exposé-Vorschau konnten nicht geladen werden", error));
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!partsListDocument || activeView?.type !== "expose") return;
    let cancelled = false;
    renderPdfPages(partsListDocument.document.output("blob"), { cropMargins: false })
      .then(images => {
        if (!cancelled) setPartsListPreviewImages({ source: partsListDocument, images });
      })
      .catch(error => {
        if (!cancelled) setPartsListPreviewImages({ source: partsListDocument, error: true });
        console.warn("Teilelisten-Vorschau konnte nicht erzeugt werden", error);
      });
    return () => { cancelled = true; };
  }, [partsListDocument, activeView?.type]);

  useEffect(() => {
    if (!hydrated) return;
    setAufmasWorkspaceCache(projectId, {
      project,
      views,
      objects,
      variables,
      todos,
      expose: exposes.default,
      exposes,
      activeViewId,
      selectedId,
      activeTool,
      display,
      pdfPages,
      dxfLayers,
      photos,
      cabinets,
      partsList,
      nesting,
      isCompleted,
      saveStatus
    });
  }, [
    activeTool,
    activeViewId,
    cabinets,
    display,
    dxfLayers,
    exposes,
    hydrated,
    isCompleted,
    nesting,
    objects,
    pdfPages,
    photos,
    partsList,
    project,
    projectId,
    saveStatus,
    selectedId,
    todos,
    variables,
    views
  ]);

  useEffect(() => {
    const next = ensureWorkspaceViews(views, objects);
    if (next !== views) setViews(next, true);
    if (!next.some(view => view.id === activeViewId)) {
      // The selected view can disappear after undo or a workspace reload.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setActiveViewId(next[0]?.id ?? DEFAULT_VIEWS[0].id);
    }
  }, [activeViewId, objects, views]);

  useEffect(() => {
    const updateSaveStatus = (event) => {
      if (event.detail?.projectId === projectId)
        setSaveStatus(event.detail.status);
    };
    window.addEventListener("aufmas-workspace-save-status", updateSaveStatus);
    return () =>
      window.removeEventListener(
        "aufmas-workspace-save-status",
        updateSaveStatus
      );
  }, [projectId]);

  useEffect(() => {
    if (!project?.files) return;
    let cancelled = false;
    const loadPhotos = async () => {
      const imageFiles = project.files.filter(isProjectImageFile);
      const loaded = await Promise.all(
        imageFiles.map(async (file) => {
          try {
            return { ...file, url: await getProjectAssetUrl(file) };
          } catch (error) {
            console.warn(`${file.fileName} konnte nicht geladen werden`, error);
            return file;
          }
        })
      );
      if (!cancelled) setPhotos(loaded.filter(Boolean));
    };
    loadPhotos().catch((error) =>
      console.warn("Projektbilder konnten nicht geladen werden", error)
    );
    return () => {
      cancelled = true;
    };
  }, [project?.files]);

  useEffect(() => {
    if (!activeView?.planFileId || activePlanPage || !project?.files) return;
    let cancelled = false;
    const loadPlan = async () => {
      const file = project.files.find(
        (item) => item.id === activeView.planFileId
      );
      if (!file) return;
      const blob = await getProjectAssetBlob(file);
      const pages = await renderPdfPages(blob);
      if (cancelled) return;
      setPdfPages((current) => {
        const next = { ...current };
        pages.forEach((page) => {
          next[`${file.id}:${page.pageNumber}`] = page;
        });
        return next;
      });
    };
    loadPlan().catch((error) => {
      console.error("PDF-Plan konnte nicht gerendert werden", error);
      showNotice("Der PDF-Plan konnte nicht dargestellt werden.", "error");
    });
    return () => {
      cancelled = true;
    };
  }, [activePlanPage, activeView?.planFileId, project?.files, showNotice]);

  useEffect(() => {
    if (activeView?.type !== "expose" || !project?.files) return;
    let cancelled = false;
    const files = project.files;
    const drawingViews = views.filter(isDocumentView);
    const loadFiles = async (ids, load) => Object.fromEntries(await Promise.all(
      [...new Set(ids.filter(Boolean))].map(async id => {
        try {
          const file = files.find(item => item.id === id);
          return [id, file ? await load(await getProjectAssetBlob(file)) : null];
        } catch (error) {
          console.warn("Verknüpfte Exposé-Datei konnte nicht geladen werden", error);
          return [id, null];
        }
      })
    ));
    const load = async () => {
      const [plans, images, dxf] = await Promise.all([
        loadFiles(drawingViews.map(view => view.planFileId), renderPdfPages),
        loadFiles(drawingViews.map(view => view.imageFileId), async blob => ({ dataUrl: await blobToDataUrl(blob) })),
        loadFiles(drawingViews.map(view => view.dxfFileId), async blob => parseDxf(await blob.text()))
      ]);
      if (cancelled) return;
      const pages = Object.fromEntries(Object.entries(plans).flatMap(([id, result]) =>
        (result ?? []).map(page => [`${id}:${page.pageNumber}`, page])));
      setPdfPages(current => ({ ...current, ...pages }));
      setExposePlanImages(images);
      setDxfLayers(current => ({ ...current, ...Object.fromEntries(drawingViews
        .filter(view => view.dxfFileId && dxf[view.dxfFileId]).map(view => [view.id, dxf[view.dxfFileId]])) }));
    };
    void load();
    return () => { cancelled = true; };
  }, [activeView?.type, project?.files, views]);

  const exposePlanPages = useMemo(() => Object.fromEntries(views.map(view => [
    view.id, view.planFileId ? pdfPages[`${view.planFileId}:${view.pageNumber || 1}`] : exposePlanImages[view.imageFileId]
  ])), [views, pdfPages, exposePlanImages]);

  useEffect(() => {
    if (!activeView?.dxfFileId || dxfLayers[activeView.id] || !project?.files)
      return;
    let cancelled = false;
    const loadDxf = async () => {
      const file = project.files.find(
        (item) => item.id === activeView.dxfFileId
      );
      if (!file) return;
      const blob = await getProjectAssetBlob(file);
      const parsed = parseDxf(await blob.text());
      if (!cancelled)
        setDxfLayers((current) => ({ ...current, [activeView.id]: parsed }));
    };
    loadDxf().catch((error) => {
      console.error("DXF konnte nicht gelesen werden", error);
      showNotice("Das DXF-Raster konnte nicht gelesen werden.", "error");
    });
    return () => {
      cancelled = true;
    };
  }, [
    activeView?.dxfFileId,
    activeView?.id,
    dxfLayers,
    project?.files,
    showNotice
  ]);

  const savePayload = useMemo(() => ({
    version: 1,
    views,
    objects,
    variables,
    todos,
    expose: exposes.default,
    exposes,
    completed: isCompleted
  }), [views, objects, variables, todos, exposes, isCompleted]);
  const serialisedPayload = useMemo(() => JSON.stringify(savePayload), [savePayload]);
  const latestPayload = useRef({ savePayload, serialisedPayload });
  useLayoutEffect(() => {
    latestPayload.current = { savePayload, serialisedPayload };
  }, [savePayload, serialisedPayload]);
  const dirty = hydrated && serialisedPayload !== savedSerialised;
  useUnsavedEditorWarning(dirty && !exposeReadOnly);

  const saveMeasurement = useCallback(async () => {
    while (pendingSave.current) {
      await pendingSave.current;
    }
    const { savePayload: data, serialisedPayload: revision } = latestPayload.current;
    if (revision === lastSavedPayload.current) return null;
    setSaveStatus("saving");
    const request = awaitProjectSaves([uploadProjectFile({
      projectId,
      file: "aufmas.json",
      data,
      uploadFunction: { upload: uploadJSONFile, path: `/api/projects/generated/${projectId}/aufmas` }
    })]).then(result => {
      recordSavedPayload(revision);
      const status = result.status;
      setSaveStatus(status);
      return status;
    }).catch(error => {
      console.error("Aufmaßdaten konnten nicht gespeichert werden", error);
      setSaveStatus("error");
      return "error";
    });
    pendingSave.current = request;
    const status = await request;
    if (pendingSave.current === request) pendingSave.current = null;
    return status;
  }, [projectId, recordSavedPayload]);

  useEffect(() => {
    if (!dirty) return;
    const timeoutId = window.setTimeout(saveMeasurement, 750);
    return () => window.clearTimeout(timeoutId);
  }, [dirty, saveMeasurement, serialisedPayload]);

  const restore = action => {
    setSelectedId(null);
    editor[action]();
  };
  useEditorCommands({
    scopeRef: editorRef,
    page: true,
    save: hydrated && !loading && !exposeReadOnly ? saveMeasurement : undefined,
    isSaving: saveStatus === "saving",
    undo: () => restore("undo"),
    redo: () => restore("redo"),
    canUndo: !exposeReadOnly && editor.canUndo,
    canRedo: !exposeReadOnly && editor.canRedo
  });

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.ctrlKey
        || event.metaKey || event.altKey || activeEditorModal(document)) return;
      const isTyping = isEditableTarget(event.target?.nodeType === 1 ? event.target : document.activeElement);
      if (event.key === "Escape") {
        setActiveTool(null);
        return;
      }
      if (isCompleted) return;
      if (isTyping || ["three", "images", "expose"].includes(activeView?.type)) return;
      const tool = {
        m: "measurement",
        w: "angle",
        p: "point",
        k: "cabinet",
        h: "guide"
      }[event.key.toLowerCase()];
      if (tool) setActiveTool(tool);
      if ((event.key === "Delete" || event.key === "Backspace") && selectedId) {
        setObjects((current) =>
          current.filter((object) => object.id !== selectedId)
        );
        setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeView?.type, isCompleted, selectedId]);

  const uploadProjectAsset = async (file) => {
    const localProject = await getLocalProject(projectId);
    if (localProject) {
      const fileEntry = await storeLocalProjectAsset(projectId, file);
      const updatedProject = await saveLocalProject({
        ...localProject,
        files: [...(localProject.files ?? []), fileEntry]
      });
      setProject(updatedProject);
      return fileEntry;
    }

    const formData = new FormData();
    formData.append("file", file);
    formData.append("entityId", projectId);
    formData.append("entity", "project");
    formData.append("fileName", file.name);
    formData.append("mimeType", mimeFromFile(file));
    formData.append("fileSize", file.size);
    const { data } = await axios.post("/api/files/upload", formData);
    const fileEntry = data.fileEntry;
    setProject((current) =>
      current
        ? { ...current, files: [...(current.files ?? []), fileEntry] }
        : current
    );
    return fileEntry;
  };

  const importPdf = async (file) => {
    setImporting(true);
    try {
      const [pages, fileEntry] = await Promise.all([
        renderPdfPages(file),
        uploadProjectAsset(file)
      ]);
      setPdfPages((current) => {
        const next = { ...current };
        pages.forEach((page) => {
          next[`${fileEntry.id}:${page.pageNumber}`] = page;
        });
        return next;
      });
      setViews((current) => {
        const drawingViews = current.filter(
          (view) => !["three", "images", "expose"].includes(view.type)
        );
        const specialViews = current.filter((view) =>
          ["three", "images", "expose"].includes(view.type)
        );
        const nextDrawingViews = [...drawingViews];
        pages.forEach((page, index) => {
          if (nextDrawingViews[index]) {
            nextDrawingViews[index] = {
              ...nextDrawingViews[index],
              label: viewNameForPage(
                page.pageNumber,
                nextDrawingViews[index].label
              ),
              planFileId: fileEntry.id,
              imageFileId: null,
              pageNumber: page.pageNumber,
              pdfSnapPoints: [],
              pdfSnapStats: null,
              measurementScale: null
            };
          } else {
            nextDrawingViews.push({
              id: `pdf-${fileEntry.id}-${page.pageNumber}`,
              label: viewNameForPage(page.pageNumber),
              type: "elevation",
              planFileId: fileEntry.id,
              dxfFileId: null,
              pageNumber: page.pageNumber,
              pdfSnapPoints: [],
              pdfSnapStats: null,
              measurementScale: null
            });
          }
        });
        return [...nextDrawingViews, ...specialViews];
      });
      setActiveViewId((current) =>
        ["three", "images", "expose"].includes(current) ? DEFAULT_VIEWS[0].id : current
      );
      showNotice(
        `${pages.length} PDF-Seite${pages.length === 1 ? "" : "n"} als Ansichten importiert.`
      );
    } catch (error) {
      console.error("PDF-Import fehlgeschlagen", error);
      showNotice("PDF konnte nicht importiert werden.", "error");
    } finally {
      setImporting(false);
    }
  };

  const importDxf = async (file) => {
    if (!activeView || ["three", "images", "expose"].includes(activeView.type)) return;
    setImporting(true);
    try {
      const [parsed, fileEntry] = await Promise.all([
        file.text().then(parseDxf),
        uploadProjectAsset(file)
      ]);
      if (!parsed.shapes.length)
        throw new Error("Keine unterstützten DXF-Elemente gefunden");
      setDxfLayers((current) => ({ ...current, [activeView.id]: parsed }));
      setViews((current) =>
        current.map((view) =>
          view.id === activeView.id
            ? { ...view, dxfFileId: fileEntry.id }
            : view
        )
      );
      const filteredCopy = parsed.snapStats?.candidates
        ? ` (${parsed.snapStats.candidates} Linienknoten geprüft)`
        : "";
      showNotice(
        `${parsed.snapPoints.length} Fangpunkte aus DXF erkannt${filteredCopy}.`
      );
    } catch (error) {
      console.error("DXF-Import fehlgeschlagen", error);
      showNotice(
        error.message === "Keine unterstützten DXF-Elemente gefunden"
          ? error.message
          : "DXF konnte nicht importiert werden.",
        "error"
      );
    } finally {
      setImporting(false);
    }
  };

  const uploadPhoto = async (file) => {
    setUploadingPhoto(true);
    try {
      const fileEntry = await uploadProjectAsset(file);
      const url = await getProjectAssetUrl(fileEntry);
      setPhotos((current) => [...current, { ...fileEntry, url }]);
      showNotice("Baustellenfoto wurde dem Projekt hinzugefügt.");
    } catch (error) {
      console.error("Foto-Upload fehlgeschlagen", error);
      showNotice("Foto konnte nicht hochgeladen werden.", "error");
    } finally {
      setUploadingPhoto(false);
    }
  };

  const preparePrintAssets = async ({ viewIds, tolerateMissing = false } = {}) => {
    const drawingViews = views.filter(view => isDocumentView(view) && (!viewIds || viewIds.has(String(view.id))));
    const warnings = [];
    const loadAsset = async (message, load) => {
      try {
        return await load();
      } catch (error) {
        const warning = `${message}: ${error.message}`;
        if (!tolerateMissing) throw new Error(warning, { cause: error });
        warnings.push(warning);
        return null;
      }
    };
    const nextPdfPages = { ...pdfPages };
    const nextDxfLayers = { ...dxfLayers };
    const files = project?.files ?? [];

    const missingPdfIds = [
      ...new Set(
        drawingViews
          .filter(
            (view) =>
              view.planFileId &&
              !nextPdfPages[`${view.planFileId}:${view.pageNumber || 1}`]
          )
          .map((view) => view.planFileId)
      )
    ];
    await Promise.all(
      missingPdfIds.map(fileId => loadAsset("Aufmaßplan", async () => {
        const file = files.find(candidate => candidate.id === fileId);
        if (!file) throw new Error("Verknüpfte PDF-Datei fehlt.");
        const pages = await renderPdfPages(await getProjectAssetBlob(file));
        pages.forEach(page => { nextPdfPages[`${fileId}:${page.pageNumber}`] = page; });
      }))
    );

    await Promise.all(
      drawingViews
        .filter((view) => view.dxfFileId && !nextDxfLayers[view.id])
        .map(view => loadAsset(view.label || "DXF-Ansicht", async () => {
          const file = files.find(candidate => candidate.id === view.dxfFileId);
          if (!file) throw new Error("Verknüpfte DXF-Datei fehlt.");
          nextDxfLayers[view.id] = parseDxf(await (await getProjectAssetBlob(file)).text());
        }))
    );

    const planPages = {};
    await Promise.all(
      drawingViews.map(view => loadAsset(view.label || "Aufmaßansicht", async () => {
        if (view.planFileId) {
          const page = nextPdfPages[`${view.planFileId}:${view.pageNumber || 1}`];
          if (!page?.dataUrl) throw new Error("Verknüpfte PDF-Seite fehlt.");
          planPages[view.id] = page;
          return;
        }
        if (view.imageFileId) {
          const photo = photos.find(candidate => candidate.id === view.imageFileId)
            ?? files.find(candidate => candidate.id === view.imageFileId);
          if (!photo) throw new Error("Verknüpfte Bilddatei fehlt.");
          const dataUrl = exposePlanImages[view.imageFileId]?.dataUrl ?? await blobToDataUrl(await getProjectAssetBlob(photo));
          const dimensions = await imageDimensions(dataUrl);
          planPages[view.id] = { dataUrl, ...dimensions };
        }
      }))
    );
    setPdfPages(nextPdfPages);
    setDxfLayers(nextDxfLayers);
    return { planPages, dxfLayers: nextDxfLayers, warnings };
  };

  const updateMeasurementPrintLayout = (viewId, mode, update) => {
    if (isCompleted) return;
    setViews(current => current.map(view => view.id === viewId ? {
      ...view,
      measurementPrintLayouts: {
        ...view.measurementPrintLayouts,
        [mode]: update(view.measurementPrintLayouts?.[mode] ?? {})
      }
    } : view));
  };

  const printMeasurement = async ({ output, layoutMode, preparedAssets }) => {
    setPrinting(true);
    try {
      const assets = preparedAssets ?? await preparePrintAssets();
      const result = await createMeasurementPrintDocuments({
        jsPDF,
        encodeQr: (value) =>
          QRCode.toDataURL(value, {
            errorCorrectionLevel: "M",
            margin: 1,
            width: 512,
            color: { dark: "#000000", light: "#ffffff" }
          }),
        projectId,
        projectName: project?.title || project?.name || "Projekt",
        views,
        objects,
        planPages: assets.planPages,
        dxfLayers: assets.dxfLayers,
        output,
        layoutMode,
        ...measurementPrintSettings
      });
      if (!project?.localOnly) {
        await axios.post("/api/measurement-ocr/print-runs", {
          projectId,
          layout: result.layout,
          generatedAt: new Date().toISOString()
        });
      }
      const baseName = safePdfName(project?.title || project?.name);
      result.documented?.save(`${baseName}-aufmass-dokumentiert.pdf`);
      result.fieldSheet?.save(`${baseName}-aufmass-formular.pdf`);
      const count = result.layout.pages.length;
      const pagesLabel = `${count} ${count === 1 ? "Seite" : "Seiten"}`;
      showNotice(output === "both"
        ? `Zwei Aufmaß-PDFs mit je ${pagesLabel} erstellt.`
        : `Aufmaß-PDF mit ${pagesLabel} erstellt.`);
    } finally {
      setPrinting(false);
    }
  };

  const printExpose = async (manifest) => {
    if (printingExpose) return;
    setPrintingExpose(true);
    try {
      const usage = getDocumentAssetUsage(manifest);
      const [assets, materialResponse, cncSettings] = await Promise.all([
        preparePrintAssets({ viewIds: usage.views, tolerateMissing: true }),
        axios.get("/api/materials/get").catch(() => ({ data: { materials: [] } })),
        getGlobalFile({
          file: "settings-cnc.json",
          loadFromServer: { download: downloadFile, path: "/api/settings/cnc" }
        }).catch(() => null)
      ]);
      const customImageAssets = (await Promise.all(photos.filter(photo => usage.images.has(String(photo.id))).map(async photo => {
        try {
          return { id: photo.id, name: photo.fileName, blob: await getProjectAssetBlob(photo) };
        } catch (error) {
          console.warn(`${photo.fileName || "Projektbild"} konnte nicht geladen werden`, error);
          return null;
        }
      }))).filter(Boolean);
      const viewAssets = buildMeasurementDocumentAssets({
        views, objects, planPages: assets.planPages, dxfLayers: assets.dxfLayers,
        labelOffset: companySettings.userInterface?.measurementLabelOffsetY ?? -30
      }).filter(view => usage.views.has(String(view.id)));
      const result = await createProjectPDF({
        createDocument: () => new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" }),
        project,
        customer: project?.customer ?? documentCustomer ?? project?.customerSummary,
        images: customImageAssets,
        customImageAssets,
        viewAssets,
        cabinets,
        partsList,
        nesting,
        materials: materialResponse.data?.materials ?? [],
        cncConfig: cncSettings?.cncDefault ?? cncSettings ?? undefined,
        expose,
        companySettings,
        appendPartsList: appendPartsListPDF,
        manifest
      });
      result.warnings.unshift(...assets.warnings);
      showNotice(result.warnings.length
        ? `Exposé erstellt. ${result.warnings.length} Inhalt${result.warnings.length === 1 ? "" : "e"} konnte${result.warnings.length === 1 ? "" : "n"} nicht eingebettet werden.`
        : "Das druckbare Exposé wurde erstellt.");
      return result;
    } catch (error) {
      console.error("Exposé-PDF konnte nicht erstellt werden", error);
      showNotice(error.message || "Exposé-PDF konnte nicht erstellt werden.", "error");
      throw error;
    } finally {
      setPrintingExpose(false);
    }
  };

  const reloadAppliedMeasurements = async () => {
    await invalidateProjectFileCache({ projectId, file: "aufmas.json" });
    const saved = await getProjectFile({
      projectId,
      file: "aufmas.json",
      loadFromServer: {
        download: downloadFile,
        path: `/api/projects/generated/${projectId}/aufmas`
      }
    });
    if (!saved) return;
    const loadedObjects = Array.isArray(saved.objects) ? saved.objects : [];
    const loadedViews = ensureWorkspaceViews(saved.views, loadedObjects);
    const loadedVariables = Array.isArray(saved.variables) ? saved.variables : [];
    const loadedTodos = Array.isArray(saved.todos) ? saved.todos : DEFAULT_TODOS;
    const loadedExposes = normalizeExposeVariants(saved.exposes, saved.expose);
    editor.reset({
      views: loadedViews,
      objects: loadedObjects,
      variables: loadedVariables,
      todos: loadedTodos,
      exposes: loadedExposes
    });
    setIsCompleted(Boolean(saved.completed));
    recordSavedPayload(JSON.stringify({
      version: 1,
      views: loadedViews,
      objects: loadedObjects,
      variables: loadedVariables,
      todos: loadedTodos,
      expose: loadedExposes.default,
      exposes: loadedExposes,
      completed: Boolean(saved.completed)
    }));
    showNotice("Die bestätigten OCR-Maße wurden als gemessen übernommen.");
  };

  const createViewFromPhoto = (photo, pendingView = pendingImageView) => {
    if (isCompleted || !photo?.id) return;
    const label = String(pendingView?.label || "").trim();
    if (!label) return;
    const viewId = pendingView?.id || createWorkspaceId("image");
    const imageView = {
      id: viewId,
      label,
      type: "elevation",
      imageFileId: photo.id,
      planFileId: null,
      dxfFileId: null,
      pageNumber: 1,
      pdfSnapPoints: [],
      pdfSnapStats: null,
      measurementScale: null
    };

    setViews((current) => {
      const firstSpecialView = current.findIndex((view) =>
        ["three", "images", "expose"].includes(view.type)
      );
      if (firstSpecialView < 0) return [...current, imageView];
      return [
        ...current.slice(0, firstSpecialView),
        imageView,
        ...current.slice(firstSpecialView)
      ];
    });
    setActiveViewId(viewId);
    setPendingImageView(null);
    setSelectedId(null);
    setActiveTool("measurement");
    showNotice(`„${label}“ wurde als neue Ansicht hinzugefügt.`);
  };

  const imagesViewId = () => views.find((view) => view.type === "images")?.id ?? "images";

  const createWorkspaceView = ({ name, type, content }) => {
    const label = String(name || "").trim();
    if (!label || isCompleted) return;
    setViewCreatorOpen(false);
    if (type === "expose") {
      const exposeId = createWorkspaceId("expose");
      const viewId = createWorkspaceId("expose-view");
      const initialExpose = content === "empty"
        ? normalizeExpose({ ...DEFAULT_EXPOSE, sections: {
            perspectives: false,
            measurement: false,
            cabinets: false,
            partsList: false,
            cnc: false,
            nesting: false
          } })
        : normalizeExpose(DEFAULT_EXPOSE);
      setExposes((current) => ({ ...current, [exposeId]: initialExpose }));
      setViews((current) => [...current, { id: viewId, label, type: "expose", exposeId }]);
      setActiveViewId(viewId);
      setActiveTool(null);
      showNotice(`„${label}“ wurde als weiteres Exposé angelegt.`);
      return;
    }

    setPendingImageView({ id: createWorkspaceId("image"), label, type: "elevation" });
    setActiveViewId(imagesViewId());
    setActiveTool(null);
    showNotice("Wähle jetzt das Bild für die neue bemaßte Front aus.");
  };

  const requestExposeImage = (target) => {
    if (isCompleted || !target?.pageId || !target?.blockId) return;
    setExposeImageTarget({
      ...target,
      exposeId: activeExposeId,
      profileId: activePrintProfile,
      returnViewId: activeView?.id
    });
    setExposeReturnFocus({ pageId: target.pageId, blockId: target.blockId });
    setActiveViewId(imagesViewId());
    setActiveTool(null);
  };

  const cancelExposeImageSelection = () => {
    const returnViewId = exposeImageTarget?.returnViewId;
    setExposeImageTarget(null);
    if (returnViewId) setActiveViewId(returnViewId);
    setActiveTool(null);
  };

  const cancelImageSelection = () => {
    if (exposeImageTarget) {
      cancelExposeImageSelection();
      return;
    }
    setPendingImageView(null);
  };

  const selectImage = (photo) => {
    if (pendingImageView) {
      createViewFromPhoto(photo, pendingImageView);
      return;
    }
    selectExposeImage(photo);
  };

  const selectExposeImage = (photo) => {
    if (!exposeImageTarget || !photo?.id) return;
    const target = exposeImageTarget;
    setExposes((currentVariants) => {
      const targetExposeId = String(target.exposeId || "default");
      const document = currentVariants[targetExposeId] ?? currentVariants.default;
      const profileId = target.profileId ?? getExposeProfileId(document);
      const current = getExposeProfile(document, profileId);
      let next;
      if (target.kind === "custom") {
        const pageBlocks = Array.isArray(current.customBlocks[target.pageId])
          ? current.customBlocks[target.pageId]
          : [];
        next = {
          ...current,
          customBlocks: {
            ...current.customBlocks,
            [target.pageId]: pageBlocks.map((block) => block.id === target.blockId
              ? { ...block, imageId: String(photo.id) }
              : block)
          }
        };
      } else {
        const key = getDocumentVisualSourceKey(target.pageId, target.blockId);
        const viewOverrides = { ...current.viewOverrides };
        delete viewOverrides[key];
        next = {
          ...current,
          viewOverrides,
          imageOverrides: { ...current.imageOverrides, [key]: String(photo.id) }
        };
      }
      return {
        ...currentVariants,
        [targetExposeId]: saveExposeProfile(document, profileId, next)
      };
    });
    setExposeReturnFocus({ pageId: target.pageId, blockId: target.blockId });
    setExposeImageTarget(null);
    setActiveViewId(target.returnViewId || views.find((view) => view.type === "expose")?.id || "expose");
    setActiveTool(null);
    showNotice("Das Projektbild wurde in das Exposé eingesetzt.");
  };

  const createObject = (object) => {
    if (isCompleted) return;
    setObjects((current) => [...current, object]);
    setSelectedId(object.id);
  };

  const openCabinetEditor = (cabinetId) => {
    setAufmasWorkspaceCache(projectId, {
      project,
      views,
      objects,
      variables,
      todos,
      expose: exposes.default,
      exposes,
      activeViewId,
      selectedId,
      activeTool,
      display,
      pdfPages,
      dxfLayers,
      photos,
      cabinets,
      partsList,
      nesting,
      isCompleted,
      saveStatus: "local"
    });
    void saveMeasurement().then(result => {
      const current = getAufmasWorkspaceCache(projectId);
      if (!current) return;
      const status = result ?? saveStatus;
      setAufmasWorkspaceCache(projectId, { ...current, saveStatus: status });
      window.dispatchEvent(new CustomEvent("aufmas-workspace-save-status", {
        detail: { projectId, status }
      }));
    });
    navigate(
      `/Projects/Cabinet/${projectId}?cabinet=${encodeURIComponent(cabinetId)}`,
      {
        state: { returnTo: `/Projects/Aufmas/${projectId}` }
      }
    );
  };

  const changeView = (viewId) => {
    setActiveViewId(viewId);
    setSelectedId(null);
    const view = views.find((item) => item.id === viewId);
    setActiveTool(
      isCompleted || ["three", "images", "expose"].includes(view?.type)
        ? null
        : "measurement"
    );
  };

  const toggleCompleted = () => {
    setIsCompleted((current) => {
      const next = !current;
      setActiveTool(
        next || ["three", "images", "expose"].includes(activeView?.type)
          ? null
          : "measurement"
      );
      showNotice(
        next
          ? "Aufmaß abgeschlossen. Die Daten sind jetzt schreibgeschützt."
          : "Bearbeitungsmodus aktiviert."
      );
      return next;
    });
  };

  const exposeActive = activeView?.type === "expose";
  const hideExposeBars = tabletPanels.compact && !openExpose && exposeActive && exposeFocus;
  const exposeView = (
    <ExposeView
      key={`${activeExposeId}:${activePrintProfile}`}
      value={expose}
      profileId={activePrintProfile}
      onProfileChange={setPrintProfile}
      onProfileReset={openExpose ? undefined : restorePrintProfile}
      onChange={setExpose}
      project={project && { ...project, customer: project.customer ?? documentCustomer ?? project.customerSummary }}
      photos={photos}
      views={views}
      planPages={exposePlanPages}
      objects={objects}
      dxfLayers={dxfLayers}
      cabinets={cabinets}
      partsList={partsList}
      partsListPdfPages={partsListPdfPages}
      nesting={nesting}
      materials={materials}
      companySettings={companySettings}
      readOnly={exposeReadOnly}
      hideToolbar={hideExposeBars}
      saveStatus={openExpose ? null : saveStatus}
      onPrint={printExpose}
      printing={printingExpose}
      onRequestImage={requestExposeImage}
      focusPageId={exposeReturnFocus?.pageId ?? null}
      focusBlockId={exposeReturnFocus?.blockId ?? null}
      lineLockThresholdCm={
        companySettings.userInterface?.lineLockThresholdCm ?? 5
      }
      measurementLabelOffsetY={
        companySettings.userInterface?.measurementLabelOffsetY ?? -30
      }
      cacheKey={`${projectId}:${activeExposeId}:${activePrintProfile}`}
    />
  );

  if (openExpose && !loading) {
    return (
      <div className="flex h-dvh overflow-hidden bg-gray-900 text-white">
        <SideBar selected={2} />
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="shrink-0 border-b border-gray-700"><ProjectBar selected={1} /></div>
          <div className="shrink-0 px-4 py-3">
            <PageHeader title="Exposé & Druckprofile" description={project?.title}
              backTo={`/Projects/${projectId}`} backLabel="Projektübersicht"
              actions={<Link className="ui-button" to={`/Projects/Aufmas/${projectId}`}>Zum Aufmaß-Editor</Link>} />
          </div>
          {!project ? <p role="alert" className="ui-alert mx-4">Das Projekt konnte nicht geladen werden.</p>
            : !documentSourcesReady ? <p role="status" className="px-4 text-sm text-gray-400">Druckdaten werden geladen …</p>
              : <div className="min-h-0 flex-1">{exposeView}</div>}
        </main>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="measurement-page flex h-dvh bg-[#10171e] text-white">
        <SideBar selected={2} />
        <main className="flex min-w-0 flex-1 flex-col">
          <ProjectBar selected={1} />
          <div className="flex flex-1 items-center justify-center text-sm text-[#8193a0]">
            Aufmaß wird vorbereitet …
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="measurement-page flex h-dvh w-full overflow-hidden bg-[#10171e] text-white">
      <SideBar selected={2} />

      <main ref={editorRef} {...editor.captureProps} className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="z-20 shrink-0 border-b border-[#2a3741] bg-[#172029]">
          <ProjectBar selected={1} />
        </div>
        {!hideExposeBars && <header data-tour="project-measurement-status" className="flex h-11 shrink-0 items-center justify-between border-b border-[#2a3741] bg-[#121a21] px-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#728492]">
              Aufmaß
            </span>
            <span className="h-4 w-px bg-[#33424c]" />
            <span className="truncate text-xs font-medium text-[#b7c4cd]">
              {project?.title || project?.name || "Projekt"}
            </span>
          </div>
          <div className="flex items-center gap-3">
            {!isCompleted && <>
              <button type="button" title="Strg+Z" disabled={!editor.canUndo} onClick={() => restore("undo")} className="rounded border border-[#405769] px-2 py-1 text-[11px] disabled:opacity-40">Rückgängig</button>
              <button type="button" title="Strg+Y" disabled={!editor.canRedo} onClick={() => restore("redo")} className="rounded border border-[#405769] px-2 py-1 text-[11px] disabled:opacity-40">Wiederholen</button>
              <button type="button" title="Strg+S" disabled={!dirty || saveStatus === "saving"} onClick={saveMeasurement} className="rounded border border-[#405769] px-2 py-1 text-[11px] disabled:opacity-40">Speichern</button>
            </>}
            <button
              type="button"
              onClick={() => setReviewOpen(true)}
              className="inline-flex items-center gap-2 rounded-md border border-[#405769] bg-[#1b2b36] px-3 py-1.5 text-[11px] font-semibold text-[#bcd8e9] hover:bg-[#253d4d]"
            >
              <AufmasIcon name="measure" className="size-3.5" /> OCR prüfen
              {measurementScans.filter((scan) => scan.status === "review").length > 0 && (
                <span className="flex size-4 items-center justify-center rounded-full bg-[#b06f2d] text-[9px] text-white">
                  {measurementScans.filter((scan) => scan.status === "review").length}
                </span>
              )}
            </button>
            <div className="flex items-center gap-2 text-[10px] text-[#778a98]">
              <span
                className={`size-1.5 rounded-full ${saveStatus === "error" ? "bg-[#dc6f67]" : saveStatus === "saving" ? "bg-[#dba45d]" : "bg-[#5eb08f]"}`}
              />
              {saveStatus === "saving"
                ? "Wird gespeichert …"
                : saveStatus === "local"
                  ? "Lokal gespeichert"
                  : saveStatus === "error"
                    ? "Speichern fehlgeschlagen"
                    : dirty ? "Ungespeicherte Änderungen" : "Gespeichert"}
            </div>
            <button
              type="button"
              onClick={toggleCompleted}
              className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-[11px] font-semibold transition ${isCompleted ? "border-[#4d7188] bg-[#213746] text-[#cce5f4] hover:bg-[#29495d]" : "border-[#47745f] bg-[#20382e] text-[#bfe3d2] hover:bg-[#29493b]"}`}
            >
              <AufmasIcon
                name={isCompleted ? "edit" : "check"}
                className="size-3.5"
              />
              {isCompleted ? "Bearbeiten" : "Aufmaß abschließen"}
            </button>
          </div>
        </header>}

        <TabletPanelButtons panels={tabletPanels} items={exposeActive ? [["bottom", "Ansichten"]] :
          [["left", isCompleted ? "Objekte" : "Werkzeuge"], ["right", "Eigenschaften"], ["bottom", "Ansichten"]]}>
          {exposeActive && <button type="button" className="ui-button" aria-pressed={hideExposeBars}
            onClick={() => {
              if (!exposeFocus) tabletPanels.setActive(null);
              setExposeFocus(!exposeFocus);
            }}>Vorschau</button>}
        </TabletPanelButtons>
        <div data-tablet-layout={tabletPanels.compact || undefined}
          className={`tablet-editor-stage aufmas-shell grid min-h-0 flex-1 ${activeView?.type === "expose" ? "aufmas-shell--wide" : ""} ${viewsCollapsed ? "aufmas-shell--views-collapsed" : ""}`}>
          <TabletEditorPanel panels={tabletPanels} name="left">
          {activeView?.type !== "expose" && (isCompleted ? (
            <ObjectOverviewPanel
              activeView={activeView}
              objects={activeListedObjects}
              selectedId={selectedId}
              onSelect={setSelectedId}
            />
          ) : (
            <ToolPanel
              activeTool={activeTool}
              onToolChange={setActiveTool}
              display={display}
              onDisplayChange={setDisplay}
              activeView={activeView}
              objectCount={activeListedObjects.length}
            />
          ))}
          </TabletEditorPanel>
          <section data-tour="project-measurement-canvas" className="min-h-0 min-w-0">
            {activeView?.type === "three" ? (
              <AufmasThreeView files={project?.files ?? []} />
            ) : activeView?.type === "images" ? (
              <ImagesView
                photos={photos}
                onUpload={uploadPhoto}
                uploading={uploadingPhoto}
                readOnly={isCompleted}
                selectionMode={Boolean(exposeImageTarget || pendingImageView)}
                selectionTitle={pendingImageView ? `Bild für „${pendingImageView.label}“ auswählen` : "Bild für das Exposé auswählen"}
                onSelectPhoto={selectImage}
                onCancelSelection={cancelImageSelection}
              />
            ) : activeView?.type === "expose" ? (
              exposeView
            ) : (
              <AufmasEditor
                view={activeView}
                objects={activeObjects}
                selectedId={selectedId}
                onSelect={setSelectedId}
                activeTool={isCompleted ? null : activeTool}
                onCreate={createObject}
                display={display}
                dxf={activeDxf}
                planPage={activePlanPage}
                onImportPdf={importPdf}
                onImportDxf={importDxf}
                onPrint={() => setPrintDialogOpen(true)}
                onUpdateView={(patch) =>
                  setViews((current) =>
                    current.map((view) =>
                      view.id === activeView.id ? { ...view, ...patch } : view
                    )
                  )
                }
                importing={importing}
                printing={printing}
                readOnly={isCompleted}
                showTips={companySettings.userInterface?.showTips !== false}
                lineLockThresholdCm={
                  companySettings.userInterface?.lineLockThresholdCm ?? 5
                }
                measurementLabelSizePercent={
                  companySettings.userInterface?.measurementLabelSizePercent ??
                  100
                }
                measurementLabelOffsetY={
                  companySettings.userInterface?.measurementLabelOffsetY ?? -30
                }
              />
            )}
          </section>
          <TabletEditorPanel panels={tabletPanels} name="right">
          {activeView?.type !== "expose" && <div data-tour="project-measurement-properties" className="aufmas-right-sidebar grid min-h-0 border-l border-[#2a3741] bg-[#172029]">
            <PropertiesPanel
              selected={selected}
              objects={activeListedObjects}
              cabinets={cabinets}
              onSelect={setSelectedId}
              onUpdate={(id, patch) =>
                setObjects((current) =>
                  current.map((object) =>
                    object.id === id ? { ...object, ...patch } : object
                  )
                )
              }
              onDelete={(id) => {
                setObjects((current) =>
                  current.filter((object) => object.id !== id)
                );
                setSelectedId(null);
              }}
              onOpenCabinet={openCabinetEditor}
              onPhotoUpload={uploadPhoto}
              uploadingPhoto={uploadingPhoto}
              readOnly={isCompleted}
            />
            <div className="min-h-0 border-t border-[#2a3741]">
              <ProgressPanel
                objects={listedObjects}
                todos={todos}
                onTodosChange={setTodos}
                readOnly={isCompleted}
              />
            </div>
          </div>}
          </TabletEditorPanel>
          <TabletEditorPanel panels={tabletPanels} name="bottom">
          <div data-tour="project-measurement-views" className="aufmas-views min-h-0 border-t border-[#2a3741]">
            <ViewStrip
              views={views}
              activeViewId={activeViewId}
              onViewChange={changeView}
              objects={listedObjects}
              photos={photos}
              onAddView={isCompleted ? null : () => setViewCreatorOpen(true)}
              collapsed={tabletPanels.compact ? false : viewsCollapsed}
              onToggleCollapsed={tabletPanels.compact ? () => tabletPanels.setActive(null) : () => setViewsCollapsed((current) => !current)}
            />
          </div>
          </TabletEditorPanel>
        </div>
        {printDialogOpen && (
          <MeasurementPrintDialog
            views={views}
            objects={objects}
            activeViewId={activeViewId}
            projectName={project?.title || project?.name}
            printSettings={measurementPrintSettings}
            layoutMode={measurementPrintLayout}
            onLayoutModeChange={setMeasurementPrintLayout}
            output={measurementPrintOutput}
            onOutputChange={setMeasurementPrintOutput}
            readOnly={isCompleted}
            printing={printing}
            onPrepare={preparePrintAssets}
            onChange={updateMeasurementPrintLayout}
            onPrint={printMeasurement}
            onClose={() => setPrintDialogOpen(false)}
          />
        )}
      </main>

      {viewCreatorOpen && (
        <NewViewModal onClose={() => setViewCreatorOpen(false)} onCreate={createWorkspaceView} />
      )}

      {notice && (
        <div
          className={`fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-lg border px-4 py-3 text-xs shadow-2xl ${notice.type === "error" ? "border-[#70413f] bg-[#2d1c1d] text-[#f0aaa6]" : "border-[#3c5d70] bg-[#172a35] text-[#c4dfef]"}`}
          role="status"
        >
          <AufmasIcon
            name={notice.type === "error" ? "warning" : "check"}
            className="size-4"
          />{" "}
          {notice.message}
        </div>
      )}
      {reviewOpen && (
        <MeasurementReviewDialog
          scans={measurementScans}
          onClose={() => setReviewOpen(false)}
          onRefresh={loadMeasurementScans}
          onApplied={reloadAppliedMeasurements}
          canApply={saveStatus === "saved"}
        />
      )}
    </div>
  );
}
