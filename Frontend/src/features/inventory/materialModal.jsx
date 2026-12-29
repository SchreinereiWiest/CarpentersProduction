import { useEffect, useId, useRef, useState } from "react";
import axios from "axios";
import { loadShopSettings } from "../purchasing/procurementApi.js";
import { normalizeShopSettings } from "@Engine/procurement/procurement.js";
import { ConfirmDialog } from "../../shared/components/ui/WorkspaceDialog.jsx";

const inputClass = "w-full rounded-lg border border-gray-600 bg-gray-900 px-3 py-2 text-white focus:border-blue-500";
const secondaryClass = "rounded-lg border border-gray-600 px-4 py-2 text-sm text-gray-200 hover:bg-gray-700";
const primaryClass = "rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50";

const commonDraft = material => ({
    materialNumber: material?.materialNumber ?? "",
    name: material?.name ?? "",
    manufacturer: material?.manufacturer ?? "",
    category: material?.category ?? "",
    minimumStorage: material?.minimumStorage ?? ""
});

const plateDraft = material => ({
    ...commonDraft(material),
    width: material?.width ?? "",
    height: material?.height ?? "",
    thickness: material?.thickness ?? "",
    pricePerSquareMeter: material?.pricePerSquareMeter ?? "",
    plateArticleNumber: material?.plateArticleNumber ?? "",
    supplierId: material?.supplierId ?? "",
    maser: material?.maser === true
});

const edgeDraft = (material, plate) => ({
    ...commonDraft(material),
    materialNumber: plate ? (plate.materialNumber.trim() ? `${plate.materialNumber.trim()}-K` : "") : material?.materialNumber ?? "",
    name: plate?.name ?? material?.name ?? "",
    manufacturer: plate?.manufacturer ?? material?.manufacturer ?? "",
    category: plate ? "Kanten" : material?.category ?? "Kanten",
    edgeArticleNumber: material?.edgeArticleNumber ?? "",
    edgePricePerMeter: material?.edgePricePerMeter ?? "",
    edgePurchaseLength: material?.edgePurchaseLength ?? 75,
    edgeSupplierId: material?.edgeSupplierId ?? ""
});

const optionalNumber = value => value === "" ? null : Number(value);

const commonPayload = form => ({
    materialNumber: form.materialNumber.trim() || null,
    name: form.name.trim(),
    manufacturer: form.manufacturer.trim() || null,
    category: form.category.trim() || null,
    minimumStorage: optionalNumber(form.minimumStorage)
});

const edgePayload = form => ({
    ...commonPayload(form),
    edgeArticleNumber: form.edgeArticleNumber.trim() || null,
    edgePricePerMeter: optionalNumber(form.edgePricePerMeter),
    edgePurchaseLength: Number(form.edgePurchaseLength),
    edgeSupplierId: form.edgeSupplierId || null
});

const platePayload = form => ({
    ...commonPayload(form),
    width: Number(form.width),
    height: Number(form.height),
    thickness: optionalNumber(form.thickness),
    pricePerSquareMeter: optionalNumber(form.pricePerSquareMeter),
    plateArticleNumber: form.plateArticleNumber.trim() || null,
    supplierId: form.supplierId || null,
    maser: form.maser
});

function Field({ label, children }) {
    return <label className="block space-y-1 text-sm text-gray-300"><span>{label}</span>{children}</label>;
}

