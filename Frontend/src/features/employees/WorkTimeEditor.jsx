import { useState } from "react";
import axios from "axios";
import { addDays, berlinInstants, berlinLocal, MINUTE } from "@Engine/time-tracking/berlin.js";
import { CUSTOM_WORK_TYPE_ID, getWorkTypeLabel } from "../../shared/settings/company-settings.js";
import WorkTimePanel from "./WorkTimePanel.jsx";
import {
    absenceLabels, absenceStatus, assignSegments, buttonClass, errorText,
    fieldClass, lastBookedEnd, primaryClass, requestKey, wallInstant, workTimeWrite
} from "./work-time-ui.js";

const kinds = { project: "Projektzeit", work: "Arbeitszeit", break: "Pause", absence: "Abwesenheit" };

export function TimeField({ label, value, choice, original, onChange, onChoice }) {
    const ambiguous = berlinInstants(value).length > 1;
    return <div>
        <label className="block text-sm">{label}
            <input required type="datetime-local" value={value} onChange={event => onChange(event.target.value)} className={fieldClass} />
        </label>
        {ambiguous && <label className="mt-2 block text-sm">Zeitumstellung · {label}
            <select className={fieldClass} value={choice ?? (original && berlinLocal(original) === value ? "original" : "")}
                onChange={event => onChoice(event.target.value === "" || event.target.value === "original" ? null : event.target.value)}>
                <option value="">Stunde wählen</option>
                {original && berlinLocal(original) === value && <option value="original">Gespeicherte Stunde</option>}
                <option value="0">Erste Stunde (MESZ)</option>
                <option value="1">Zweite Stunde (MEZ)</option>
            </select>
        </label>}
    </div>;
}

