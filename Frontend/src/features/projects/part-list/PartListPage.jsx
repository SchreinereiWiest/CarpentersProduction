import { useEditorCommands } from "../../../shared/workspace/editor-commands.js";
import { useEditorHistory, useUnsavedEditorWarning } from "../../../shared/workspace/editor-history.js";
import { useCallback, useRef, useState } from 'react'
import SideBar from '../../../shared/components/sideBar.jsx';
import axios from 'axios';
import { useNavigate, useSearchParams } from 'react-router';
import { useParams } from 'react-router';
import { useEffect } from "react";
import ProjectBar from '../../../shared/components/projectBar.jsx';
import { loadCadFile } from '../measurement/import/cadLoader.js';
import { processContent } from './listProcess.js';
import { createPartsListPDF } from './createPDF.js';
import PlateEdgeIcon from "./PlateEdgeIcon.jsx";
import PartEditDialog from "./PartEditDialog.jsx";
import {getProjectFile, uploadProjectFile} from "../../../shared/cache/project-cache.js";
import {downloadFile, uploadJSONFile} from "../../../shared/api/file-api.js";
import {
    getProjectRecord,
    updateLocalProjectRecord
} from "../../../shared/projects/project-records.js";

function PartRow({ part, onEdit, highlighted }) {
    return (
        <tr onDoubleClick={onEdit} aria-current={highlighted || undefined} id={highlighted ? "partlist-focused-part" : undefined}
            className={`cursor-pointer touch-manipulation border-b border-gray-700/70 transition hover:bg-gray-700/60 ${highlighted ? "bg-blue-950 ring-1 ring-blue-400" : ""}`}>
            <td data-label="Bauteil" className="break-words px-3 py-2.5">
                <button
                    type="button"
                    title="Doppelklick zum Bearbeiten"
                    aria-label={`${part.Objektname || "Bauteil"} bearbeiten`}
                    aria-haspopup="dialog"
                    onClick={event => { if (event.detail === 0) onEdit(); }}
                    className="break-words text-left hover:underline focus-visible:underline"
                >
                    {part.Objektname}
                    {part.Herkunftsobjekt && (
                        <span className="ml-2 text-sm text-gray-400">({part.Herkunftsobjekt})</span>
                    )}
                </button>
            </td>
            <td data-label="Material" className="break-words px-3 text-gray-300">{part.MID || "–"}</td>
            <td data-label="L" className="text-center tabular-nums">{part.L}</td>
            <td data-label="B" className="text-center tabular-nums">{part.B}</td>
            <td data-label="T" className="text-center tabular-nums">{part.T}</td>
            <td data-label="Menge" className="text-center tabular-nums">{part.Anzahl}</td>
            <td data-label="Kanten" className="py-2 text-center">
                <PlateEdgeIcon part={part} />
            </td>
        </tr>
    );
}

function ListMaterial() {
    const { projectId } = useParams();
    return <ProjectPartList key={projectId} projectId={projectId} />;
}

