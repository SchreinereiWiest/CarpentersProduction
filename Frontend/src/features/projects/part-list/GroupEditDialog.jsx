import { useEffect, useId, useRef, useState } from "react";
import { useEditorForm } from "../../../shared/workspace/editor-commands.js";
import { useEditorHistory, useUnsavedEditorWarning } from "../../../shared/workspace/editor-history.js";
import { saveGroup } from "./partListActions.js";

const fieldClass = "mt-1.5 block w-full rounded-lg border border-gray-700 bg-gray-900 px-3 py-2.5 text-sm text-white outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500";

export default function GroupEditDialog({ group, creating, onClose, onPersist }) {
    const dialogRef = useRef(null);
    const title = useId();
    const editor = useEditorHistory({ Objektname: group.Objektname ?? "", Anzahl: group.Anzahl ?? 1, Notiz: group.Notiz ?? "" });
    const draft = editor.history.present;
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const formRef = useEditorForm({ editor, busy: saving });
    useUnsavedEditorWarning(editor.canUndo, { guardHistory: true });
    const close = () => {
        if (!editor.canUndo || window.confirm("Ungespeicherte Gruppenänderungen verwerfen?")) onClose();
    };

    useEffect(() => {
        const dialog = dialogRef.current;
        dialog.showModal();
        return () => { if (dialog.open) dialog.close(); };
    }, []);

    async function submit(event) {
        event.preventDefault();
        const name = draft.Objektname.trim();
        const count = Number(draft.Anzahl);
        if (!name || !Number.isSafeInteger(count) || count < 1) {
            setError("Gib einen Namen und eine positive ganze Gruppenanzahl ein.");
            return;
        }
        setSaving(true);
        setError("");
        try {
            await onPersist(saveGroup(group, { Objektname: name, Anzahl: count, Notiz: draft.Notiz }));
            onClose();
        } catch (error) {
            setError(error.message);
        } finally {
            setSaving(false);
        }
    }

    return <dialog ref={dialogRef} aria-labelledby={title} onCancel={event => {
        event.preventDefault();
        if (!saving) close();
    }} className="fixed inset-0 m-auto max-h-[90dvh] w-11/12 max-w-2xl overflow-y-auto rounded-xl border border-gray-700 bg-gray-800 text-white backdrop:bg-black/70">
        <form ref={formRef} {...editor.captureProps} onSubmit={submit} className="space-y-5 p-5 sm:p-7">
            <h2 id={title} className="text-lg font-semibold">{creating ? "Gruppe anlegen" : "Gruppe bearbeiten"}</h2>
            <fieldset disabled={saving} className="grid gap-4 text-sm sm:grid-cols-[minmax(0,1fr)_10rem]">
                <label className="block">Name
                    <input className={fieldClass} required value={draft.Objektname}
                        onChange={event => editor.commit({ ...draft, Objektname: event.target.value })} />
                </label>
                <label className="block">Gruppenanzahl
                    <input className={fieldClass} type="number" min="1" required value={draft.Anzahl}
                        onChange={event => editor.commit({ ...draft, Anzahl: event.target.value })} />
                </label>
                <label className="block sm:col-span-2">Notiz
                    <textarea className={`${fieldClass} min-h-32 resize-y`} value={draft.Notiz}
                        onChange={event => editor.commit({ ...draft, Notiz: event.target.value })} />
                </label>
            </fieldset>
            {error && <p role="alert" className="text-sm text-amber-300">{error}</p>}
            <div className="flex justify-end gap-2">
                <button type="button" className="ui-button" disabled={saving} onClick={close}>Abbrechen</button>
                <button type="submit" className="ui-button ui-button--primary" data-editor-save disabled={saving}>Gruppe speichern</button>
            </div>
        </form>
    </dialog>;
}