export default function WorkTimeEditor({ editor, day, userId, manager, projects, workTypes, onClose, onSaved }) {
    const { entry, openEntry } = editor;
    const initialKind = editor.kind ?? "project";
    const originalStart = entry?.startAt ?? entry?.original?.startedAt ?? entry?.startedAt;
    const originalEnd = entry?.endAt ?? entry?.original?.endedAt ?? entry?.endedAt;
    const allDayEnd = originalEnd ? addDays(berlinLocal(originalEnd).slice(0, 10), -1) : day.date;
    const begin = day.plan?.enabled ? day.plan.start : "08:00";
    const defaultStartAt = editor.startAt ?? lastBookedEnd(day);
    const referenceStart = originalStart ?? defaultStartAt;
    const fallbackStart = initialKind === "break" ? day.plan?.breaks?.[0]?.start ?? "12:00" : begin;
    const initialStart = referenceStart ? berlinLocal(referenceStart) : `${day.date}T${fallbackStart}`;
    const suggestedEnd = (type, start) => {
        const plannedEnd = day.plan?.enabled ? day.plan.end : "16:00";
        const defaultEnd = `${day.date}T${type === "break" ? day.plan?.breaks?.[0]?.end ?? "12:30" : plannedEnd}`;
        if (defaultEnd > start && (type !== "break" || !defaultStartAt)) return defaultEnd;
        const instant = berlinInstants(start)[0];
        return instant ? berlinLocal(+instant + (type === "break" ? 15 : 30) * MINUTE) : "";
    };
    const initialEnd = originalEnd || editor.endAt ? berlinLocal(originalEnd ?? editor.endAt) : suggestedEnd(initialKind, initialStart);
    const [kind, setKind] = useState(initialKind);
    const [draft, setDraft] = useState({
        start: initialStart,
        end: initialEnd,
        startChoice: null, endChoice: null, reason: "", label: entry?.label ?? "", note: entry?.note ?? "",
        duration: entry?.duration ?? "", projectId: entry?.projectId ?? "",
        workType: entry?.customWorkType ? CUSTOM_WORK_TYPE_ID : entry?.workType ?? workTypes[0]?.id ?? CUSTOM_WORK_TYPE_ID,
        customWorkType: entry?.customWorkType ?? "", absenceKind: entry?.kind ?? editor.absenceKind ?? "vacation",
        allowNegative: false, allDay: entry?.allDay ?? true, from: initialStart.slice(0, 10), to: allDayEnd, split: false
    });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [deleting, setDeleting] = useState(false);
    const [request, setRequest] = useState(null);
    const update = (key, value) => {
        setDraft(previous => ({ ...previous, [key]: value, ...(key === "start" || key === "end" ? { [`${key}Choice`]: null } : {}) }));
        setRequest(null);
    };
    const lockedAbsence = kind === "absence" && (entry?.source === "calendar" || (entry?.status === "confirmed" && !manager));
    const versioned = { version: entry?.version, reason: draft.reason };
    const startAt = () => wallInstant(draft.start, draft.startChoice, referenceStart);
    const endAt = () => wallInstant(draft.end, draft.endChoice, originalEnd);
    const duration = (() => {
        try {
            return Math.floor((endAt() - startAt()) / MINUTE);
        } catch {
            return "";
        }
    })();
    const idempotentWrite = (method, path, body) => {
        const key = `${method}:${path}`;
        const id = request?.key === key ? request.id : requestKey();
        setRequest({ key, id });
        return workTimeWrite(method, path, body, userId, id);
    };
    const save = async action => {
        if (busy) return;
        setBusy(true);
        setError("");
        try {
            if (openEntry) {
                const start = startAt();
                const segments = draft.split ? assignSegments(start, openEntry.duration, day.netIntervals) : [{
                    startTime: start.toISOString(),
                    endTime: new Date(+start + openEntry.duration * MINUTE).toISOString(),
                    duration: openEntry.duration
                }];
                await axios.patch(`/api/time/${openEntry.id}/assign`, { segments });
            } else if (kind === "project") {
                if (action === "delete") await axios.delete(`/api/time/${entry.id}`);
                else {
                    if (endAt() <= startAt()) throw new Error("Das Ende muss nach dem Beginn liegen.");
                    const projectData = {
                        startTime: startAt().toISOString(), endTime: endAt().toISOString(),
                        projectId: draft.projectId, workType: draft.workType,
                        customWorkType: draft.workType === CUSTOM_WORK_TYPE_ID ? draft.customWorkType : null, userId
                    };
                    if (entry?.id) await axios.patch(`/api/time/${entry.id}`, projectData);
                    else await idempotentWrite("post", "/projects", projectData);
                }
            } else {
                const base = kind === "absence" ? "/absences" : "/intervals";
                const path = entry ? `${base}/${entry.id}` : base;
                if (action === "delete") await idempotentWrite("delete", path, versioned);
                else if (action === "confirmed" || action === "rejected") {
                    await idempotentWrite("post", `${path}/review`, { ...versioned, status: action, allowNegative: draft.allowNegative });
                } else {
                    const timing = kind === "absence" && draft.allDay ? { from: draft.from, to: draft.to } : {
                        startTime: startAt().toISOString(), endTime: endAt().toISOString()
                    };
                    const body = kind === "absence"
                        ? { ...timing, ...versioned, kind: draft.absenceKind, allDay: draft.allDay, allowNegative: draft.allowNegative, note: draft.absenceKind === "sick" ? null : draft.note }
                        : { ...timing, ...versioned, kind, label: draft.label };
                    await idempotentWrite(entry ? "patch" : "post", path, body);
                }
            }
            onSaved();
        } catch (problem) {
            setError(errorText(problem));
        } finally {
            setBusy(false);
        }
    };
    const chooseDuration = value => {
        try {
            if (value !== "" && Number(value) > 0) update("end", berlinLocal(+startAt() + Number(value) * MINUTE));
        } catch (problem) {
            setError(errorText(problem));
        }
    };

    return <WorkTimePanel title={openEntry ? "Offene Projektzeit zuordnen" : entry ? `${kinds[kind]} bearbeiten` : "Eintrag erfassen"}
        busy={busy} onClose={onClose}>
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); void save("save"); }}>
            {openEntry ? <>
                <p>{openEntry.project?.title || "Ohne Projekt"} · {getWorkTypeLabel(workTypes, openEntry.workType, openEntry.customWorkType)} · {openEntry.duration} min</p>
                <TimeField label="Beginn der Zuordnung" value={draft.start} choice={draft.startChoice} original={referenceStart}
                    onChange={value => update("start", value)} onChoice={value => update("startChoice", value)} />
                <label className="flex items-center gap-2 min-h-11">
                    <input type="checkbox" checked={draft.split} onChange={event => update("split", event.target.checked)} />
                    Über erfasste Arbeitsphasen verteilen
                </label>
            </> : <>
                {!entry && <label className="block text-sm">Eintragsart
                    <select className={fieldClass} value={kind} onChange={event => {
                        const nextKind = event.target.value;
                        if (draft.end === suggestedEnd(kind, draft.start)) update("end", suggestedEnd(nextKind, draft.start));
                        setKind(nextKind);
                    }}>
                        {Object.entries(kinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                </label>}
                {kind === "project" && <>
                    <label className="block text-sm">Projekt
                        <select className={fieldClass} value={draft.projectId} onChange={event => update("projectId", event.target.value)}>
                            <option value="">Ohne Projekt</option>
                            {entry?.projectId && !projects.some(project => project.id === entry.projectId)
                                && <option value={entry.projectId}>{entry.project?.title ?? "Bisheriges Projekt"}</option>}
                            {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
                        </select>
                    </label>
                    <label className="block text-sm">Tätigkeit
                        <select className={fieldClass} value={draft.workType} onChange={event => update("workType", event.target.value)}>
                            {workTypes.map(type => <option key={type.id} value={type.id}>{type.label}</option>)}
                            <option value={CUSTOM_WORK_TYPE_ID}>Eigene Tätigkeit</option>
                        </select>
                    </label>
                    {draft.workType === CUSTOM_WORK_TYPE_ID && <label className="block text-sm">Eigene Tätigkeit
                        <input required className={fieldClass} value={draft.customWorkType} onChange={event => update("customWorkType", event.target.value)} />
                    </label>}
                </>}
                {kind === "absence" && <>
                    <label className="block text-sm">Abwesenheit
                        <select disabled={lockedAbsence} className={fieldClass} value={draft.absenceKind} onChange={event => update("absenceKind", event.target.value)}>
                            {Object.entries(absenceLabels).filter(([key]) => manager || !["company-closed", "holiday"].includes(key) || key === entry?.kind)
                                .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                        </select>
                    </label>
                    {entry && <p className="text-sm text-sky-200">Status {absenceStatus[entry.status]}</p>}
                    <label className="flex min-h-11 items-center gap-2">
                        <input disabled={lockedAbsence} type="checkbox" checked={draft.allDay} onChange={event => update("allDay", event.target.checked)} /> Ganztägig
                    </label>
                </>}
                <fieldset disabled={lockedAbsence} className="grid gap-3 sm:grid-cols-2">
                    {kind === "absence" && draft.allDay ? <>
                        <label className="block text-sm">Von
                            <input required type="date" className={fieldClass} value={draft.from} onChange={event => update("from", event.target.value)} />
                        </label>
                        <label className="block text-sm">Bis einschließlich
                            <input required type="date" className={fieldClass} value={draft.to} onChange={event => update("to", event.target.value)} />
                        </label>
                    </> : <>
                        <TimeField label="Beginn" value={draft.start} choice={draft.startChoice} original={referenceStart}
                            onChange={value => update("start", value)} onChoice={value => update("startChoice", value)} />
                        <TimeField label="Ende" value={draft.end} choice={draft.endChoice} original={originalEnd}
                            onChange={value => update("end", value)} onChoice={value => update("endChoice", value)} />
                        <label className="block text-sm">Dauer in Minuten
                            <input type="number" min="1" max="1440" className={fieldClass} value={duration} onChange={event => chooseDuration(event.target.value)} />
                        </label>
                    </>}
                </fieldset>
                {["work", "break"].includes(kind) && <label className="block text-sm">{kind === "work" ? "Hinweis" : "Pausenbezeichnung"}
                    <input maxLength="150" className={fieldClass} value={draft.label} onChange={event => update("label", event.target.value)} />
                </label>}
                {kind === "absence" && manager && draft.absenceKind === "compensatory" && <label className="flex min-h-11 items-center gap-2">
                    <input type="checkbox" checked={draft.allowNegative} onChange={event => update("allowNegative", event.target.checked)} />
                    Negativen Zeitkontostand freigeben
                </label>}
                {kind === "absence" && draft.absenceKind !== "sick" && !lockedAbsence && <label className="block text-sm">Notiz
                    <input maxLength="400" className={fieldClass} value={draft.note} onChange={event => update("note", event.target.value)} />
                </label>}
                {kind !== "project" && !lockedAbsence && (entry || day.lastConfirmedAt || editor.correction)
                    && <label className="block text-sm">Begründung
                        <textarea maxLength="400" className={fieldClass} value={draft.reason} onChange={event => update("reason", event.target.value)} />
                    </label>}
            </>}
            {error && <p role="alert" className="rounded-lg bg-rose-950/60 p-3 text-sm text-rose-200">{error}</p>}
            {!lockedAbsence && <div className="flex flex-wrap gap-2">
                <button disabled={busy} className={primaryClass}>{openEntry ? "Zuordnen" : "Speichern"}</button>
                <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>Abbrechen</button>
                {kind === "absence" && manager && entry?.status === "requested" && <>
                    <button type="button" className={buttonClass} disabled={busy} onClick={() => save("confirmed")}>Bestätigen</button>
                    <button type="button" className={buttonClass} disabled={busy} onClick={() => save("rejected")}>Ablehnen</button>
                </>}
                {entry && <button type="button" className={`${buttonClass} text-rose-200`} disabled={busy}
                    onClick={() => deleting ? save("delete") : setDeleting(true)}>{deleting ? "Löschen bestätigen" : "Löschen"}</button>}
            </div>}
        </form>
    </WorkTimePanel>;
}
