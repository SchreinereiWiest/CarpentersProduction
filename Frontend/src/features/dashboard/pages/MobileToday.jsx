import { useEffect, useState } from "react";
import { Link } from "react-router";
import { EmptyState, StatusIndicator } from "../../../shared/components/ui/WorkspaceUi.jsx";
import { assignmentDueDate, assignmentStatuses } from "../../assignments/workAssignmentApi.js";
import { loadCalendarEvents } from "../../calendar/engine/calendarApi.js";
import { addDays, dateKey, startOfDay, timeKey } from "../../calendar/engine/calendar.js";

function TodaySection({ title, link, label, children }) {
    return <section className="space-y-2 rounded-xl border border-gray-700 bg-gray-800 p-3">
        <div className="flex flex-wrap items-center justify-between gap-x-2">
            <h2 className="font-semibold">{title}</h2>
            {link && <Link className="ui-link flex min-h-11 items-center text-sm" to={link}>{label}</Link>}
        </div>
        {children}
    </section>;
}

export default function MobileToday({ dashboard, error, canOpenCalendar }) {
    const [appointments, setAppointments] = useState(null);
    const now = new Date();
    const today = dateKey(now);

    useEffect(() => {
        if (!canOpenCalendar) return;
        const controller = new AbortController();
        const from = startOfDay(new Date(`${today}T12:00:00`));
        loadCalendarEvents({ from, to: addDays(from, 7), signal: controller.signal })
            .then(events => { if (!controller.signal.aborted) setAppointments({ events }); })
            .catch(() => { if (!controller.signal.aborted) setAppointments({ error: true }); });
        return () => controller.abort();
    }, [today, canOpenCalendar]);

    const events = (appointments?.events ?? []).filter(event => new Date(event.endAt) > now).slice(0, 4);
    const open = dashboard?.workAssignments ?? [];
    const overdue = assignment => assignment.dueDate && assignment.dueDate.slice(0, 10) < today;
    const tasks = open.filter(assignment => !assignment.kind?.endsWith("_document"));
    const prioritized = [...tasks].sort((a, b) => Number(Boolean(overdue(b))) - Number(Boolean(overdue(a))));
    const documents = open.filter(assignment => assignment.kind?.endsWith("_document"));

    return <main className="min-w-0 flex-1 overflow-y-auto p-3 sm:p-5">
        <h1 className="text-2xl font-semibold">Heute</h1>
        <p className="mt-1 text-sm text-gray-400">{now.toLocaleDateString("de-DE", { dateStyle: "full" })}</p>
        {error && <p className="ui-alert mt-3" role="alert">{error}</p>}
        <div className="mt-3 grid gap-3 md:grid-cols-2">
            {canOpenCalendar && <TodaySection title="Nächste Termine" link={`/Calendar?view=day&date=${today}`} label="Kalender öffnen">
                {!appointments ? <p role="status">Termine werden geladen …</p> : appointments.error ?
                    <p role="alert">Termine konnten nicht geladen werden.</p> : events.length ?
                        <ul className="divide-y divide-gray-700">{events.map(event => <li key={event.id}>
                            <Link className="ui-link block min-h-11 py-2" to={`/Calendar?view=day&date=${dateKey(event.startAt) < today ? today : dateKey(event.startAt)}`}>
                                <span className="block break-words">{event.title}</span>
                                <span className="text-sm text-gray-400">
                                    {new Date(event.startAt).toLocaleDateString("de-DE", { weekday: "short", day: "numeric", month: "numeric" })}
                                    {" · "}{event.allDay ? "Ganztägig" : timeKey(event.startAt)}
                                </span>
                            </Link>
                        </li>)}</ul> : <EmptyState>Keine Termine in den nächsten sieben Tagen.</EmptyState>}
            </TodaySection>}
            {dashboard && <>
                <TodaySection title="Meine offenen Aufträge" link="/Aufgaben?status=active" label="Alle öffnen">
                    {open.some(overdue) && <Link className="ui-link flex min-h-11 items-center text-sm" to="/Aufgaben?due=overdue">
                        Überfällig ({open.filter(overdue).length})
                    </Link>}
                    {prioritized.length ? <ul className="divide-y divide-gray-700">{prioritized.slice(0, 4).map(task => <li key={task.id}>
                        <Link className="ui-link flex min-h-11 flex-wrap items-center justify-between gap-x-2 py-2"
                            to={`/Aufgaben?auftrag=${encodeURIComponent(task.id)}`}>
                            <span className="break-words">{task.title}</span>
                            <StatusIndicator tone={overdue(task) ? "warning" : "neutral"}>
                                {task.dueDate ? assignmentDueDate(task.dueDate) : assignmentStatuses[task.status]}
                            </StatusIndicator>
                        </Link>
                    </li>)}</ul> : <EmptyState>Keine offenen Aufgaben.</EmptyState>}
                </TodaySection>
                <TodaySection title="Meine Belege und Dokumente" link="/Aufgaben?source=documents" label="Alle öffnen">
                    {documents.length ? <ul className="divide-y divide-gray-700">{documents.slice(0, 4).map(doc => <li key={doc.id}>
                        <Link className="ui-link block min-h-11 break-words py-2" to={`/Aufgaben?auftrag=${encodeURIComponent(doc.id)}`}>
                            {doc.title}
                        </Link>
                    </li>)}</ul> : <EmptyState>Keine Dokumente zur Bearbeitung zugewiesen.</EmptyState>}
                </TodaySection>
            </>}
            {!dashboard && !error && <p role="status" className="text-sm text-gray-400">Aufträge werden geladen …</p>}
        </div>
    </main>;
}
