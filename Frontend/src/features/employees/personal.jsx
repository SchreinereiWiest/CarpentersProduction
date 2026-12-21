import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import axios from "axios";
import { addDays, berlinDate, calendarWeek, mondayOf } from "@Engine/time-tracking/berlin.js";
import { useAuth } from "../../app/providers/AuthContext.js";
import SideBar from "../../shared/components/sideBar.jsx";
import useCompanySettings from "../../shared/hooks/useCompanySettings.js";
import { getWorkTypeLabel } from "../../shared/settings/company-settings.js";
import WorkTimePanel from "./WorkTimePanel.jsx";
import WorkTimeEditor from "./WorkTimeEditor.jsx";
import WorkTimeDraft from "./WorkTimeDraft.jsx";
import WorkTimeSnap from "./WorkTimeSnap.jsx";
import { useWorkTimeSnap } from "./useWorkTimeSnap.js";
import WorkTimeAccount from "./WorkTimeAccount.jsx";
import WorkScheduleEditor from "./WorkScheduleEditor.jsx";
import {
    absenceLabels, absenceStatus, buttonClass, clock, dayLabel, dayStatus, errorText,
    fieldClass, hoursMinutes, minuteLabel, primaryClass, rangeClock, requestKey, timeWarnings, workTimePath, workTimeWrite
} from "./work-time-ui.js";

const LegacyWorkWeek = lazy(() => import("./LegacyWorkWeek.jsx"));
const tabs = { today: "Heute", week: "Woche", account: "Zeitkonto" };
const card = "rounded-xl border border-slate-700 bg-slate-800 p-4";
const labels = { work: "Arbeit", break: "Pause", project: "Projektzeit", gap: "Ungeklärter Zeitraum" };
const rowColors = { work: "border-emerald-500", break: "border-amber-400", project: "border-sky-400", gap: "border-slate-500", "project-gap": "work-time-gap", absence: "border-violet-400" };

function useWeek(week, userId) {
    const [state, setState] = useState(null);
    const [error, setError] = useState("");
    const [refresh, setRefresh] = useState(0);
    const reload = useCallback(() => setRefresh(previous => previous + 1), []);
    useEffect(() => {
        if (!userId) return undefined;
        const controller = new AbortController();
        axios.get(`${workTimePath}/days`, {
            params: { userId, from: week, to: addDays(week, 6) }, signal: controller.signal, skipOfflineCache: true
        }).then(({ data }) => {
            if (controller.signal.aborted) return;
            setState(data);
            setError("");
        }).catch(problem => {
            if (!controller.signal.aborted) setError(errorText(problem));
        });
        return () => controller.abort();
    }, [week, userId, refresh]);
    useEffect(() => {
        window.addEventListener("focus", reload);
        return () => window.removeEventListener("focus", reload);
    }, [reload]);
    return { data: state?.from === week && state.employee.id === userId ? state : null, error, reload };
}

function timelineRows(day, settings) {
    const intervals = day.intervals.map(entry => ({
        kind: entry.kind, entry, startAt: entry.portion?.startAt ?? entry.startAt,
        endAt: entry.endAt ? entry.portion?.endAt : null, title: labels[entry.kind], detail: entry.label
    }));
    const projects = day.projects.map(entry => ({
        kind: "project", entry, startAt: entry.startedAt, endAt: entry.endedAt, title: entry.project?.title || "Ohne Projekt",
        detail: [getWorkTypeLabel(settings.workTypes, entry.workType, entry.customWorkType), entry.snapId && "Snap aktiv"].filter(Boolean).join(" · ")
    }));
    const unassigned = (day.projectGaps ?? []).map(gap => ({
        ...gap, date: day.date, kind: "project-gap", title: gap.covered ? "Projektlücke" : "Ungeklärte Lücke",
        detail: `${minuteLabel(gap.minutes)} min`
    }));
    const gaps = day.gaps.filter(gap => !unassigned.some(projectGap =>
        Date.parse(gap.startAt) < Date.parse(projectGap.endAt) && Date.parse(gap.endAt) > Date.parse(projectGap.startAt)
    )).map(gap => ({ kind: "gap", date: day.date, ...gap, title: labels.gap }));
    const absences = day.absences.map(entry => ({
        kind: "absence", entry, startAt: entry.startAt, endAt: entry.endAt, title: absenceLabels[entry.kind],
        detail: absenceStatus[entry.status], allDay: entry.allDay
    }));
    return [...intervals, ...projects, ...gaps, ...unassigned, ...absences].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
}

