import { useEffect, useRef, useState } from "react";
import { isPartGroup, visiblePartList } from "@Engine/shared/part-list.js";
import PlateEdgeIcon from "./PlateEdgeIcon.jsx";
import PartEditDialog from "./PartEditDialog.jsx";
import GroupEditDialog from "./GroupEditDialog.jsx";
import {
    addPosition, duplicatePart, movePosition, newGroup, newPart, removePosition, reorderPosition, updatePosition
} from "./partListActions.js";

const actionClass = "rounded px-2 py-1 text-sm text-gray-200 hover:bg-gray-700 disabled:opacity-40";
const iconButtonClass = "inline-flex size-9 items-center justify-center rounded-md text-gray-200 hover:bg-gray-700 disabled:opacity-40";
const menuButtonClass = "min-h-9 rounded-md bg-[var(--theme-surface-subtle)] px-3 py-1.5 text-left text-sm font-medium transition-colors enabled:hover:bg-[var(--theme-surface-muted)] disabled:opacity-40";
const menuActionClass = `${menuButtonClass} theme-text-primary`;

function PositionActions({ part, parent, groups, rows, disabled, onEdit, onChange, onDelete, parts }) {
    const [open, setOpen] = useState(false);
    const menuRef = useRef(null);
    const toggleRef = useRef(null);
    const group = isPartGroup(part);
    const label = part.Objektname || (group ? "Gruppe" : "Bauteil");
    const index = rows.indexOf(part);

    useEffect(() => {
        if (!open) return;
        const closeOnOutsideClick = event => {
            if (!menuRef.current?.contains(event.target)) setOpen(false);
        };
        const closeOnEscape = event => {
            if (event.key !== "Escape") return;
            setOpen(false);
            toggleRef.current?.focus();
        };
        document.addEventListener("click", closeOnOutsideClick, true);
        document.addEventListener("keydown", closeOnEscape);
        return () => {
            document.removeEventListener("click", closeOnOutsideClick, true);
            document.removeEventListener("keydown", closeOnEscape);
        };
    }, [open]);

    const action = next => {
        setOpen(false);
        void onChange(next);
    };

    return <div className="flex items-center justify-end gap-1">
        <button type="button" className={iconButtonClass} disabled={disabled} onClick={onEdit}
            aria-label={`${label} bearbeiten`} title={`${label} bearbeiten`}>
            <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                <path d="m4 20 4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z" />
            </svg>
        </button>
        <div ref={menuRef} className="relative">
            <button ref={toggleRef} type="button" className={`${iconButtonClass} text-xl`} disabled={disabled} aria-expanded={open} aria-label={`Aktionen für ${label}`}
                onClick={() => setOpen(previous => !previous)}>⋯</button>
            {open && <div className="absolute right-0 top-full z-10 mt-1 grid w-72 max-w-[calc(100vw-2rem)] gap-1.5 rounded-xl border border-gray-600 bg-gray-900 p-3 text-left shadow-lg">
                {!group && <button type="button" className={menuActionClass} disabled={disabled}
                    onClick={() => action(addPosition(parts, parent, duplicatePart(part, parent)))}>Duplizieren</button>}
                {!group && <label className="px-3 py-1.5 text-xs text-gray-300">Verschieben nach
                    <select className="mt-1.5 block h-10 w-full rounded-md border border-gray-600 bg-gray-800 px-3 text-sm text-gray-100 focus:border-gray-500"
                        value="" disabled={disabled} onChange={event => {
                            const target = groups.find(item => String(item.PID) === event.target.value);
                            action(movePosition(parts, parent, target, part));
                        }}>
                        <option value="" disabled>Ziel wählen</option>
                        {parent && <option value="root">Einzelbauteile</option>}
                        {groups.filter(item => item !== parent).map(item =>
                            <option key={item.PID} value={item.PID}>{item.Objektname || "Gruppe"}</option>)}
                    </select>
                </label>}
                <button type="button" className={menuActionClass} disabled={disabled || index <= 0}
                    onClick={() => action(reorderPosition(parts, parent, part, -1))}>Nach oben</button>
                <button type="button" className={menuActionClass} disabled={disabled || index >= rows.length - 1}
                    onClick={() => action(reorderPosition(parts, parent, part, 1))}>Nach unten</button>
                <button type="button" className={`${menuButtonClass} text-[color:var(--ui-danger)]`} disabled={disabled} onClick={() => {
                    setOpen(false);
                    onDelete();
                }}>{group ? "Gruppe löschen" : "Bauteil löschen"}</button>
            </div>}
        </div>
    </div>;
}

function ManualFlag({ part }) {
    return part.manual ? <span className="ml-2 text-xs text-amber-300" title="Beim Cabinet-/CAD-Update geschützt">
        {part._manualAdded ? "Manuell" : "Festgesetzt"}
    </span> : null;
}

