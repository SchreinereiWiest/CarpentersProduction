import axios from "axios";
import { useEffect, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate, useParams } from "react-router";
import SideBar from "../../../shared/components/sideBar.jsx";
import { createUuid } from "../../../shared/utils/uuid.js";
import { useEditorCommands } from "../../../shared/workspace/editor-commands.js";
import { useEditorHistory, useUnsavedEditorWarning } from "../../../shared/workspace/editor-history.js";
import CustomerSearch from "../CustomerSearch.jsx";
import PartListEditor from "./PartListEditor.jsx";
import { usePartListMaterials } from "./usePartListMaterials.js";
import { readPartListDraft, savePartListDraft, startPartListDraft, writePartListDraft } from "./partListDraft.js";

const message = error => error.response?.data?.message || error.message || "Der Entwurf konnte nicht gespeichert werden.";
const projectFieldClass = "theme-surface-subtle theme-text-primary mt-1.5 block w-full rounded-lg border border-gray-600 px-3 py-2.5 text-sm outline-none focus:border-gray-500 focus:ring-1 focus:ring-gray-500";

export function LegacyPartListProjectRedirect() {
    const { id } = useParams();
    const { search, hash } = useLocation();
    return <Navigate to={`/Projects/List/${encodeURIComponent(id)}${search}${hash}`} replace />;
}

export default function PartListDraftPage() {
    const { draftId } = useParams();
    const { state } = useLocation();
    return <DraftLoader key={draftId} draftId={draftId} incoming={state} />;
}

function DraftLoader({ draftId, incoming }) {
    const navigate = useNavigate();
    const operation = useRef(null);
    const [draft, setDraft] = useState(null);
    const [error, setError] = useState("");
    useEffect(() => {
        operation.current ??= draftId ? readPartListDraft(draftId) : startPartListDraft(incoming ?? {});
        let active = true;
        operation.current.then(result => {
            if (!active) return;
            if (!draftId) navigate(result, { replace: true });
            else if (!result) setError("Dieser Entwurf ist in diesem Browser nicht verfügbar.");
            else if (result.completedProjectId) navigate(`/Projects/List/${result.completedProjectId}`, { replace: true });
            else setDraft(result);
        }).catch(error => { if (active) setError(message(error)); });
        return () => { active = false; };
    }, [draftId, incoming, navigate]);

    return <div className="flex h-screen overflow-hidden bg-gray-900 text-white">
        <SideBar selected={2} />
        {draft ? <DraftEditor initial={draft} /> :
            <main className="p-5" role={error ? "alert" : "status"}>{error || "Teilelistenentwurf wird geladen …"}</main>}
    </div>;
}