function TimeRow({ row, onOpen, compact }) {
    const dateTime = row.allDay ? "Ganztägig" : `${clock(row.startAt)} – ${row.endAt ? rangeClock(row.date, row.endAt) : "läuft"}`;
    const content = <>
        <span className="block font-medium break-words">{row.title}</span>
        <span className="block text-xs text-slate-300">{dateTime}{row.detail && ` · ${row.detail}`}</span>
    </>;
    const className = `block min-h-11 w-full rounded-md border-l-4 bg-slate-950/60 p-2 text-left ${rowColors[row.kind]}`;
    return onOpen && (row.entry || row.kind.endsWith("gap"))
        ? <button type="button" className={`${className} hover:bg-slate-700`} onClick={onOpen}>{content}</button>
        : <div className={`${className} ${compact ? "text-xs" : ""}`}>{content}</div>;
}

function DayStats({ day }) {
    return <dl className="grid grid-cols-3 gap-3 rounded-lg bg-slate-950/60 p-3">
        {[
            ["Beginn", clock(day.startAt)], ["Ende", clock(day.endAt)],
            ["Netto", day.workRecorded ? hoursMinutes(day.netMinutes) : "–"]
        ].map(([label, value]) => <div key={label}>
            <dt className="text-xs text-slate-300">{label}</dt>
            <dd className="text-xl font-semibold tabular-nums sm:text-2xl">{value}</dd>
        </div>)}
    </dl>;
}

