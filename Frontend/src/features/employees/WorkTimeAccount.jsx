import { useEffect, useState } from "react";
import axios from "axios";
import { berlinDate } from "@Engine/time-tracking/berlin.js";
import WorkTimePanel from "./WorkTimePanel.jsx";
import {
    absenceLabels, absenceStatus, buttonClass, clock, dayLabel, dayStatus, errorText,
    fieldClass, hoursMinutes, lastDayOfMonth, primaryClass, requestKey, workTimePath, workTimeWrite
} from "./work-time-ui.js";

const movementLabels = {
    day: "Tagesbuchung", "day-correction": "Tageskorrektur", reversal: "Storno zum Tagesabschluss",
    adjustment: "Kontokorrektur", carryover: "Übertrag / Startsaldo", compensatory: "Freizeitausgleich"
};
const card = "rounded-xl border border-slate-700 bg-slate-800 p-4";
const defaultAmount = { date: "", minutes: "", reason: "", kind: "adjustment" };

function AccountEditor({ userId, manager, row, from, onClose, onSaved }) {
    const [draft, setDraft] = useState({ ...defaultAmount, date: row?.date ?? from });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [request, setRequest] = useState(null);
    const set = (key, value) => {
        setDraft(previous => ({ ...previous, [key]: value }));
        setRequest(null);
    };
    const save = async status => {
        setBusy(true);
        setError("");
        const id = request?.status === status ? request.id : requestKey();
        setRequest({ status, id });
        try {
            const path = row ? `/account/${row.id}/review` : "/account";
            const data = row ? { status, version: row.version, reason: draft.reason } : { ...draft, minutes: Number(draft.minutes) };
            await workTimeWrite("post", path, data, userId, id);
            onSaved();
        } catch (problem) {
            setError(errorText(problem));
        } finally {
            setBusy(false);
        }
    };
    return <WorkTimePanel title={row ? "Kontokorrektur prüfen" : manager ? "Kontobuchung erfassen" : "Kontokorrektur beantragen"} busy={busy} onClose={onClose}>
        <form className="space-y-4" onSubmit={event => {
            event.preventDefault();
            void save(row ? event.nativeEvent.submitter?.value : undefined);
        }}>
            {row ? <p>{dayLabel(row.date)} · {hoursMinutes(row.minutes, true)} h · {row.reason}</p> : <>
                {manager && <label className="block text-sm">Buchungstyp
                    <select className={fieldClass} value={draft.kind} onChange={event => set("kind", event.target.value)}>
                        <option value="adjustment">Kontokorrektur</option><option value="carryover">Übertrag / Startsaldo</option>
                    </select>
                </label>}
                <label className="block text-sm">Wertstellungsdatum
                    <input type="date" required className={fieldClass} value={draft.date} onChange={event => set("date", event.target.value)} />
                </label>
                <label className="block text-sm">Minuten (+ / −)
                    <input type="number" required step="1" className={fieldClass} value={draft.minutes} onChange={event => set("minutes", event.target.value)} />
                </label>
            </>}
            <label className="block text-sm">Begründung
                <textarea required maxLength="400" className={fieldClass} value={draft.reason} onChange={event => set("reason", event.target.value)} />
            </label>
            {error && <p role="alert" className="text-rose-200">{error}</p>}
            {row ? <div className="flex flex-wrap gap-2">
                <button value="confirmed" disabled={busy} className={primaryClass}>Bestätigen</button>
                <button value="rejected" disabled={busy} className={buttonClass}>Ablehnen</button>
            </div> : <button disabled={busy} className={primaryClass}>{manager ? "Buchen" : "Einreichen"}</button>}
        </form>
    </WorkTimePanel>;
}