function MaterialFields({ kind, draft, setDraft, suppliers }) {
    const isEdge = kind === "edge";
    const supplierKey = isEdge ? "edgeSupplierId" : "supplierId";
    const change = (key, value) => setDraft(previous => ({ ...previous, [key]: value }));
    const input = (label, key, props = {}) => (
        <Field label={label}>
            <input className={inputClass} value={draft[key]} onChange={event => change(key, event.target.value)} {...props} />
        </Field>
    );

    return (
        <div className="grid gap-4 sm:grid-cols-2">
            {input("Materialnummer", "materialNumber", { required: isEdge })}
            {input("Bezeichnung", "name", { required: true })}
            {input("Hersteller", "manufacturer")}
            {input("Kategorie", "category")}
            {isEdge ? (
                <>
                    {input("Rollenlänge (m)", "edgePurchaseLength", { type: "number", min: 0.01, step: 0.01, required: true })}
                    {input("Nettopreis pro Meter", "edgePricePerMeter", { type: "number", min: 0, step: 0.01 })}
                </>
            ) : (
                <>
                    {input("Breite (mm)", "width", { type: "number", min: 1, step: 1, required: true })}
                    {input("Höhe (mm)", "height", { type: "number", min: 1, step: 1, required: true })}
                    {input("Stärke (mm)", "thickness", { type: "number", min: 0, step: 0.1 })}
                    {input("Nettopreis pro m²", "pricePerSquareMeter", { type: "number", min: 0, step: 0.01 })}
                </>
            )}
            {input("Lieferantenartikelnummer", isEdge ? "edgeArticleNumber" : "plateArticleNumber", { maxLength: 120 })}
            <Field label="Lieferant">
                <select className={inputClass} value={draft[supplierKey]} onChange={event => change(supplierKey, event.target.value)}>
                    <option value="">Ohne Lieferant</option>
                    {draft[supplierKey] && !suppliers.some(supplier => supplier.id === draft[supplierKey]) && (
                        <option value={draft[supplierKey]}>Nicht mehr verfügbar</option>
                    )}
                    {suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
                </select>
            </Field>
            {input(isEdge ? "Mindestbestand (Rollen)" : "Mindestbestand (Stück)", "minimumStorage", { type: "number", min: 0, step: 1 })}
            {!isEdge && (
                <label className="flex items-center gap-2 self-end rounded-lg border border-gray-700 p-3 text-sm text-gray-300">
                    <input type="checkbox" checked={draft.maser} onChange={event => change("maser", event.target.checked)} className="accent-blue-500" />
                    Maserung für das Nesting berücksichtigen
                </label>
            )}
        </div>
    );
}

export function MaterialModal({ onClose, onSaved, onDeleted, material = null }) {
    const [kind, setKind] = useState(material?.kind ?? "plate");
    const [plate, setPlate] = useState(() => plateDraft(material));
    const [edge, setEdge] = useState(() => edgeDraft(material?.kind === "edge" ? material : null));
    const [linkedDraft, setLinkedDraft] = useState(null);
    const [editingLinkedEdge, setEditingLinkedEdge] = useState(false);
    const [edgeToLink, setEdgeToLink] = useState(null);
    const [suppliers, setSuppliers] = useState([]);
    const [saving, setSaving] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [error, setError] = useState("");
    const dialogRef = useRef(null);
    const titleId = useId();
    const busy = saving || deleting;
    const isEdge = kind === "edge";
    const materialLabel = isEdge ? "Kante" : "Material";
    const deleteLabel = `${materialLabel} löschen`;

    useEffect(() => {
        const dialog = dialogRef.current;
        dialog.showModal();
        return () => { if (dialog.open) dialog.close(); };
    }, []);

    useEffect(() => {
        let active = true;
        loadShopSettings().then(settings => {
            if (active) setSuppliers(normalizeShopSettings(settings).suppliers);
        }).catch(console.warn);
        return () => { active = false; };
    }, []);

    const openLinkedEdge = () => {
        setLinkedDraft(edgeToLink ?? edgeDraft(material, plate));
        setEditingLinkedEdge(true);
        setError("");
    };

    const handleSubmit = async event => {
        event.preventDefault();
        if (busy || confirmDelete) return;
        setError("");
        const draft = editingLinkedEdge ? linkedDraft : kind === "edge" ? edge : plate;
        if (!draft.name.trim() || (editingLinkedEdge || kind === "edge") && !draft.materialNumber.trim()) {
            setError("Gib eine Bezeichnung und für Kanten eine Materialnummer ein.");
            return;
        }

        if (editingLinkedEdge) {
            setEdgeToLink(draft);
            setEditingLinkedEdge(false);
            return;
        }

        const payload = kind === "edge"
            ? { kind, ...edgePayload(edge) }
            : { kind, ...platePayload(plate), ...(edgeToLink && { edge: edgePayload(edgeToLink) }) };
        setSaving(true);
        try {
            const { data } = material
                ? await axios.put(`/api/materials/${material.id}`, payload)
                : await axios.post("/api/materials/create", payload);
            onSaved(data.material, data.linkedEdge);
            onClose();
        } catch (saveError) {
            setError(saveError.response?.data?.error || "Material konnte nicht gespeichert werden.");
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async () => {
        if (busy) return;
        setDeleting(true);
        setError("");
        try {
            const { data } = await axios.delete(`/api/materials/${material.id}`);
            onDeleted(data.id, data.updatedPlates);
            onClose();
        } catch (deleteError) {
            setConfirmDelete(false);
            setError(deleteError.response?.data?.error || "Material konnte nicht gelöscht werden.");
        } finally {
            setDeleting(false);
        }
    };

    const cancel = () => {
        if (busy) return;
        if (editingLinkedEdge) {
            setEditingLinkedEdge(false);
            setError("");
        } else onClose();
    };

    return <>
        <dialog ref={dialogRef} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); cancel(); }}
            className="fixed inset-0 m-auto max-h-[90dvh] w-11/12 max-w-2xl overflow-y-auto rounded-xl border border-gray-700 bg-gray-800 text-white backdrop:bg-black/70">
            <header className="flex items-center justify-between border-b border-gray-700 px-5 py-4">
                <h2 id={titleId} className="text-lg font-semibold">
                    {editingLinkedEdge ? "Kante zur Platte erstellen" : material ? `${materialLabel} bearbeiten` : "Material erstellen"}
                </h2>
                <button type="button" onClick={cancel} disabled={busy} aria-label="Schließen" className={secondaryClass}>×</button>
            </header>
            <form onSubmit={handleSubmit} className="space-y-5 p-5">
                <fieldset disabled={busy} className="space-y-5">
                    {!material && !editingLinkedEdge && (
                        <div className="flex gap-2" role="group" aria-label="Materialart">
                            {[["plate", "Platte"], ["edge", "Kante"]].map(([value, label]) => (
                                <button key={value} type="button" aria-pressed={kind === value}
                                    onClick={() => { setKind(value); setError(""); }}
                                    className={kind === value ? primaryClass : secondaryClass}>{label}</button>
                            ))}
                        </div>
                    )}
                    {editingLinkedEdge || kind === "edge"
                        ? <MaterialFields kind="edge" draft={editingLinkedEdge ? linkedDraft : edge}
                            setDraft={editingLinkedEdge ? setLinkedDraft : setEdge} suppliers={suppliers} />
                        : <MaterialFields kind="plate" draft={plate} setDraft={setPlate} suppliers={suppliers} />}
                    {!editingLinkedEdge && kind === "plate" && (
                        <div className="flex flex-wrap items-center gap-3 border-t border-gray-700 pt-4">
                            {material?.edgeMaterialId ? (
                                <p className="text-sm text-gray-300">
                                    Zugeordnete Kante · {[material.edgeMaterialNumber, material.edgeMaterialName].filter(Boolean).join(" · ")}
                                </p>
                            ) : (
                                <>
                                    <button type="button" onClick={openLinkedEdge} className={secondaryClass}>
                                        {edgeToLink ? "Kantendaten bearbeiten" : "+ Kante erstellen"}
                                    </button>
                                    {edgeToLink && (
                                        <>
                                            <span className="text-sm text-gray-300">{edgeToLink.materialNumber} · {edgeToLink.name}</span>
                                            <button type="button" onClick={() => setEdgeToLink(null)} className="text-sm text-gray-400 hover:text-white">
                                                Kante aus Entwurf entfernen
                                            </button>
                                        </>
                                    )}
                                </>
                            )}
                        </div>
                    )}
                </fieldset>
                {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
                <footer className="flex flex-wrap justify-end gap-3">
                    {material && onDeleted && !editingLinkedEdge && (
                        <button type="button" className="ui-button ui-button--danger mr-auto" disabled={busy}
                            onClick={() => setConfirmDelete(true)}>{deleteLabel}</button>
                    )}
                    <button type="button" disabled={busy} onClick={cancel} className={secondaryClass}>Abbrechen</button>
                    <button type="submit" disabled={busy} className={primaryClass}>
                        {editingLinkedEdge ? "Kante übernehmen" : saving ? "Speichert …" : "Material speichern"}
                    </button>
                </footer>
            </form>
        </dialog>
        {confirmDelete && (
            <ConfirmDialog title={`${deleteLabel}?`} confirmLabel={deleteLabel} busy={deleting}
                onCancel={() => setConfirmDelete(false)} onConfirm={handleDelete}>
                „{material.name}“ wird dauerhaft aus dem Lager gelöscht.
                {isEdge && " Dabei werden die Zuordnungen dieser Kante zu Platten entfernt."}
            </ConfirmDialog>
        )}
    </>;
}

export default MaterialModal;