export function DayConfirmation({ day, userId, manager, onSaved, onClose, onSnap, onReload, onBooked }) {
    const [checked, setChecked] = useState(false);
    const [booking, setBooking] = useState(false);
    const [booked, setBooked] = useState(false);
    const [reason, setReason] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [id] = useState(() => requestKey());
    const warnings = [...day.blocking, ...day.review];
    const approvalByManager = day.managementConfirmationRequired && !manager;
    const confirmable = !approvalByManager && day.status !== "confirmed" && !day.blocking.length && (day.workRecorded || day.confirmedAbsence);
    const submit = async event => {
        event.preventDefault();
        setBusy(true);
        setError("");
        try {
            await workTimeWrite("post", `/days/${day.date}/${day.status === "confirmed" ? "reopen" : "confirm"}`, { revision: day.revision, reason, acknowledge: checked }, userId, id);
            onSaved();
        } catch (problem) {
            setError(errorText(problem));
        } finally {
            setBusy(false);
        }
    };
    const showDraft = day.status !== "confirmed" && day.workDraft && !day.workDraft.hasOpenIntervals
        && (day.workDraft.intervals.length > 0 || day.workDraft.gaps.length > 0);

    return <WorkTimePanel title={`Tagesabschluss · ${dayLabel(day.date)}`} busy={busy || booking} onClose={onClose}>
        <div className="space-y-4">
            {showDraft && <WorkTimeDraft key={day.workDraft.fingerprint} day={day} userId={userId} onReload={onReload}
                onBusy={setBooking} onBooked={() => { setBooked(true); setChecked(false); onBooked(); }} />}
            {booked && <p role="status" className="text-sm ui-accent-text">Arbeitszeit übernommen. Prüfe den aktualisierten Tagesstand.</p>}
            <form className="space-y-4" onSubmit={submit}>
                <DayStats day={day} />
                <p className="text-sm">Pausen {hoursMinutes(day.breakMinutes)} h · Soll {hoursMinutes(day.targetMinutes)} h · Projektzeit {hoursMinutes(day.projectMinutes)} h</p>
                {warnings.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-amber-200">
                    {warnings.map(warning => <li key={warning}>{timeWarnings[warning]}</li>)}
                </ul>}
                {day.unallocatedMinutes > 0 && <p className="text-sm">{hoursMinutes(day.unallocatedMinutes)} h Arbeitszeit ohne Projektzuordnung</p>}
                {day.openProjectMinutes > 0 && <p className="text-sm">{hoursMinutes(day.openProjectMinutes)} h offene Projektzeit</p>}
                {approvalByManager && day.status !== "confirmed" && <p className="text-sm text-sky-200">Die Leitung bestätigt diesen Tag.</p>}
                {confirmable && <>
                    {day.review.length > 0 && <label className="flex items-center gap-2 min-h-11">
                        <input type="checkbox" required checked={checked} onChange={event => setChecked(event.target.checked)} /> Hinweise geprüft
                    </label>}
                    {day.needsReconfirmation && <label className="block text-sm">Grund der Korrektur
                        <textarea required className={fieldClass} value={reason} onChange={event => setReason(event.target.value)} />
                    </label>}
                    <button className={primaryClass} disabled={busy || booking}>Tag bestätigen</button>
                </>}
                {day.status === "confirmed" && <>
                    <label className="block text-sm">Grund für erneute Bearbeitung
                        <textarea required className={fieldClass} value={reason} onChange={event => setReason(event.target.value)} />
                    </label>
                    <button className={buttonClass} disabled={busy}>Bestätigung zurücknehmen</button>
                </>}
                {onSnap && <button type="button" className={buttonClass} onClick={onSnap}>15-Minuten-Snap prüfen</button>}
                {error && <p role="alert" className="text-rose-200">{error}</p>}
            </form>
        </div>
    </WorkTimePanel>;
}

function WeekList({ days, date, select, settings, grid, onEdit }) {
    const { week } = calendarWeek(date);
    return <section className={grid ? "" : card} aria-label="Wochenübersicht">
        <h2 className="mb-3 text-sm font-semibold">KW {week} · {hoursMinutes(days.reduce((sum, day) => sum + day.netMinutes, 0))} h netto</h2>
        <div className={grid ? "grid gap-3 md:grid-cols-4 xl:grid-cols-7" : "space-y-2"}>
            {days.map(day => <div key={day.date} className={grid ? "min-w-0 space-y-2 rounded-lg border border-slate-700 bg-slate-800 p-2" : ""}>
                <button type="button" aria-current={date === day.date ? "date" : undefined} onClick={() => select(day.date)}
                    className={`${buttonClass} w-full text-left ${day.date === date ? "bg-sky-950 border-sky-500" : ""}`}>
                    <span className="block font-semibold">{dayLabel(day.date)}</span>
                    <span className="block text-xs text-slate-300">{day.workRecorded ? `${hoursMinutes(day.netMinutes)} h · ` : ""}{dayStatus[day.status]}</span>
                </button>
                {grid && timelineRows(day, settings).map((row, index) => <TimeRow key={row.entry?.id ?? index} row={row} compact
                    onOpen={row.entry || row.kind.endsWith("gap") ? () => onEdit(day.date, row) : undefined} />)}
            </div>)}
        </div>
    </section>;
}

