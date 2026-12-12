import { useEffect, useId, useRef, useState } from "react";
import { DEFAULT_INVENTORY_DISPLAY, INVENTORY_SORT_FIELDS, thicknessLabel } from "./inventoryDisplay.js";

const selectClass = "min-w-0 rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100 focus:border-blue-500";

function VisibilityOptions({ label, options, hidden, onChange }) {
    return (
        <fieldset className="min-w-0">
            <legend className="text-sm font-medium">{label}</legend>
            <div className="mt-2 max-h-36 space-y-1 overflow-y-auto rounded-lg border border-gray-700 bg-gray-950/60 p-2">
                {options.map(([value, name]) => (
                    <label key={String(value)} className="flex cursor-pointer items-start gap-2 rounded px-2 py-1 text-sm text-gray-300 hover:bg-gray-800">
                        <input
                            type="checkbox"
                            checked={!hidden.includes(value)}
                            onChange={event => onChange(event.target.checked
                                ? hidden.filter(item => item !== value)
                                : [...hidden, value])}
                            className="mt-1 accent-blue-500"
                        />
                        {name}
                    </label>
                ))}
                {options.length === 0 && <p className="px-2 py-1 text-sm text-gray-400">Keine Einträge</p>}
            </div>
        </fieldset>
    );
}

export default function InventoryDisplayDialog({ settings, options, onApply, onClose }) {
    const [draft, setDraft] = useState(settings);
    const dialogRef = useRef(null);
    const titleId = useId();

    useEffect(() => {
        const dialog = dialogRef.current;
        dialog.showModal();
        return () => { if (dialog.open) dialog.close(); };
    }, []);

    const update = changes => setDraft(previous => ({ ...previous, ...changes }));

    const changeSortField = (index, field) => {
        const sort = [...draft.sort];
        const otherIndex = 1 - index;
        if (field && field === sort[otherIndex].field) {
            [sort[index], sort[otherIndex]] = [sort[otherIndex], sort[index]];
        } else {
            sort[index] = { field, direction: INVENTORY_SORT_FIELDS[field]?.direction ?? "asc" };
        }
        update({ sort });
    };

    return (
        <dialog
            ref={dialogRef}
            aria-labelledby={titleId}
            onCancel={event => { event.preventDefault(); onClose(); }}
            className="fixed inset-0 m-auto max-h-[90dvh] w-11/12 max-w-xl overflow-y-auto rounded-xl border border-gray-700 bg-gray-900 text-gray-100 shadow-xl backdrop:bg-black/70"
        >
            <header className="flex items-center justify-between gap-4 border-b border-gray-700 px-5 py-4">
                <h2 id={titleId} className="text-base font-semibold">Filter und Sortierung</h2>
                <button type="button" aria-label="Schließen" onClick={onClose} className="rounded px-2 text-xl text-gray-400 hover:bg-gray-800 hover:text-white">×</button>
            </header>
            <form
                onSubmit={event => { event.preventDefault(); onApply(draft); }}
                className="space-y-5 px-5 py-4"
            >
                <fieldset className="space-y-2">
                    <legend className="text-sm font-medium">Sortierung innerhalb jeder Kategorie</legend>
                    {draft.sort.map(({ field, direction }, index) => (
                        <div key={index} className="grid grid-cols-2 gap-3">
                            <label className="flex flex-col gap-1 text-xs text-gray-400">
                                {index === 0 ? "Erste Regel" : "Zweite Regel"}
                                <select value={field} onChange={event => changeSortField(index, event.target.value)} className={selectClass}>
                                    {index === 1 && <option value="">Keine zweite Regel</option>}
                                    {Object.entries(INVENTORY_SORT_FIELDS).map(([key, { label }]) => (
                                        <option key={key} value={key} disabled={index === 1 && key === draft.sort[0].field}>{label}</option>
                                    ))}
                                </select>
                            </label>
                            <label className="flex flex-col gap-1 text-xs text-gray-400">
                                {index === 0 ? "Richtung der ersten Regel" : "Richtung der zweiten Regel"}
                                <select
                                    value={direction}
                                    disabled={!field}
                                    onChange={event => {
                                        const sort = draft.sort.map((rule, position) => position === index
                                            ? { ...rule, direction: event.target.value }
                                            : rule);
                                        update({ sort });
                                    }}
                                    className={`${selectClass} disabled:opacity-40`}
                                >
                                    <option value="asc">Kleinster Wert zuerst</option>
                                    <option value="desc">Größter Wert zuerst</option>
                                </select>
                            </label>
                        </div>
                    ))}
                </fieldset>

                <label className="flex items-center gap-2 border-t border-gray-700 pt-4 text-sm">
                    <input type="checkbox" checked={draft.showZeroStock} onChange={event => update({ showZeroStock: event.target.checked })} className="accent-blue-500" />
                    Materialien ohne Lagerbestand anzeigen
                </label>
                <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={draft.showEdges} onChange={event => update({ showEdges: event.target.checked })} className="accent-blue-500" />
                    Kanten als eigene Artikel anzeigen
                </label>
                <div className="grid gap-4 sm:grid-cols-2">
                    <VisibilityOptions
                        label="Materialstärken anzeigen"
                        options={options.thicknesses.map(value => [value, thicknessLabel(value)])}
                        hidden={draft.hiddenThicknesses}
                        onChange={hiddenThicknesses => update({ hiddenThicknesses })}
                    />
                    <VisibilityOptions
                        label="Dekore und Kategorien anzeigen"
                        options={options.categories}
                        hidden={draft.hiddenCategories}
                        onChange={hiddenCategories => update({ hiddenCategories })}
                    />
                </div>
                <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-700 pt-4">
                    <button type="button" onClick={() => setDraft(DEFAULT_INVENTORY_DISPLAY)} className="rounded-lg px-3 py-2 text-sm text-gray-300 hover:bg-gray-800">
                        Zurücksetzen
                    </button>
                    <button type="submit" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500">
                        Anwenden
                    </button>
                </footer>
            </form>
        </dialog>
    );
}