export default function WorkTimeAccount({ date, userId, manager, onDay, onEdit, changed }) {
    const [month, setMonth] = useState(() => date.slice(0, 7));
    const [mode, setMode] = useState("month");
    const [data, setData] = useState(null);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(true);
    const [form, setForm] = useState(null);
    const [filter, setFilter] = useState("all");
    const [retry, setRetry] = useState(0);
    const from = mode === "year" ? `${month.slice(0, 4)}-01-01` : `${month}-01`;
    const to = mode === "year" ? `${month.slice(0, 4)}-12-31` : lastDayOfMonth(month);
    useEffect(() => {
        const controller = new AbortController();
        axios.get(`${workTimePath}/account`, { params: { userId, from, to }, signal: controller.signal, skipOfflineCache: true }).then(({ data: result }) => {
            if (controller.signal.aborted) return;
            setData(result);
            setError("");
            setBusy(false);
        }).catch(problem => {
            if (controller.signal.aborted) return;
            setError(errorText(problem));
            setBusy(false);
        });
        return () => controller.abort();
    }, [userId, from, to, retry, changed]);
    const refresh = () => { setBusy(true); setRetry(value => value + 1); };
    const updatePeriod = (value, nextMode = mode) => {
        setMonth(value);
        setMode(nextMode);
        setBusy(true);
    };
    const ready = !busy && data?.from === from && data?.to === to;
    const movements = ready ? data.movements.filter(item => filter === "all" || item.status === filter) : [];
    const absences = ready ? [...new Map(data.days.flatMap(day => day.absences.filter(item => item.status !== "cancelled")
        .map(item => [item.id, { ...item, date: day.date }]))).values()] : [];
    const today = berlinDate(new Date());
    const editDate = today >= from && today <= to ? today : from;
    return <section className="space-y-4" aria-label="Zeitkonto">
        <div className={`${card} flex flex-wrap items-end gap-3`}>
            <label className="text-sm">Zeitraum
                <select className={fieldClass} value={mode} onChange={event => updatePeriod(month, event.target.value)}>
                    <option value="month">Monat</option><option value="year">Jahr</option>
                </select>
            </label>
            <label className="text-sm">{mode === "month" ? "Monat" : "Jahr"}
                {mode === "month" ? <input type="month" className={fieldClass} value={month}
                    onChange={event => { if (/^\d{4}-\d{2}$/.test(event.target.value)) updatePeriod(event.target.value); }} />
                    : <select className={fieldClass} value={month.slice(0, 4)} onChange={event => updatePeriod(`${event.target.value}-01`)}>
                        {Array.from({ length: 16 }, (_, index) => Number(today.slice(0, 4)) + 3 - index).map(year => <option key={year}>{year}</option>)}
                    </select>}
            </label>
            <button type="button" className={buttonClass} onClick={() => onEdit(editDate, "work", { correction: true })}>Arbeitszeit nachtragen</button>
            <button type="button" className={buttonClass} onClick={() => onEdit(editDate, "absence", { absenceKind: "compensatory" })}>Freizeitausgleich</button>
            <button type="button" className={buttonClass} onClick={() => onEdit(editDate, "absence", { absenceKind: "vacation" })}>Urlaub</button>
            <button type="button" className={buttonClass} onClick={() => setForm({})}>{manager ? "Kontobuchung erfassen" : "Kontokorrektur beantragen"}</button>
        </div>
        {error && <p role="alert" className={card}>{error} <button type="button" className={buttonClass} onClick={refresh}>Neu laden</button></p>}
        {busy && !error && <p role="status">Zeitkonto wird geladen …</p>}
        {ready && <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[
                    ["Zeitkontostand", `${hoursMinutes(data.closingMinutes, true)} h`],
                    ["Resturlaub", data.vacation ? `${new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 }).format(data.vacation.remainingDays)} Tage` : "–"],
                    ["Bestätigte Nettozeit", `${hoursMinutes(data.netMinutes)} h`],
                    ["Sollzeit", `${hoursMinutes(data.targetMinutes)} h`]
                ].map(([label, value]) => <dl key={label} className={card}>
                    <dt className="text-sm text-slate-300">{label}</dt><dd className="text-2xl font-semibold tabular-nums">{value}</dd>
                </dl>)}
            </div>
            <div className={card}>
                <dl className="flex flex-wrap gap-x-6 gap-y-3 text-sm">
                    {[["Anfangssaldo", data.openingMinutes], ["Ist-Differenz bestätigter Tage", data.workedDifferenceMinutes],
                        ["Freizeitausgleich", -data.compensatoryMinutes], ["Kontokorrekturen und Überträge", data.adjustmentMinutes]]
                        .map(([label, value]) => <div key={label}><dt className="text-slate-300">{label}</dt><dd>{hoursMinutes(value, true)} h</dd></div>)}
                </dl>
                {data.pendingDays > 0 && <p className="mt-3 text-sm text-amber-200">{data.pendingDays} erfasste Tage warten auf Bestätigung.</p>}
            </div>
            <div className={card}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                    <h2 className="font-semibold">Kontobewegungen</h2>
                    <label className="flex items-center gap-2 text-sm">Status
                        <select className={fieldClass} value={filter} onChange={event => setFilter(event.target.value)}>
                            <option value="all">Alle</option><option value="requested">Beantragt</option>
                            <option value="confirmed">Bestätigt</option><option value="rejected">Abgelehnt</option>
                        </select>
                    </label>
                </div>
                {!movements.length && <p className="text-sm text-slate-300">Keine Kontobewegungen im Zeitraum.</p>}
                <ul className="divide-y divide-slate-700">
                    {movements.map(row => <li key={row.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                        <button type="button" className={buttonClass} onClick={() => onDay(row.date)}>{dayLabel(row.date)}</button>
                        <span className="min-w-32 flex-1">{movementLabels[row.kind]} <span className="block text-xs text-slate-300">{row.reason}</span></span>
                        <span className="tabular-nums">{hoursMinutes(row.minutes, true)} h</span>
                        <span className="text-slate-300">{absenceStatus[row.status]}</span>
                        {manager && row.status === "requested" && <button type="button" className={buttonClass} onClick={() => setForm({ row })}>Prüfen</button>}
                    </li>)}
                </ul>
            </div>
            {absences.length > 0 && <div className={card}>
                <h2 className="mb-2 font-semibold">Abwesenheiten</h2>
                <ul className="divide-y divide-slate-700">
                    {absences.map(item => <li key={item.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                        <span className="flex-1">{absenceLabels[item.kind]} · {dayLabel(berlinDate(item.startAt))} – {dayLabel(berlinDate(+new Date(item.endAt) - 1))}</span>
                        <span>{absenceStatus[item.status]}</span>
                        {manager && item.version && <button type="button" className={buttonClass} onClick={() =>
                            onEdit(item.date, "absence", { entry: item })}>{item.status === "requested" ? "Prüfen" : "Öffnen"}</button>}
                    </li>)}
                </ul>
            </div>}
            {manager && <div className={`${card} overflow-x-auto`}>
                <h2 className="mb-2 font-semibold">Tagesnachweise</h2>
                <table className="min-w-full text-left text-sm">
                    <thead><tr>{["Tag", "Beginn", "Ende", "Pausen", "Netto", "Soll", "Differenz", "Status"].map(label =>
                        <th key={label} scope="col" className="px-2 py-1">{label}</th>)}</tr></thead>
                    <tbody>{data.days.map(day => <tr key={day.date} className="border-t border-slate-700">
                        <td><button type="button" className={buttonClass} onClick={() => onDay(day.date)}>{dayLabel(day.date)}</button></td>
                        {[clock(day.startAt), clock(day.endAt), hoursMinutes(day.breakMinutes), day.workRecorded ? hoursMinutes(day.netMinutes) : "–",
                            hoursMinutes(day.targetMinutes), day.workRecorded ? hoursMinutes(day.differenceMinutes, true) : "–",
                            day.needsReconfirmation ? "Erneut prüfen" : dayStatus[day.status]].map((value, index) =>
                            <td key={index} className="px-2 py-1">{value}</td>)}
                    </tr>)}</tbody>
                </table>
            </div>}
        </>}
        {form && <AccountEditor from={editDate} userId={userId} manager={manager} row={form.row}
            onClose={() => setForm(null)} onSaved={() => { setForm(null); refresh(); }} />}
    </section>;
}