export function WorkTimeWorkspace({ userId, manager = false, canConfirmAsManager = manager, settings, initialDate, initialTab = "today", onChanged }) {
    const [date, setDate] = useState(() => initialDate ?? berlinDate(new Date()));
    const [tab, setTab] = useState(initialTab);
    const [editor, setEditor] = useState(null);
    const [panel, setPanel] = useState(null);
    const [projectState, setProjectState] = useState({ items: [], error: "" });
    const [feedback, setFeedback] = useState("");
    const [accountVersion, setAccountVersion] = useState(0);
    const [timerBusy, setTimerBusy] = useState(false);
    const [timerRequest, setTimerRequest] = useState(null);
    const week = mondayOf(date);
    const { data, error, reload } = useWeek(week, userId);
    const day = data?.days.find(item => item.date === date);
    const snap = useWorkTimeSnap(day, userId, accountVersion, panel === "snap" || day?.status === "confirmed");
    useEffect(() => {
        if (!userId) return undefined;
        const controller = new AbortController();
        axios.get("/api/projects/getActive", { signal: controller.signal })
            .then(({ data: result }) => setProjectState({ items: result.projects || [], error: "" }))
            .catch(problem => { if (!controller.signal.aborted) setProjectState({ items: [], error: errorText(problem) }); });
        return () => controller.abort();
    }, [userId]);
    const runningWork = day?.intervals.find(item => item.kind === "work" && !item.endAt);
    const runningBreak = day?.intervals.find(item => item.kind === "break" && !item.endAt);
    const hasTimer = Boolean(runningWork || runningBreak);
    useEffect(() => {
        if (!hasTimer) return undefined;
        const timer = window.setInterval(reload, 60_000);
        return () => window.clearInterval(timer);
    }, [hasTimer, reload]);

    const refreshWork = () => {
        setAccountVersion(value => value + 1);
        reload();
        onChanged?.();
    };
    const saved = () => {
        setEditor(null);
        setPanel(null);
        setFeedback("");
        refreshWork();
    };
    const timer = async (kind, active) => {
        setTimerBusy(true);
        setFeedback("");
        const path = active ? `/intervals/${active.id}/stop` : "/intervals/start";
        const key = `${path}:${kind}`;
        const id = timerRequest?.key === key ? timerRequest.id : requestKey();
        setTimerRequest({ key, id });
        try {
            await workTimeWrite("post", path, { kind, version: active?.version }, userId, id);
            setTimerRequest(null);
            saved();
        } catch (problem) {
            setFeedback(errorText(problem));
        } finally {
            setTimerBusy(false);
        }
    };
    const chooseDay = newDate => { setDate(newDate); setTab("today"); };
    const openRow = (newDate, row) => {
        setDate(newDate);
        if (row.kind === "project-gap") {
            setPanel(row.covered ? "snap" : "confirm");
            return;
        }
        setEditor({ kind: row.kind === "gap" ? "work" : row.kind, entry: row.entry, startAt: row.startAt, endAt: row.kind === "gap" ? row.endAt : undefined });
    };
    const edit = (kind, extra) => setEditor({ kind, ...extra });
    const today = berlinDate(new Date());
    const rows = day ? timelineRows(day, settings) : [];
    const editingOther = manager;
    const dayButtons = day && <>
        <div className="grid grid-cols-2 gap-2">
            <button type="button" className={primaryClass} onClick={() => edit("project")}>+ Eintrag</button>
            <button type="button" className={buttonClass} onClick={() => edit("break")}>Pause</button>
        </div>
        <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass} onClick={() => edit("absence")}>Abwesenheit</button>
            <button type="button" className={buttonClass} onClick={() => setPanel("schedule")}>Regelarbeitszeiten</button>
            <button type="button" className={buttonClass} onClick={() => setPanel("confirm")}>Tag prüfen</button>
            {(day.projects.length > 1 || day.projectGaps?.length || snap.data?.active.length || snap.data?.stale.length) > 0 &&
                <button type="button" className={buttonClass} onClick={() => setPanel("snap")}>15-Minuten-Snap prüfen</button>}
        </div>
        {(date === today || runningWork || runningBreak) && !editingOther && <div className="flex flex-wrap gap-2">
            {(date === today || runningWork) && <button type="button" className={buttonClass} disabled={timerBusy} onClick={() => timer("work", runningWork)}>
                {runningWork ? "Arbeit beenden" : "Arbeit starten"}
            </button>}
            {(runningBreak || (runningWork && date === today)) && <button type="button" className={buttonClass} disabled={timerBusy}
                onClick={() => timer("break", runningBreak)}>{runningBreak ? "Pause beenden" : "Pause starten"}</button>}
        </div>}
    </>;

    return <div className="space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
                <button type="button" className={buttonClass} aria-label="Zurück" onClick={() => setDate(addDays(date, tab === "week" ? -7 : -1))}>‹</button>
                <input aria-label="Arbeitstag" type="date" className={fieldClass} value={date} min="2000-01-01" max="2200-12-31"
                    onChange={event => { if (/^(20\d\d|21\d\d|2200)-\d{2}-\d{2}$/.test(event.target.value)) setDate(event.target.value); }} />
                <button type="button" className={buttonClass} aria-label="Weiter" onClick={() => setDate(addDays(date, tab === "week" ? 7 : 1))}>›</button>
            </div>
            <nav aria-label="Arbeitszeitansicht" className="grid w-full grid-cols-3 gap-2 sm:w-auto">
                {Object.entries(tabs).map(([key, label]) => <button key={key} type="button" className={tab === key ? primaryClass : buttonClass}
                    aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>)}
            </nav>
        </header>
        {error && <div role="alert" className={card}>{error} <button type="button" className={buttonClass} onClick={reload}>Neu laden</button></div>}
        {feedback && <p role="alert" className="text-rose-200">{feedback}</p>}
        {projectState.error && <p role="status" className="text-amber-200">Projektliste {projectState.error}</p>}
        {!day && !error && <p role="status">Arbeitszeiten werden geladen …</p>}
        {day && tab === "today" && <div className="work-time-today">
            <aside className="work-time-week-side">
                <WeekList days={data.days} date={date} select={chooseDay} settings={settings} />
            </aside>

            <section data-tour="employee-calendar" className={`work-time-timeline ${card}`}>
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-lg font-semibold">Tagesverlauf</h2>
                    <span className="text-sm text-sky-200">{day.needsReconfirmation ? "Erneut prüfen" : dayStatus[day.status]}</span>
                </div>
                <DayStats day={day} />
                {snap.data?.proposals.length > 0 && <button type="button" className={`${buttonClass} mt-3 self-start text-sky-200`}
                    onClick={() => setPanel("snap")}>{snap.data.proposals.length === 1 ? "2 Buchungen können verbunden werden" : `${snap.data.proposals.length} Vorschläge für Projektzuordnungen`}</button>}
                <div className="my-4 space-y-2">
                    {rows.length ? rows.map((row, index) => <TimeRow key={row.entry?.id ?? row.key ?? index} row={row} onOpen={() => openRow(date, row)} />)
                        : <p className="py-4 text-sm text-slate-300">Für diesen Tag sind keine Einträge erfasst.</p>}
                </div>
                {day.blocking.length > 0 && <ul className="mb-3 list-disc pl-5 text-sm text-amber-200">
                    {day.blocking.map(warning => <li key={warning}>{timeWarnings[warning]}</li>)}
                </ul>}
                <div className="work-time-mobile-actions space-y-3">{dayButtons}</div>
            </section>

            <aside className="space-y-4">
                <section className={`${card} work-time-summary`}>
                    <h2 className="mb-3 font-semibold">Tagesübersicht</h2>
                    <dl className="grid grid-cols-2 gap-2 text-sm tabular-nums">
                        {[["Netto", day.workRecorded ? day.netMinutes : null], ["Soll", day.targetMinutes],
                            ["Differenz", day.workRecorded ? day.differenceMinutes : null], ["Pausen", day.breakMinutes],
                            ["Projektzeit", day.projectMinutes], ["Ohne Projekt", day.unallocatedMinutes]]
                            .map(([label, value]) => <div key={label}><dt className="text-slate-300">{label}</dt>
                                <dd className="font-semibold">{hoursMinutes(value, label === "Differenz")}{value == null ? "" : " h"}</dd></div>)}
                    </dl>
                    <div className="work-time-desktop-actions mt-4 space-y-3">{dayButtons}</div>
                </section>
                <section data-tour="employee-open-times" className={card}>
                    <h2 className="mb-3 font-semibold">Offene Projektzeiten <span className="text-slate-300">({data.openProjects.length})</span></h2>
                    {data.openProjects.length === 0 && <p className="text-sm text-slate-300">Alle Projektzeiten sind zugeordnet.</p>}
                    <ul className="space-y-2">
                        {data.openProjects.map(entry => <li key={entry.id}>
                            <button type="button" className={`${buttonClass} w-full text-left`} onClick={() => edit("project", { openEntry: entry })}>
                                <span className="block font-semibold">{entry.project?.title || "Ohne Projekt"}</span>
                                <span className="text-xs text-slate-300">{getWorkTypeLabel(settings.workTypes, entry.workType, entry.customWorkType)} · {entry.duration} min</span>
                            </button>
                        </li>)}
                    </ul>
                </section>
            </aside>
        </div>}
        {day && tab === "week" && <>
            <WeekList grid days={data.days} date={date} select={chooseDay} settings={settings} onEdit={openRow} />
            {!editingOther && <details className={card} onToggle={event => setPanel(event.currentTarget.open ? "legacy" : null)}>
                <summary className="cursor-pointer">Gespeicherte Kalenderwochen</summary>
                {panel === "legacy" && <Suspense fallback={<p>Kalender wird geladen …</p>}><LegacyWorkWeek /></Suspense>}
            </details>}
        </>}
        {tab === "account" && <WorkTimeAccount date={date} userId={userId} manager={manager} onDay={chooseDay}
            changed={accountVersion} onEdit={(dayDate, kind, extra) => { setDate(dayDate); edit(kind, extra); }} />}
        {editor && day && <WorkTimeEditor editor={editor} day={day} userId={userId} manager={manager}
            projects={projectState.items} workTypes={settings.workTypes} onClose={() => setEditor(null)} onSaved={saved} />}
        {panel === "schedule" && data && <WorkScheduleEditor
            week={data.schedules.find(item => item.effectiveFrom.slice(0, 10) <= date && (!item.effectiveTo || date < item.effectiveTo.slice(0, 10)))?.week
                ?? data.companyPlans?.find(plan => plan.effectiveFrom <= date)?.week ?? data.companyWeek}
            effectiveFrom={day.date} userId={userId} manager={manager} onClose={() => setPanel(null)} onSaved={saved} />}
        {panel === "confirm" && day && <DayConfirmation day={day} userId={userId} manager={canConfirmAsManager} onClose={() => setPanel(null)} onSaved={saved}
            onBooked={refreshWork} onReload={reload}
            onSnap={day.projects.length > 1 || day.projectGaps?.length ? () => setPanel("snap") : undefined} />}
        {panel === "snap" && day && <WorkTimeSnap day={day} state={snap} userId={userId} onClose={() => setPanel(null)}
            onChanged={refreshWork} onReview={() => setPanel("confirm")} onAssignGap={gap => {
                setPanel(null);
                edit("project", { startAt: gap.startAt, endAt: gap.endAt });
            }} />}
    </div>;
}

export default function Personal() {
    const { user, loading } = useAuth();
    const { settings } = useCompanySettings();
    return <div className="flex h-screen overflow-hidden bg-gray-900 text-white">
        <SideBar selected={7} />
        <main className="personal-main min-w-0 flex-1 overflow-y-auto p-3 sm:p-6">
            <h1 className="mb-4 text-2xl font-semibold">Meine Arbeitszeit</h1>
            {!loading && user && <WorkTimeWorkspace key={user.id} userId={user.id} settings={settings} canConfirmAsManager={["manager", "admin"].includes(user.role)} />}
        </main>
    </div>;
}
