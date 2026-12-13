import axios from "axios";
import { useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { reconcilePartList } from "@Engine/cabinet/projectSave.js";
import { normalizePartIds, visiblePartList } from "@Engine/shared/part-list.js";
import SideBar from "../../../shared/components/sideBar.jsx";
import ProjectBar from "../../../shared/components/projectBar.jsx";
import { useEditorCommands } from "../../../shared/workspace/editor-commands.js";
import { useDeviceLayout } from "../../../shared/workspace/device-layout.js";
import { useEditorHistory, useUnsavedEditorWarning } from "../../../shared/workspace/editor-history.js";
import { getProjectRecord, updateLocalProjectRecord } from "../../../shared/projects/project-records.js";
import { createPartsListPDF } from "./createPDF.js";
import PartListEditor from "./PartListEditor.jsx";
import { generateProjectParts, readProjectDocument, saveProjectPartList } from "./projectPartList.js";
import { usePartListMaterials } from "./usePartListMaterials.js";

export default function PartListPage() {
    const { projectId } = useParams();
    return <ProjectPartList key={projectId} projectId={projectId} />;
}

function ProjectPartList({ projectId }) {
    const [query] = useSearchParams();
    const notesOnly = useDeviceLayout() === "phone" && query.get("ansicht") === "notizen";
    const [project, setProject] = useState(null);
    const [loaded, setLoaded] = useState(false);
    const [loadError, setLoadError] = useState("");
    const [busy, setBusy] = useState("");
    const [status, setStatus] = useState(null);
    const [conflicts, setConflicts] = useState([]);
    const catalog = usePartListMaterials();
    const editor = useEditorHistory({ parts: [], notes: "" });
    const { parts, notes } = editor.history.present;
    const { reset } = editor;
    const [saved, setSaved] = useState({ parts: null, notes: "", document: null });
    const dirty = project && (parts !== saved.parts || notes !== saved.notes);
    const editorRef = useRef(null);
    const pending = useRef(false);

    useUnsavedEditorWarning(dirty || Boolean(busy), { guardHistory: true });

    useEffect(() => {
        let active = true;
        Promise.allSettled([getProjectRecord(projectId), readProjectDocument(projectId, "list")]).then(([recordResult, listResult]) => {
            if (!active) return;
            const record = recordResult.value;
            if (!record) {
                setLoadError(recordResult.reason?.message || "Projekt nicht gefunden.");
                return;
            }
            const document = listResult.value ?? null;
            const initial = { parts: normalizePartIds(document ?? []), notes: record.internalNotes ?? "" };
            setProject(record);
            setSaved({ ...initial, document });
            reset(initial);
            if (listResult.status === "fulfilled") setLoaded(true);
            else setLoadError(listResult.reason?.message || "Die Teileliste konnte nicht geladen werden.");
        });
        return () => { active = false; };
    }, [projectId, reset]);

    async function persist({ nextParts = parts, saveNotes = false, update = false, action = "save" } = {}) {
        if (!project || pending.current || (!loaded && (update || nextParts !== saved.parts))) return;
        pending.current = true;
        setBusy(action);
        setStatus(null);
        try {
            let updateConflicts;
            if (update) {
                const generated = await generateProjectParts(project, catalog);
                if (!generated) {
                    setStatus({ text: "Für dieses Projekt sind keine Cabinet- oder CAD-Daten vorhanden." });
                    return;
                }
                const result = reconcilePartList(generated, nextParts);
                nextParts = result.parts;
                updateConflicts = result.conflicts;
            }

            let result;
            if (nextParts !== saved.parts || update) {
                result = await saveProjectPartList(projectId, nextParts, saved.document);
                if (updateConflicts) setConflicts(updateConflicts);
                setSaved(previous => ({ ...previous, parts: nextParts, document: nextParts }));
                if (nextParts !== parts) editor.commit(current => ({ ...current, parts: nextParts }));
            }

            if (saveNotes && (notes !== saved.notes || action === "notes")) {
                if (project.localOnly) await updateLocalProjectRecord(projectId, { internalNotes: notes });
                else await axios.put(`/api/projects/update/${projectId}`, { internalNotes: notes });
                setSaved(previous => ({ ...previous, notes }));
            }
            setStatus({ text: update ? "Teileliste aktualisiert" : action === "notes" || !result ? "Notizen gespeichert" :
                result.status === "local" ? "Teileliste lokal gespeichert" : "Teileliste gespeichert" });
        } catch (error) {
            setStatus({ error: true, text: error.response?.data?.message || error.message || "Speichern fehlgeschlagen." });
            if (action === "position") throw error;
        } finally {
            pending.current = false;
            setBusy("");
        }
    }

    useEditorCommands({
        scopeRef: editorRef,
        page: true,
        save: project ? () => persist({ saveNotes: true }) : undefined,
        isSaving: Boolean(busy),
        undo: editor.undo, redo: editor.redo,
        canUndo: !busy && editor.canUndo, canRedo: !busy && editor.canRedo
    });

    return <div className="flex h-screen overflow-hidden overscroll-none bg-gray-900 text-white">
        <SideBar selected={2} />
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <div className="z-20 border-b border-gray-700 bg-gray-900"><ProjectBar selected={3} /></div>
            <div ref={editorRef} {...editor.captureProps}
                className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto p-3 sm:p-5 xl:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)] xl:p-8">
                {!notesOnly && (loaded ? <PartListEditor parts={parts} {...catalog} focusedPid={query.get("pid")} busy={Boolean(busy)}
                    onChange={nextParts => persist({ nextParts, action: "position" })} />
                    : <section data-tour="project-parts-list" aria-label="Teileliste">
                        <p role={loadError ? "alert" : "status"}>{loadError || "Teileliste wird geladen …"}</p>
                    </section>)}
                <aside data-tour="project-parts-sidebar" className="min-w-0 space-y-3">
                    {!notesOnly && <div data-tour="project-parts-actions" className="flex flex-wrap gap-2">
                        <button type="button" className="ui-button" disabled={!loaded || !visiblePartList(parts).length}
                            onClick={() => createPartsListPDF(visiblePartList(parts))}>PDF</button>
                        <button type="button" className="ui-button" disabled={!loaded || Boolean(busy)}
                            title="Teileliste aus Cabinet oder CAD aktualisieren"
                            onClick={() => persist({ update: true, saveNotes: true, action: "update" })}>{busy === "update" ? "Update …" : "Update"}</button>
                        <button type="button" className="ui-button" disabled={!loaded || Boolean(busy) || !editor.canUndo}
                            onClick={editor.undo}>Rückgängig</button>
                        <button type="button" className="ui-button" disabled={!loaded || Boolean(busy) || !editor.canRedo}
                            onClick={editor.redo}>Wiederholen</button>
                    </div>}
                    {notesOnly && loadError && !project && <p role="alert" className="ui-alert">{loadError}</p>}
                    {conflicts.length > 0 && <section role="status" className="rounded-lg border border-amber-700 p-3 text-sm text-amber-200">
                        <h2 className="font-semibold">Manuelle Werte beim Update beibehalten</h2>
                        <ul className="ml-4 mt-2 list-disc">
                            {conflicts.map(({ name, missing }, index) => <li key={index}>
                                {name} · {missing ? "Quelle nicht mehr eindeutig vorhanden" : "Quelldaten geändert"}
                            </li>)}
                        </ul>
                    </section>}
                    <h2 className="text-lg font-semibold">Notizen</h2>
                    <textarea aria-label="Notizen" value={notes} disabled={!project || Boolean(busy)}
                        onChange={event => {
                            const value = event.target.value;
                            editor.commit(current => ({ ...current, notes: value }));
                        }}
                        placeholder="Notizen zur Teileliste …"
                        className="min-h-64 w-full resize-y rounded-lg border border-gray-700 bg-gray-800 p-4 text-gray-100 outline-none focus:border-blue-500" />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span role={status?.error ? "alert" : "status"} className="text-sm text-gray-300">
                            {status?.error ? status.text : dirty ? "Ungespeicherte Änderungen" : status?.text}
                        </span>
                        <button type="button" className="ui-button" disabled={!project || Boolean(busy)} title="Strg+S"
                            onClick={() => persist({ saveNotes: true, action: "notes" })}>
                            {busy === "notes" ? "Speichert …" : parts !== saved.parts ? "Änderungen speichern" : "Notizen speichern"}
                        </button>
                    </div>
                </aside>
            </div>
        </main>
    </div>;
}
