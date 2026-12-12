import { useEditorForm } from "../../../shared/workspace/editor-commands.js";
import { useEditorHistory } from "../../../shared/workspace/editor-history.js";
import { useEffect, useId, useRef, useState } from "react";
import axios from "axios";
import MaterialSelect from "../cabinet/components/editor/properties/MaterialSelect.jsx";
import PlateEdgeEditor from "../legacy-editor/PlateEdgeEditor.jsx";
import {
    changePlateMaterial,
    exportPlateEdges,
    formatPlateMaterial,
    importPlateEdges
} from "../legacy-editor/plateEdgeConfiguration.js";
import { getManualPartOrigin } from "@Engine/cabinet/projectSave.js";

const dimensions = [["L", "Länge"], ["B", "Breite"], ["T", "Dicke"]];

export default function PartEditDialog({ part, onClose, onPersist }) {
    const dialogRef = useRef(null);
    const titleId = useId();
    const editor = useEditorHistory(() => ({ ...part, ...importPlateEdges(part, value => value ?? "") }));
    const draft = editor.history.present;
    const savePending = useRef(false);
    const [materials, setMaterials] = useState([]);
    const [loading, setLoading] = useState(true);
    const [materialError, setMaterialError] = useState("");
    const [saving, setSaving] = useState(false);
    const formRef = useEditorForm({ editor, busy: saving, enabled: !loading });
    const [error, setError] = useState("");

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog.open) dialog.showModal();
        return () => { if (dialog.open) dialog.close(); };
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        axios.get("/api/materials/get", { signal: controller.signal }).then(({ data }) => {
            if (controller.signal.aborted) return;
            const catalog = Array.isArray(data?.materials) ? data.materials : [];
            const matching = value => catalog.filter(material => String(material.materialNumber) === String(value));
            const resolveEdge = value => {
                if (!value) return "";
                const matches = matching(value);
                const candidate = catalog.find(material => material.id === value) ??
                    matches.find(material => material.kind === "edge") ??
                    catalog.find(material => material.kind === "edge" && material.edgeArticleNumber === value) ??
                    catalog.find(material => material.edgeArticleNumber === value) ??
                    matches.find(material => material.edgeArticleNumber || material.edgeMaterialId) ??
                    (matches.length === 1 ? matches[0] : null);
                return candidate?.edgeMaterialId ?? candidate?.id ?? value;
            };
            const boards = matching(part.MID).filter(material => material.kind !== "edge");
            const byThickness = boards.filter(material => Number(part.T) > 0 && Number(material.thickness) === Number(part.T));
            const board = catalog.find(material => material.kind !== "edge" &&
                (material.id === part.materialId || String(material.id) === String(part.MID))) ??
                (byThickness.length === 1 ? byThickness[0] : null) ?? (boards.length === 1 ? boards[0] : null);
            setMaterials(catalog);
            editor.sync(previous => ({ ...previous, MID: board?.id ?? part.MID ?? "", ...importPlateEdges(part, resolveEdge) }));
        }).catch(() => {
            if (!controller.signal.aborted) setMaterialError("Der Materialkatalog konnte nicht geladen werden.");
        }).finally(() => {
            if (!controller.signal.aborted) setLoading(false);
        });
        return () => controller.abort();
    }, [part]);

    const updateDraft = changes => editor.commit(previous => ({ ...previous, ...changes }));
    const boardOptions = draft.MID && !materials.some(material => String(material.id) === String(draft.MID))
        ? [...materials, { id: draft.MID, materialNumber: draft.MID }]
        : materials;

    const persist = async nextPart => {
        if (savePending.current) return;
        savePending.current = true;
        setSaving(true);
        setError("");
        try {
            await onPersist(nextPart);
            onClose();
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
        const { materialId: savedMaterialId, ...existing } = part;
        const materialId = board?.id ?? (loading || materialError ? savedMaterialId : null);
        persist({
            ...existing,
            ...(materialId && { materialId }),
            Objektname: name,
            ...measurements,
            MID: resolve(draft.MID),
            Maserung: draft.Maserung,
            ...exportPlateEdges(draft, part, resolve),
            manual: true,
            _manualOrigin: getManualPartOrigin(part)
        });
    };

    return (
        <dialog
            ref={dialogRef}
            aria-labelledby={titleId}
            onCancel={event => {
                event.preventDefault();
                if (!saving) onClose();
            }}
            className="fixed inset-0 m-auto max-h-[90dvh] w-11/12 max-w-xl overflow-y-auto rounded-xl border border-gray-700 bg-gray-800 text-white shadow-xl backdrop:bg-black/70"
        >
            <header className="flex items-center justify-between border-b border-gray-700 px-5 py-4">
                <h2 id={titleId} className="font-semibold">Bauteil bearbeiten</h2>
                <button type="button" disabled={saving} onClick={onClose} aria-label="Schließen" className="px-2 text-xl text-gray-300 hover:text-white">×</button>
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
                                Maserung: material?.maser ? "Ja" : ""
                            });
                        }}
                    />
                    <PlateEdgeEditor plate={draft} materials={materials} onChange={updateDraft} disabled={loading} />
                </fieldset>
                {(error || materialError) && <p role="alert" className="mt-3 text-sm text-amber-300">{error || materialError}</p>}
                <footer className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-gray-700 pt-4">
                    <button
                        type="button"
                        disabled={saving}
                        onClick={() => persist(null)}
                        className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold hover:bg-red-600 disabled:opacity-50"
                    >
                        Platte löschen
                    </button>
                    <button
                        type="submit" data-editor-save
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