function ProjectPartList({ projectId }) {
    const navigate = useNavigate();
    const [query] = useSearchParams();
    const focusedPid = query.get("pid");

    const [project, setProject] = useState(null);
    const editor = useEditorHistory("");
    const notes = editor.history.present;
    const setNotes = editor.commit;
    const editorRef = useRef(null);
    const savePending = useRef(false);
    const [savingNotes, setSavingNotes] = useState(false);
    const [savedNotes, setSavedNotes] = useState("");
    const [noteMessage, setNoteMessage] = useState(null);
    const dirty = Boolean(project && notes !== savedNotes);
    useUnsavedEditorWarning(dirty);

    const [processedContent, setProcessedContent] = useState();
    const [partEditor, setPartEditor] = useState(null);

    const [updating, setUpdating] = useState(false);

    // Projektdaten und gespeicherte Notiz laden.
    useEffect(() => {
        const fetchProject = async () => {
        const loadedProject = await getProjectRecord(projectId);
        setProject(loadedProject);
        editor.reset(loadedProject.internalNotes ?? "");
        setSavedNotes(loadedProject.internalNotes ?? "");
  
    };

    fetchProject();
    }, [projectId]);


    const UploadData = useCallback(async () => {
        // Datei existiert nicht

        const cadFiles = project?.files?.filter(file =>
            file.fileName?.startsWith("Planung.json") ||
            file.mimeType?.startsWith("model/gltf-binary")
        ) ?? [];

        const load = async () => {

            const jsonFile = cadFiles.find(file =>
                file.fileName
                    .toLowerCase()
                    .endsWith(".json")
                );

                if (!jsonFile) return;

                const result = await loadCadFile(jsonFile);
                return result;
                
            };
        
                

                const contentData = await load();

                if(!contentData) return;
                
                const generatedData = processContent(contentData);
                setProcessedContent(generatedData);
                
                if (!generatedData) return;

                const response = await uploadProjectFile({
                
                            projectId,
                
                            file: "list.json",
                
                            data: generatedData,
                            
                            uploadFunction: {upload: uploadJSONFile, path:`/api/projects/generated/${projectId}/list`}
                        });

                return response?.data ?? generatedData;


    }, [project, projectId]);

    async function saveNotes() {
        if (project.localOnly) {
            await updateLocalProjectRecord(projectId, { internalNotes: notes });
        } else {
            await axios.put(`/api/projects/update/${projectId}`, { internalNotes: notes });
        }
        setSavedNotes(notes);
    }

    async function persistNotes({ updateList = false } = {}) {
        if (!project || savePending.current) return;
        savePending.current = true;
        if (updateList) setUpdating(true);
        else setSavingNotes(true);
        setNoteMessage(null);

        try {
            await saveNotes();
            if (updateList) await UploadData();
            setNoteMessage({ text: "Notizen gespeichert" });
        } catch (error) {
            console.error("Teileliste konnte nicht gespeichert werden", error);
            setNoteMessage({ error: true, text: error.response?.data?.message || "Speichern fehlgeschlagen" });
        } finally {
            savePending.current = false;
            setSavingNotes(false);
            setUpdating(false);
        }
    }

    const saveOnlyNotes = () => persistNotes();
    useEditorCommands({
        scopeRef: editorRef,
        save: project ? saveOnlyNotes : undefined,
        isSaving: updating || savingNotes,
        undo: editor.undo,
        redo: editor.redo,
        canUndo: editor.canUndo,
        canRedo: editor.canRedo
    });

    async function persistPart(nextPart) {
        const { root, part } = partEditor;
        const rootIndex = processedContent.indexOf(root);
        const partIndex = root === part ? -1 : (root.Children ?? []).indexOf(part);
        if (rootIndex === -1 || (root !== part && partIndex === -1)) {
            throw new Error("Die Teileliste wurde geändert. Öffne das Bauteil erneut.");
        }

        const nextContent = [...processedContent];
        if (root === part) {
            nextContent.splice(rootIndex, 1, ...(nextPart ? [nextPart] : []));
        } else {
            const children = [...root.Children];
            children.splice(partIndex, 1, ...(nextPart ? [nextPart] : []));
            nextContent[rootIndex] = { ...root, Children: children };
        }
        await uploadProjectFile({
            projectId,
            file: "list.json",
            data: nextContent,
            uploadFunction: { upload: uploadJSONFile, path: `/api/projects/generated/${projectId}/list` }
        });
        setProcessedContent(nextContent);
    }

    //load generated data from server if exists, otherwise create and upload new data
    useEffect(() => {

        if (!projectId) {
            return;
        }

        const loadGeneratedData = async () => {

            try {

                const data =
                    await getProjectFile({

                        projectId,

                        file: "list.json",

                        loadFromServer: {download: downloadFile, path:`/api/projects/generated/${projectId}/list`}

                    });

                // Datei existiert bereits
                if (data) {
        
                    setProcessedContent(data);

                    return;

                }
                //datei existiert nicht -> neu erstellen un hochladen
                await UploadData();

            } catch (error) {

                console.error(
                    "Generated data konnte nicht geladen werden",
                    error
                );

            }

        };


        loadGeneratedData();

    }, [projectId, UploadData]);


useEffect(() => {
    if (focusedPid && processedContent) document.getElementById("partlist-focused-part")?.scrollIntoView?.({ block: "center" });
}, [focusedPid, processedContent]);

const leftItems = processedContent?.filter(
        item => item.Children?.length > 0 || String(item.Plattentyp).toLowerCase() === "plate"
    );

return (<div className="bg-gray-900 text-white h-screen flex overflow-hidden overscroll-none">

    <SideBar selected={2} />

    <main className="flex-1 flex flex-col overflow-hidden">

        {/* bleibt immer oben */}
        <div className="sticky top-0 z-20 bg-gray-900 border-b border-gray-700">
            <ProjectBar selected={3}/>
        </div>

        {/* nur dieser Bereich scrollt */}
        <div className="flex flex-1 flex-col overflow-y-auto lg:flex-row">

            {/* LINKER BEREICH */}
            <div data-tour="project-parts-list" className="w-full p-3 sm:p-5 lg:w-2/3 xl:p-8">

                {leftItems?.length > 0 && (
                    <div className="overflow-hidden rounded-xl border border-gray-700 bg-gray-800">
                    <table className="responsive-card-table w-full table-fixed">
                        <colgroup className="hidden md:table-column-group">
                            <col />
                            <col className="w-[22%]" />
                            <col span={3} className="w-[10%]" />
                            <col className="w-[11%]" />
                            <col className="w-16" />
                        </colgroup>
                        <thead className="border-b border-gray-700 bg-gray-900/70 text-sm text-gray-400">
                            <tr>
                                <th scope="col" className="px-3 py-3 text-left">Bauteil</th>
                                <th scope="col" className="px-3 text-left">Material</th>
                                <th scope="col">L</th>
                                <th scope="col">B</th>
                                <th scope="col">T</th>
                                <th scope="col">Menge</th>
                                <th scope="col">Kanten</th>
                            </tr>
                        </thead>

                        {leftItems.map(item => (
                            <tbody key={item.PID}>
                                {item.Children?.length ? (
                                    <>
                                        <tr className="parts-group-heading border-y border-gray-700 bg-gray-900/60">
                                            <td colSpan={7} className="px-3 py-3">
                                                <div className="flex items-center justify-between gap-3">
                                                    <div className="min-w-0">
                                                        <h2 className="break-words font-semibold text-gray-100">{item.Objektname}</h2>
                                                        <p className="text-sm text-gray-400">{item.L} × {item.B} × {item.T}</p>
                                                    </div>
                                                    <span className="shrink-0 text-sm text-gray-300">Stück {item.Anzahl}</span>
                                                </div>
                                            </td>
                                        </tr>
                                        {item.Children.map(child => (
                                            <PartRow key={child.PID} part={child} highlighted={String(child.PID) === focusedPid} onEdit={() => setPartEditor({ root: item, part: child })} />
                                        ))}
                                    </>
                                ) : <PartRow part={item} highlighted={String(item.PID) === focusedPid} onEdit={() => setPartEditor({ root: item, part: item })} />}
                            </tbody>
                        ))}
                    </table>
                    </div>
                )}

            </div>

            {/* RECHTER BEREICH */}

            <div data-tour="project-parts-sidebar" className="w-full min-w-0 border-t border-gray-700 p-3 sm:p-5 lg:w-1/3 lg:border-l lg:border-t-0 xl:p-8">

    <div className="flex flex-col gap-3">

        {/* 1. Zeile – Buttons */}
        <div data-tour="project-parts-actions" className="flex flex-wrap gap-2">

            <button
                onClick={() => createPartsListPDF(processedContent)}
                className="
                    flex
                    items-center
                    gap-3
                    rounded-lg
                    border
                    border-gray-700
                    bg-gray-800
                    px-4
                    py-2
                    whitespace-nowrap
                    text-gray-400
                    transition-all
                    duration-200
                    hover:bg-gray-700
                    hover:text-white
                "
            >
                PDF
            </button>

            <button
                onClick={() => navigate(`/projects/create/${projectId}`, {
                    state: {
                        mode: "edit",
                        cadData: processedContent
                    }
                })}
                className="
                    flex
                    items-center
                    gap-3
                    rounded-lg
                    border
                    border-gray-700
                    bg-gray-800
                    px-4
                    py-2
                    whitespace-nowrap
                    text-gray-400
                    transition-all
                    duration-200
                    hover:bg-gray-700
                    hover:text-white
                "
            >
                Editieren
            </button>

            <button
                onClick={() => persistNotes({ updateList: true })}
                disabled={savingNotes || updating || !project}
                className="
                    flex
                    items-center
                    gap-3
                    rounded-lg
                    border
                    border-gray-700
                    bg-gray-800
                    px-4
                    py-2
                    whitespace-nowrap
                    text-gray-400
                    transition-all
                    duration-200
                    hover:bg-gray-700
                    hover:text-white
                    disabled:cursor-not-allowed
                    disabled:opacity-50
                "
            >
                {updating ? "Update …" : "Update"}
            </button>

        </div>

        {/* 2. Zeile */}
        <h2 className="xl:text-2xl text-lg font-semibold">
            Notizen
        </h2>

    </div>

                <section ref={editorRef} {...editor.captureProps} aria-label="Teilelistennotizen">
                <textarea
                    aria-label="Notizen"
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    placeholder="Notizen zur Teileliste …"
                    className="mt-4 min-h-64 w-full resize-y rounded-lg border border-gray-700 bg-gray-800 p-4 text-gray-100 outline-none transition focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                />
                    <div className="mt-2 flex items-center justify-between gap-2">
                        <span role={noteMessage?.error ? "alert" : "status"} className="text-sm text-gray-300">
                            {noteMessage?.error ? noteMessage.text : dirty ? "Ungespeicherte Änderungen" : noteMessage?.text}
                        </span>
                        <button type="button" title="Strg+S" disabled={!project || updating || savingNotes} onClick={saveOnlyNotes} className="rounded border border-gray-600 px-3 py-1.5 text-sm disabled:opacity-40">
                            {savingNotes ? "Speichert …" : "Notizen speichern"}
                        </button>
                    </div>
                </section>

            </div>

        </div>

    </main>

    {partEditor && (
        <PartEditDialog part={partEditor.part} onClose={() => setPartEditor(null)} onPersist={persistPart} />
    )}

</div>
);
}

export default ListMaterial 