function PartRow({ part, onEdit, highlighted, actions }) {
    return (
        <tr onDoubleClick={onEdit} aria-current={highlighted || undefined} id={highlighted ? "partlist-focused-part" : undefined}
            className={`border-b border-gray-700/70 hover:bg-gray-700/60 ${highlighted ? "bg-blue-950 ring-1 ring-blue-400" : ""}`}>
            <td data-label="Bauteil" className="break-words px-3 py-2.5">
                {part.Objektname || "Bauteil"}
                {part.Herkunftsobjekt && <span className="ml-2 text-sm text-gray-400">({part.Herkunftsobjekt})</span>}
                <ManualFlag part={part} />
            </td>
            <td data-label="Material" className="break-words px-3 text-gray-300">{part.MID || "–"}</td>
            {["L", "B", "T", "Anzahl"].map((field, index) => <td key={field}
                data-label={index === 3 ? "Menge gesamt" : field} className="text-center tabular-nums">{part[field]}</td>)}
            <td data-label="Kanten" className="py-2 text-center"><PlateEdgeIcon part={part} /></td>
            {actions && <td data-label="Aktionen" className="px-2 py-1">{actions}</td>}
        </tr>
    );
}

export default function PartListEditor({
    parts, onChange, materials, loadingMaterials = false, materialError = "",
    focusedPid, readOnly = false, busy = false, quickEntry = false
}) {
    const [selectedId, setSelectedId] = useState(null);
    const [collapsed, setCollapsed] = useState(() => new Set());
    const [dialog, setDialog] = useState(null);
    const [error, setError] = useState("");
    const [recentMaterial, setRecentMaterial] = useState(null);
    const items = visiblePartList(parts);
    const groups = items.filter(isPartGroup);
    const selection = groups.find(group => group.PID === selectedId);

    useEffect(() => {
        if (focusedPid) document.getElementById("partlist-focused-part")?.scrollIntoView?.({ block: "center" });
    }, [focusedPid, parts]);

    async function apply(next) {
        setError("");
        try {
            await onChange(next);
        } catch (error) {
            setError(error.message || "Die Teileliste konnte nicht gespeichert werden.");
        }
    }

    function confirmRemove(part, parent) {
        const impact = isPartGroup(part)
            ? `Gruppe „${part.Objektname || "Gruppe"}“ mit ${part.Children?.length ?? 0} Bauteilpositionen löschen?`
            : `Bauteil „${part.Objektname || "Bauteil"}“ löschen?`;
        if (window.confirm(impact)) void apply(removePosition(parts, parent, part));
    }

    function partForEntry(parent, latestMaterial) {
        const part = newPart(parent);
        if (!quickEntry) return part;
        const previous = latestMaterial ?? recentMaterial ?? items.flatMap(root => isPartGroup(root) ? (root.Children ?? []) : [root])
            .findLast(row => row.MID);
        if (!previous) return part;
        const { MID, T, Maserung, materialId } = previous;
        return { ...part, MID, T, Maserung, ...(materialId && { materialId }) };
    }

    function openPart(parent, part, latestMaterial) {
        if (parent) {
            setCollapsed(previous => {
                if (!previous.has(parent.PID)) return previous;
                const next = new Set(previous);
                next.delete(parent.PID);
                return next;
            });
        }
        setDialog({ kind: "part", part: part ?? partForEntry(parent, latestMaterial), parent, creating: !part });
    }

    function actions(part, parent, edit) {
        return !readOnly && <PositionActions part={part} parent={parent} groups={groups}
            rows={parent?.Children ?? items} parts={parts} disabled={busy} onEdit={edit}
            onChange={apply} onDelete={() => confirmRemove(part, parent)} />;
    }

    function renderPart(part, parent) {
        const onEdit = readOnly || busy ? undefined : () => openPart(parent, part);
        return <PartRow key={part.PID} part={part} onEdit={onEdit}
            highlighted={String(part.PID) === focusedPid} actions={actions(part, parent, onEdit)} />;
    }

    async function persist(value, repeat = false) {
        const { part, parent, creating } = dialog;
        if (creating) {
            await onChange(addPosition(parts, parent, value));
            if (dialog.kind === "group") setSelectedId(value.PID);
            else if (quickEntry) {
                if (value.MID) setRecentMaterial(value);
                if (repeat) openPart(parent, null, value.MID ? value : null);
            }
        } else {
            await onChange(value ? updatePosition(parts, parent, part, value) : removePosition(parts, parent, part));
        }
    }

    return <section data-tour="project-parts-list" aria-label="Teileliste" className="min-w-0">
        {!readOnly && <div className="mb-4 flex flex-wrap items-center gap-2">
            <button type="button" className="ui-button ui-button--primary" disabled={busy}
                onClick={() => openPart()}>Einzelbauteil anlegen</button>
            <button type="button" className="ui-button" disabled={busy}
                onClick={() => setDialog({ kind: "group", part: newGroup(), creating: true })}>Gruppe anlegen</button>
            {selection && <button type="button" className="ui-button" disabled={busy}
                onClick={() => openPart(selection)}>Bauteil in {selection.Objektname || "Gruppe"} anlegen</button>}
        </div>}
        {error && <p className="mb-3 text-sm text-red-300" role="alert">{error}</p>}
        {items.length === 0 ? <p className="rounded-xl border border-gray-700 p-5 text-gray-300">Die Teileliste ist leer.</p> :
            <div className="rounded-xl border border-gray-700 bg-gray-800 pb-2">
                <table className="responsive-card-table w-full table-fixed">
                    <colgroup className="hidden md:table-column-group">
                        <col /><col className="w-[15%]" /><col span={3} className="w-[7%]" />
                        <col className="w-[10%]" /><col className="w-14" />{!readOnly && <col className="w-24" />}
                    </colgroup>
                    <thead className="border-b border-gray-700 bg-gray-900/70 text-sm text-gray-300">
                        <tr>
                            <th scope="col" className="px-3 py-3 text-left">Bauteil</th>
                            <th scope="col" className="px-3 text-left">Material</th>
                            {["L", "B", "T", "Menge gesamt", "Kanten"].map(label => <th key={label} scope="col">{label}</th>)}
                            {!readOnly && <th className="sr-only" scope="col">Aktionen</th>}
                        </tr>
                    </thead>
                    {items.map(root => {
                        if (!isPartGroup(root)) return <tbody key={root.PID}>{renderPart(root)}</tbody>;
                        const children = root.Children ?? [];
                        const dimensions = [root.L, root.B, root.T];
                        const hasDimensions = dimensions.every(value => Number.isFinite(Number(value)) && Number(value) > 0);
                        const expanded = !collapsed.has(root.PID) || children.some(child => String(child.PID) === focusedPid);
                        return <tbody key={root.PID}>
                            <tr className={`parts-group-heading border-y border-gray-700 ${root === selection ? "bg-blue-950/60" : "bg-gray-900/60"}`}>
                                <td colSpan={readOnly ? 7 : 8} className="px-3 py-2.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                                            <button type="button" className={actionClass} aria-expanded={expanded}
                                                aria-label={`${root.Objektname || "Gruppe"} ${expanded ? "einklappen" : "ausklappen"}`}
                                                onClick={() => setCollapsed(previous => {
                                                    const next = new Set(previous);
                                                    if (next.has(root.PID)) next.delete(root.PID);
                                                    else next.add(root.PID);
                                                    return next;
                                                })}>{expanded ? "▾" : "▸"}</button>
                                            <button type="button" className="break-words text-left font-semibold" aria-pressed={root === selection}
                                                onClick={() => setSelectedId(root === selection ? null : root.PID)}>{root.Objektname || "Gruppe"}</button>
                                            <span className="text-sm text-gray-300">{root.Anzahl ?? 1} × Gruppe · {children.length} Positionen</span>
                                            {hasDimensions && <span className="text-sm text-gray-400">{dimensions.join(" × ")} mm</span>}
                                            <ManualFlag part={root} />
                                        </div>
                                        {actions(root, null, () => setDialog({ kind: "group", part: root }))}
                                    </div>
                                    {root.Notiz && <p className="ml-8 whitespace-pre-wrap text-sm text-gray-300">{root.Notiz}</p>}
                                </td>
                            </tr>
                            {expanded && (children.length ? children.map(child => renderPart(child, root)) : <tr>
                                <td colSpan={readOnly ? 7 : 8} className="px-4 py-2 text-sm text-gray-400">
                                    Leere Gruppe
                                    {!readOnly && <button type="button" className={`${actionClass} ml-2`} disabled={busy}
                                        onClick={() => openPart(root)}>Bauteil anlegen</button>}
                                </td>
                            </tr>)}
                        </tbody>;
                    })}
                </table>
            </div>}
        {dialog?.kind === "part" && <PartEditDialog key={dialog.part.PID} part={dialog.part} mode={dialog.creating ? "create" : "edit"} quickEntry={quickEntry}
            materials={materials} loading={loadingMaterials} materialError={materialError}
            onPersist={persist} onClose={() => setDialog(null)} />}
        {dialog?.kind === "group" && <GroupEditDialog group={dialog.part} creating={dialog.creating}
            onPersist={persist} onClose={() => setDialog(null)} />}
    </section>;
}
