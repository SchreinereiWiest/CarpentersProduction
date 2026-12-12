import { useEditorForm } from "../../../shared/workspace/editor-commands.js";
import { useEditorHistory, useUnsavedEditorWarning } from "../../../shared/workspace/editor-history.js";
import { useEffect, useId, useRef, useState } from "react";
import MaterialSelect from "../cabinet/components/editor/properties/MaterialSelect.jsx";
import PlateEdgeEditor from "./PlateEdgeEditor.jsx";
import {
    changePlateMaterial,
    exportPlateEdges,
    formatPlateMaterial,
    importPlateEdges
} from "./plateEdgeConfiguration.js";
import { hasPartSource } from "@Engine/cabinet/projectSave.js";
import { resizePartQuantity } from "@Engine/shared/part-list.js";
import { protectPart } from "./partListActions.js";

const dimensions = [["L", "Länge"], ["B", "Breite"], ["T", "Dicke"]];
const nextField = { L: "B", B: "T", T: "Anzahl" };

export default function PartEditDialog({ part, mode, materials, loading, materialError, onClose, onPersist, quickEntry = false }) {
    const dialogRef = useRef(null);
    const titleId = useId();
    const isNew = mode === "create";
    const enteringQuickly = isNew && quickEntry;
    const lengthRef = useRef(null);
    const original = useRef(part);
    const editor = useEditorHistory(() => ({ ...part, protected: part.manual === true, ...importPlateEdges(part, value => value ?? "") }));
    const draft = editor.history.present;
    const savePending = useRef(false);
    const [saving, setSaving] = useState(false);
    const formRef = useEditorForm({ editor, busy: saving, enabled: !loading });
    const [error, setError] = useState("");
    useUnsavedEditorWarning(editor.canUndo, { guardHistory: true });
    const close = () => {
        if (!editor.canUndo || window.confirm("Ungespeicherte Bauteiländerungen verwerfen?")) onClose();
    };

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog.open) dialog.showModal();
        if (enteringQuickly) {
            lengthRef.current?.focus();
            lengthRef.current?.select();
        }
        return () => { if (dialog.open) dialog.close(); };
    }, [enteringQuickly]);

    useEffect(() => {
        const part = original.current;
        const matching = value => materials.filter(material => String(material.materialNumber) === String(value));
        const resolveEdge = value => {
            if (!value) return "";
            const matches = matching(value);
            const candidate = materials.find(material => material.id === value) ??
                matches.find(material => material.kind === "edge") ??
                materials.find(material => material.kind === "edge" && material.edgeArticleNumber === value) ??
                materials.find(material => material.edgeArticleNumber === value) ??
                matches.find(material => material.edgeArticleNumber || material.edgeMaterialId) ??
                (matches.length === 1 ? matches[0] : null);
            return candidate?.edgeMaterialId ?? candidate?.id ?? value;
        };
        const boards = matching(part.MID).filter(material => material.kind !== "edge");
        const byThickness = boards.filter(material => Number(part.T) > 0 && Number(material.thickness) === Number(part.T));
        const board = materials.find(material => material.kind !== "edge" &&
            (material.id === part.materialId || String(material.id) === String(part.MID))) ??
            (byThickness.length === 1 ? byThickness[0] : null) ?? (boards.length === 1 ? boards[0] : null);
        editor.sync(previous => ({ ...previous, MID: board?.id ?? part.MID ?? "", ...importPlateEdges(part, resolveEdge) }));
        // Normalize catalog IDs once the caller's catalog arrives.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [materials]);

    const sourced = hasPartSource(part);
    const updateDraft = changes => editor.commit(previous => ({ ...previous, protected: true, ...changes }));
    const boardOptions = draft.MID && !materials.some(material => String(material.id) === String(draft.MID))
        ? [...materials, { id: draft.MID, materialNumber: draft.MID }]
        : materials;

    const persist = async (nextPart, repeat = false) => {
        if (savePending.current) return;
        savePending.current = true;
        setSaving(true);
        setError("");
        try {
            await onPersist(nextPart, repeat);
            if (!repeat) onClose();
        } catch (saveError) {
            setError(saveError?.message || "Das Bauteil konnte nicht gespeichert werden.");
        } finally {
            savePending.current = false;
            setSaving(false);
        }
    };

    const save = event => {
        event.preventDefault();
        const name = String(draft.Objektname ?? "").trim();
        const measurements = Object.fromEntries(dimensions.map(([field]) => [field, Number(draft[field])]));
        if (!name || Object.values(measurements).some(value => !Number.isFinite(value) || value <= 0)) {
            setError("Gib einen Namen und gültige Außenmaße ein.");
            return;
        }
        const resolve = value => materials.find(material => String(material.id) === String(value))?.materialNumber ?? value ?? "";
        const board = materials.find(material => String(material.id) === String(draft.MID));
        const quantity = Number(draft.Anzahl ?? 1);
        if (!Number.isSafeInteger(quantity) || quantity <= 0) {
            setError("Gib eine positive ganze Menge ein.");
            return;
        }
        const { materialId: savedMaterialId, ...existing } = part;
        const materialId = board?.id ?? (materialError ? savedMaterialId : null);
        const next = {
            ...resizePartQuantity(existing, quantity),
            ...(materialId && { materialId }),
            Objektname: name,
            ...measurements,
            MID: resolve(draft.MID),
            Maserung: draft.Maserung,
            ...exportPlateEdges(draft, part, resolve)
        };
        const changed = ["Objektname", "L", "B", "T", "Anzahl", "MID", "Maserung", "ELID", "ERID", "ETID", "EBID"]
            .some(field => String(next[field] ?? "") !== String(part[field] ?? ""));
        if (sourced && !draft.protected && !part._manualPlacement) {
            delete next.manual;
            delete next._manualOrigin;
        } else if (isNew || (!sourced && changed) || draft.protected) {
            Object.assign(next, { manual: true, _manualOrigin: protectPart(part)._manualOrigin });
        }
        persist(next, enteringQuickly && event.nativeEvent.submitter?.value === "repeat");
    };

    return (
        <dialog
            ref={dialogRef}
            aria-labelledby={titleId}
            onCancel={event => {
                event.preventDefault();
                if (!saving) close();
            }}
            className="fixed inset-0 m-auto max-h-[90dvh] w-11/12 max-w-xl overflow-y-auto rounded-xl border border-gray-700 bg-gray-800 text-white shadow-xl backdrop:bg-black/70"
        >
            <header className="flex items-center justify-between border-b border-gray-700 px-5 py-4">
                <h2 id={titleId} className="font-semibold">{isNew ? "Bauteil anlegen" : "Bauteil bearbeiten"}</h2>
                <button type="button" disabled={saving} onClick={close} aria-label="Schließen" className="px-2 text-xl text-gray-300 hover:text-white">×</button>
            </header>
            <form ref={formRef} {...editor.captureProps} onSubmit={save} className="px-5 py-4">
                <fieldset disabled={saving} className="space-y-4">
                    <label className="block text-xs text-gray-300">
                        Name
                        <input
                            type="text"
                            value={draft.Objektname ?? ""}
                            required
                            onChange={event => updateDraft({ Objektname: event.target.value })}
                            className="mt-1 w-full rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 text-sm text-white"
                        />
                    </label>
                    <div className="grid grid-cols-3 gap-3">
                        {dimensions.map(([field, label]) => (
                            <label key={field} className="block min-w-0 text-xs text-gray-300">
                                {label} (mm)
                                <input
                                    type="number"
                                    name={field}
                                    ref={field === "L" ? lengthRef : undefined}
                                    onKeyDown={event => {
                                        if (!enteringQuickly || event.key !== "Enter") return;
                                        event.preventDefault();
                                        const next = event.currentTarget.form?.elements.namedItem(nextField[field]);
                                        next?.focus();
                                        next?.select();
                                    }}
                                    min="0"
                                    step="any"
                                    required
                                    value={draft[field] ?? ""}
                                    onChange={event => updateDraft({ [field]: event.target.value })}
                                    className="mt-1 w-full rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 text-sm text-white"
                                />
                            </label>
                        ))}
                    </div>
                    <div className="flex flex-wrap items-end gap-4">
                        <label className="text-xs text-gray-300">
                            Menge gesamt
                            <input name="Anzahl" type="number" min="1" step="1" required value={draft.Anzahl ?? 1}
                                onChange={event => updateDraft({ Anzahl: event.target.value })}
                                className="mt-1 block w-28 rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 text-sm text-white" />
                        </label>
                        <label className="flex items-center gap-2 py-2 text-sm">
                            <input type="checkbox" checked={draft.Maserung === "Ja"}
                                onChange={event => updateDraft({ Maserung: event.target.checked ? "Ja" : "" })} />
                            Maserung
                        </label>
                    </div>
                    <MaterialSelect
                        label="Plattenmaterial"
                        materials={boardOptions}
                        value={draft.MID ?? ""}
                        loading={loading}
                        getOptionLabel={formatPlateMaterial}
                        onChange={value => {
                            const material = materials.find(item => String(item.id) === value);
                            updateDraft({
                                ...changePlateMaterial(draft, value),
                                ...(isNew && Number(material?.thickness) > 0 && { T: material.thickness }),
                                Maserung: material?.maser ? "Ja" : ""
                            });
                        }}
                    />
                    <PlateEdgeEditor plate={draft} materials={materials} onChange={updateDraft} disabled={loading} />
                    {sourced && !part._manualPlacement && (
                        <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" checked={draft.protected}
                                onChange={event => updateDraft({ protected: event.target.checked })} />
                            Bauteil beim Cabinet-/CAD-Update festsetzen
                        </label>
                    )}
                </fieldset>
                {(error || materialError) && <p role="alert" className="mt-3 text-sm text-amber-300">{error || materialError}</p>}
                <footer className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-gray-700 pt-4">
                    {!isNew && <button
                        type="button"
                        disabled={saving}
                        onClick={() => persist(null)}
                        className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold hover:bg-red-600 disabled:opacity-50"
                    >
                        Platte löschen
                    </button>}
                    {enteringQuickly && <button type="submit" value="repeat" data-editor-save disabled={saving || loading}
                        className="ui-button ui-button--primary">
                        {saving ? "Speichert …" : "Hinzufügen und weiter"}
                    </button>}
                    <button
                        type="submit" data-editor-save={!enteringQuickly || undefined}
                        disabled={saving || loading}
                        className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold hover:bg-green-600 disabled:opacity-50"
                    >
                        {saving ? "Speichert …" : "Platte speichern"}
                    </button>
                </footer>
            </form>
        </dialog>
    );
}
