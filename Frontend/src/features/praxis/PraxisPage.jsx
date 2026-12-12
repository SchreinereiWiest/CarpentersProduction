import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import SideBar from "../../shared/components/sideBar.jsx";
import { canLeaveEditor, useUnsavedEditorWarning } from "../../shared/workspace/editor-history.js";
import { createUuid } from "../../shared/utils/uuid.js";
import { CuttingEditor } from "../projects/cutting/CuttingPage.jsx";
import { NestingEditor } from "../projects/nesting/NestingPage.jsx";
import PartListEditor from "../projects/part-list/PartListEditor.jsx";
import { usePartListMaterials } from "../projects/part-list/usePartListMaterials.js";
import {
    createPraxisJob, createPraxisProductionSource, deletePraxisJob,
    listPraxisJobs, patchPraxisJob, praxisError, praxisPath, readPraxisJob
} from "./praxisSource.js";

const modes = [["bauteile", "Bauteile"], ["nesting", "Nesting"], ["cut", "Cut"]];
const date = new Intl.DateTimeFormat("de-DE");
const jobDate = new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "short" });

function orderJobs(jobs) {
    return [...jobs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
}

function DeleteIcon() {
    return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden="true">
        <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" />
    </svg>;
}

const desktopHistory = () => window.matchMedia?.("(min-width: 1280px)").matches ?? window.innerWidth >= 1280;

function PraxisHistory({ jobs, selectedId, visible, loading, onCreate, onDelete, onSelect, busy }) {
    const [query, setQuery] = useState("");
    const matches = jobs.filter(job => job.title.toLocaleLowerCase("de-DE").includes(query.trim().toLocaleLowerCase("de-DE")));
    const visibility = visible === null ? "hidden xl:flex" : visible ? "flex" : "hidden";

    return <aside id="praxis-history" aria-label="Nesting-Historie"
        className={`${visibility} absolute inset-y-0 left-0 z-30 w-64 max-w-full shrink-0 flex-col gap-3 border-r border-gray-700 bg-gray-900 p-3 shadow-xl xl:relative xl:z-auto xl:shadow-none`}>
        <button type="button" className="ui-button ui-button--primary min-h-11" disabled={busy || loading}
            onClick={onCreate}>+ Neues Nesting</button>
        <h2 className="font-semibold">Frühere Nestings</h2>
        {jobs.length > 0 && <input type="search" aria-label="Frühere Nestings suchen" placeholder="Vorgänge suchen"
            value={query} onChange={event => setQuery(event.target.value)}
            className="min-h-10 rounded-lg border border-gray-700 bg-gray-800 px-3 text-sm text-white" />}
        {loading && <p role="status" className="text-sm text-gray-300">Historie wird geladen …</p>}
        {!loading && !matches.length && <p className="text-sm text-gray-400">
            {jobs.length ? "Keine Treffer." : "Die Historie ist leer."}
        </p>}
        <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
            {matches.map(job => <li key={job.id} className={`flex items-center rounded-lg border ${selectedId === job.id
                ? "border-blue-700 bg-blue-950/60" : "border-transparent hover:bg-gray-800"}`}>
                <Link to={praxisPath(job.id)} aria-current={selectedId === job.id ? "page" : undefined} onClick={onSelect}
                    className="min-w-0 flex-1 rounded-lg px-2 py-2.5">
                    <span className="block truncate text-sm font-medium" title={job.title}>{job.title}</span>
                    <time className="block text-xs text-gray-400" dateTime={job.updatedAt}>{jobDate.format(new Date(job.updatedAt))}</time>
                </Link>
                <button type="button" aria-label={`„${job.title}“ löschen`} title="Vorgang löschen" disabled={busy}
                    onClick={() => onDelete(job)} className="grid size-11 shrink-0 place-items-center rounded-lg text-gray-400 hover:bg-gray-700 hover:text-red-300 disabled:opacity-40">
                    <DeleteIcon />
                </button>
            </li>)}
        </ul>
    </aside>;
}

function DeletePraxisDialog({ job, busy, onClose, onConfirm }) {
    const ref = useRef(null);
    useEffect(() => {
        const dialog = ref.current;
        dialog.showModal();
        return () => { if (dialog.open) dialog.close(); };
    }, []);
    return <dialog ref={ref} aria-label="Praxis-Vorgang löschen"
        onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
        className="fixed inset-0 m-auto w-11/12 max-w-md rounded-xl border border-gray-700 bg-gray-900 p-5 text-white backdrop:bg-black/60">
        <h2 className="font-semibold">„{job.title}“ löschen?</h2>
        <p className="mt-2 text-sm text-gray-300">Teileliste, Nesting und Zuschnittstand dieses Vorgangs werden dauerhaft gelöscht.</p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button type="button" className="ui-button" onClick={onClose} disabled={busy}>Abbrechen</button>
            <button type="button" className="ui-button ui-button--danger" onClick={onConfirm} disabled={busy}>
                {busy ? "Wird gelöscht …" : "Vorgang löschen"}
            </button>
        </div>
    </dialog>;
}

function RenamePraxisForm({ title, mutate, busy, onClose }) {
    const [value, setValue] = useState(title);
    useUnsavedEditorWarning(value.trim() !== title, { guardHistory: true });
    const [error, setError] = useState("");
    return <form className="flex flex-wrap items-end gap-2" onSubmit={async event => {
        event.preventDefault();
        if (!value.trim() || busy) return;
        try {
            await mutate({ action: "rename", title: value.trim() });
            onClose();
        } catch (error) {
            setError(praxisError(error));
        }
    }}>
        <label className="min-w-48 text-sm">Titel
            <input autoFocus required value={value} maxLength={120} onChange={event => setValue(event.target.value)}
                className="mt-1 block min-h-10 w-full rounded-lg border border-gray-600 bg-gray-800 px-3 text-white" />
        </label>
        <button type="submit" className="ui-button" disabled={busy || !value.trim()}>Titel speichern</button>
        <button type="button" className="ui-button" onClick={onClose} disabled={busy}>Abbrechen</button>
        {error && <p role="alert" className="w-full text-sm text-red-300">{error}</p>}
    </form>;
}

function PraxisParts({ job, mutate, busy }) {
    const catalog = usePartListMaterials();
    return <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-5">
        {catalog.materialError && <p role="status" className="mb-3 text-sm text-amber-300">{catalog.materialError}</p>}
        <PartListEditor parts={job.parts} {...catalog} quickEntry busy={busy}
            onChange={parts => mutate({ action: "parts", parts })} />
    </div>;
}

function PraxisJob({ id, mode, pid, instance, onChanged, workspaceBusy }) {
    const [job, setJob] = useState(null);
    const [source, setSource] = useState(null);
    const snapshot = useRef(null);
    const pending = useRef(false);
    const [saving, setSaving] = useState(false);
    const [renaming, setRenaming] = useState(false);
    const [error, setError] = useState("");
    const [conflict, setConflict] = useState(false);
    const [generation, reload] = useState(0);
    useUnsavedEditorWarning(saving, { guardHistory: true });

    const mutate = useCallback(async patch => {
        if (pending.current) throw new Error("Ein Speichervorgang läuft bereits.");
        pending.current = true;
        setSaving(true);
        setError("");
        try {
            const result = await patchPraxisJob(id, snapshot.current.revision, patch);
            snapshot.current = result;
            setJob(result);
            onChanged(result);
            return result;
        } catch (error) {
            if (error.response?.status === 409) setConflict(true);
            setError(praxisError(error));
            throw error;
        } finally {
            pending.current = false;
            setSaving(false);
        }
    }, [id, onChanged]);

    useEffect(() => {
        const controller = new AbortController();
        readPraxisJob(id, controller.signal).then(result => {
            if (controller.signal.aborted) return;
            snapshot.current = result;
            setJob(result);
            setSource(createPraxisProductionSource(id, () => snapshot.current, mutate));
            onChanged(result);
        }).catch(error => {
            if (!controller.signal.aborted) setError(praxisError(error));
        });
        return () => controller.abort();
    }, [id, generation, onChanged, mutate]);
    const busy = saving || workspaceBusy;
    function reloadCurrent() {
        if (!canLeaveEditor()) return;
        setError("");
        setConflict(false);
        setJob(null);
        setRenaming(false);
        reload(value => value + 1);
    }

    return <div className="flex min-h-0 min-w-0 flex-1 flex-col" inert={workspaceBusy || undefined}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-700 px-3 py-2 sm:px-5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h2 className="min-w-0 break-words font-semibold">{job?.title ?? "Praxis-Vorgang"}</h2>
                {job && !renaming && <button type="button" className="ui-button" disabled={busy}
                    onClick={() => setRenaming(true)}>Umbenennen</button>}
            </div>
            {job && <span role="status" className="text-sm text-gray-400">{saving ? "Speichert …" : !error && mode === "bauteile" ? "Teileliste gespeichert" : ""}</span>}
            {job && <nav aria-label="Praxis-Modus" className="flex flex-wrap gap-1">
                {modes.map(([key, label]) => <Link key={key} to={praxisPath(id, key)}
                    aria-current={mode === key ? "page" : undefined}
                    className={`ui-button min-h-11 ${mode === key ? "ui-button--primary" : ""}`}>{label}</Link>)}
            </nav>}
            {renaming && <RenamePraxisForm title={job.title} mutate={mutate} busy={busy} onClose={() => setRenaming(false)} />}
        </div>
        {error && <div role="alert" className="flex flex-wrap items-center gap-2 border-b border-red-900 bg-red-950 px-3 py-2 text-sm text-red-200">
            <span>{error}</span>
            {(conflict || !job) && <button type="button" className="ui-button" disabled={busy} onClick={reloadCurrent}>Aktuellen Stand laden</button>}
        </div>}
        {!job && !error && <p role="status" className="p-4">Praxis-Vorgang wird geladen …</p>}
        {job && mode === "bauteile" && <PraxisParts job={job} mutate={mutate} busy={busy} />}
        {job && mode === "nesting" && <NestingEditor source={source} revision={job.revision} title={job.title} />}
        {job && mode === "cut" && <CuttingEditor source={source} pid={pid} instance={instance} revision={job.revision} title={job.title} />}
    </div>;
}

export default function PraxisPage() {
    const { jobId } = useParams();
    const [params] = useSearchParams();
    const navigate = useNavigate();
    const mode = modes.find(([key]) => params.get("mode") === key)?.[0] ?? "bauteile";
    const [jobs, setJobs] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [workspaceBusy, setWorkspaceBusy] = useState(false);
    const [historyVisible, setHistoryVisible] = useState(null);
    const actionPending = useRef(false);
    const creationId = useRef(null);
    const historyLoad = useRef(null);

    const updateHistory = useCallback(job => {
        const { id, title, createdAt, updatedAt, revision } = job;
        setJobs(previous => orderJobs([{ id, title, createdAt, updatedAt, revision }, ...previous.filter(item => item.id !== id)]));
    }, []);

    const fetchHistory = useCallback(() => {
        historyLoad.current?.abort();
        const controller = new AbortController();
        historyLoad.current = controller;
        listPraxisJobs(controller.signal).then(result => {
            if (!controller.signal.aborted) setJobs(orderJobs(result));
        }).catch(error => {
            if (!controller.signal.aborted) setError(praxisError(error));
        }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, []);

    useEffect(() => {
        fetchHistory();
        return () => historyLoad.current?.abort();
    }, [fetchHistory]);

    function refresh() {
        setLoading(true);
        fetchHistory();
    }

    async function create() {
        if (actionPending.current || !canLeaveEditor()) return;
        actionPending.current = true;
        setWorkspaceBusy(true);
        setError("");
        creationId.current ??= createUuid();
        try {
            const job = await createPraxisJob(creationId.current, `Zuschnitt – ${date.format(new Date())}`);
            creationId.current = null;
            updateHistory(job);
            if (!desktopHistory()) setHistoryVisible(false);
            navigate(praxisPath(job.id));
        } catch (error) {
            setError(praxisError(error));
        } finally {
            actionPending.current = false;
            setWorkspaceBusy(false);
        }
    }

    async function remove() {
        if (actionPending.current || !deleteTarget || (jobId === deleteTarget.id && !canLeaveEditor())) return;
        actionPending.current = true;
        setWorkspaceBusy(true);
        setError("");
        try {
            await deletePraxisJob(deleteTarget.id, deleteTarget.revision);
            setJobs(previous => previous.filter(job => job.id !== deleteTarget.id));
            setDeleteTarget(null);
            if (jobId === deleteTarget.id) navigate(praxisPath(), { replace: true });
        } catch (error) {
            setError(praxisError(error));
            setDeleteTarget(null);
            if (error.response?.status === 409) refresh();
        } finally {
            actionPending.current = false;
            setWorkspaceBusy(false);
        }
    }

    return <div className="flex h-dvh overflow-hidden bg-gray-900 text-white">
        <SideBar />
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <header className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-gray-700 px-3 py-2 sm:px-5">
                <h1 className="text-xl font-semibold">Praxis</h1>
                <button type="button" className="ui-button" aria-controls="praxis-history"
                    onClick={() => setHistoryVisible(previous => !(previous ?? desktopHistory()))}>
                    Nesting-Historie
                </button>
            </header>
            {error && <div role="alert" className="flex flex-wrap items-center gap-2 bg-red-950 px-4 py-2 text-sm text-red-200">
                {error} <button type="button" className="ui-button" disabled={loading} onClick={() => { setError(""); refresh(); }}>Historie neu laden</button>
            </div>}
            <div className="relative flex min-h-0 flex-1">
                <PraxisHistory jobs={jobs} selectedId={jobId} visible={historyVisible} loading={loading}
                    busy={workspaceBusy} onCreate={create} onDelete={setDeleteTarget}
                    onSelect={event => { if (!event.defaultPrevented && !desktopHistory()) setHistoryVisible(false); }} />
                {jobId ? <PraxisJob key={jobId} id={jobId} mode={mode} pid={params.get("pid")} instance={params.get("instance")}
                    onChanged={updateHistory} workspaceBusy={workspaceBusy} />
                    : <section className="min-w-0 flex-1 space-y-3 overflow-y-auto p-5">
                        <h2 className="text-lg font-semibold">{jobs.length ? "Praxis-Vorgang auswählen" : "Erstes Nesting erstellen"}</h2>
                        <p className="text-sm text-gray-300">{jobs.length
                            ? "Öffne einen Vorgang aus der Nesting-Historie oder beginne einen neuen."
                            : "Erfasse Bauteile direkt und berechne den Zuschnitt."}</p>
                        <button type="button" className="ui-button ui-button--primary" disabled={workspaceBusy || loading} onClick={create}>
                            {jobs.length ? "Neues Nesting" : "Erstes Nesting erstellen"}
                        </button>
                    </section>}
            </div>
            {deleteTarget && <DeletePraxisDialog job={deleteTarget} busy={workspaceBusy} onClose={() => setDeleteTarget(null)} onConfirm={remove} />}
        </main>
    </div>;
}