function DraftEditor({ initial }) {
    const navigate = useNavigate();
    const catalog = usePartListMaterials();
    const editor = useEditorHistory(initial.parts);
    const parts = editor.history.present;
    const [draft, setDraft] = useState(initial);
    const currentDraft = useRef(initial);
    const writes = useRef(Promise.resolve());
    const pending = useRef(false);
    const completed = useRef(false);
    const form = useRef(null);
    const scope = useRef(null);
    const [saving, setSaving] = useState(false);
    const [writing, setWriting] = useState(false);
    const [loadingCustomer, setLoadingCustomer] = useState(Boolean(initial.userId && !initial.customer && !initial.projectId));
    const [error, setError] = useState("");
    useUnsavedEditorWarning(saving || writing, { guardHistory: true });
    const commands = {
        save: () => form.current.requestSubmit(), isSaving: saving,
        undo: editor.undo, redo: editor.redo, canUndo: !saving && editor.canUndo, canRedo: !saving && editor.canRedo
    };
    useEditorCommands({ scopeRef: scope, page: true, ...commands });
    useEditorCommands({ scopeRef: form, ...commands });

    useEffect(() => {
        if (!loadingCustomer) return;
        const controller = new AbortController();
        axios.get(`/api/customers/get/${initial.userId}`, { signal: controller.signal }).then(({ data }) => {
            if (controller.signal.aborted) return;
            const next = { ...currentDraft.current, customer: data.customer, userId: null };
            currentDraft.current = next;
            setDraft(next);
        }).catch(error => {
            if (!controller.signal.aborted) setError(`Der Kunde konnte nicht vorausgewählt werden. ${message(error)}`);
        }).finally(() => {
            if (!controller.signal.aborted) setLoadingCustomer(false);
        });
        return () => controller.abort();
    }, [initial.userId, loadingCustomer]);

    useEffect(() => {
        if (saving || completed.current) return;
        const snapshot = { ...draft, parts };
        setWriting(true);
        const write = writes.current.catch(() => {}).then(() => writePartListDraft(snapshot));
        writes.current = write;
        write.catch(error => {
            setError(message(error));
        }).finally(() => {
            if (writes.current === write) setWriting(false);
        });
    }, [draft, parts, saving]);

    const update = changes => {
        const next = { ...currentDraft.current, ...changes };
        currentDraft.current = next;
        setDraft(next);
    };

    async function save(event) {
        event.preventDefault();
        if (pending.current || loadingCustomer || !draft.title.trim()) return;
        pending.current = true;
        setSaving(true);
        setError("");
        try {
            await writes.current.catch(() => {});
            const projectId = await savePartListDraft({ ...currentDraft.current, parts }, async next => {
                await writePartListDraft(next);
                currentDraft.current = next;
                setDraft(next);
            });
            completed.current = true;
            navigate(`/Projects/List/${projectId}`, { replace: true });
        } catch (error) {
            setError(message(error));
        } finally {
            pending.current = false;
            setSaving(false);
        }
    }

    return <main ref={scope} {...editor.captureProps} className="flex min-w-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6">
        <h1 className="mb-5 text-xl font-semibold">Projektentwurf · Teileliste</h1>
        <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)]">
            <PartListEditor parts={parts} {...catalog}
                onChange={next => editor.commit(next)} busy={saving} />
            <form ref={form} onSubmit={save} className="self-start space-y-4 rounded-xl border border-gray-700 bg-gray-800 p-4">
                <h2 className="font-semibold">Projektdaten</h2>
                <fieldset disabled={saving} className="space-y-3">
                    <label className="block">Projektname
                        <input required className={projectFieldClass} value={draft.title}
                            readOnly={Boolean(draft.projectId)} onChange={event => update({ title: event.target.value })} />
                    </label>
                    <label className="block">Beschreibung
                        <textarea className={`${projectFieldClass} min-h-28 resize-y`} value={draft.description}
                            readOnly={Boolean(draft.projectId)} onChange={event => update({ description: event.target.value })} />
                    </label>
                    <div className="text-sm text-gray-300">Kunde{loadingCustomer ? " wird geladen …" : ""}</div>
                    <fieldset disabled={loadingCustomer || Boolean(draft.projectId)}>
                        <CustomerSearch selectedCustomer={draft.customer}
                            setSelectedCustomer={customer => update({ customer, userId: null })} />
                    </fieldset>
                    {!draft.customer && !loadingCustomer && <p className="text-sm text-gray-300">Ohne Kunde wird das Projekt lokal gespeichert.</p>}
                    <label className="block">Anhänge
                        <input className="mt-1 block w-full text-sm" type="file" multiple onChange={event => {
                            const files = Array.from(event.target.files);
                            update({ attachments: [...draft.attachments, ...files.map(file => ({ id: createUuid(), file }))] });
                            event.target.value = "";
                        }} />
                    </label>
                    {draft.attachments.map(({ id, file, saved }) => <div key={id} className="flex justify-between gap-2 text-sm">
                        <span className="break-all">{file.name}</span>
                        {!saved && <button type="button" className="text-red-300" aria-label={`${file.name} entfernen`}
                            onClick={() => update({ attachments: draft.attachments.filter(item => item.id !== id) })}>Entfernen</button>}
                    </div>)}
                </fieldset>
                {error && <p className="text-sm text-red-300" role="alert">{error}</p>}
                <button className="ui-button ui-button--primary" data-editor-save disabled={saving || loadingCustomer || !draft.title.trim()}>
                    {saving ? "Speichert …" : "Projekt speichern"}
                </button>
            </form>
        </div>
    </main>;
}
