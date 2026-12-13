import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import SideBar from "../../shared/components/sideBar.jsx";
import { useAuth } from "../../app/providers/AuthContext.js";
import MobileSheet from "../../shared/components/MobileSheet.jsx";
import { useDeviceLayout } from "../../shared/workspace/device-layout.js";
import CalendarEventForm from "./components/CalendarEventForm.jsx";
import CalendarFilters from "./components/CalendarFilters.jsx";
import { DayView, MonthView, WeekView } from "./components/CalendarViews.jsx";
import MobileCalendarViews from "./components/MobileCalendarViews.jsx";
import {
  CALENDAR_TYPES,
  addDays,
  dateKey,
  formatViewTitle,
  moveFocus,
  viewRange,
  visibleEvents
} from "./engine/calendar.js";
import {
  loadCalendarEvents,
  loadCalendarProjects,
  removeCalendarEvent,
  saveAssignmentCalendarPeriod,
  saveCalendarEvent
} from "./engine/calendarApi.js";

const initialFilters = Object.fromEntries(CALENDAR_TYPES.map(item => [item.key, true]));

export default function CalendarPage() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const phone = useDeviceLayout() === "phone";
  const projectPeriod = location.state?.projectPeriod || null;
  const admin = user?.role === "admin";
  const requestedView = searchParams.get("view");
  const requestedDate = searchParams.get("date") || "";
  const view = projectPeriod ? "month" : ["day", "week", "month"].includes(requestedView) ? requestedView : phone ? "day" : "week";
  const focusDate = useMemo(() => {
    const requested = new Date(/^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ? `${requestedDate}T00:00:00` : requestedDate);
    return Number.isNaN(requested.getTime()) ? new Date() : requested;
  }, [requestedDate]);
  const [events, setEvents] = useState([]);
  const [projects, setProjects] = useState([]);
  const [filters, setFilters] = useState(initialFilters);
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [draftSlot, setDraftSlot] = useState(null);
  const [selectionStart, setSelectionStart] = useState(null);
  const [panelOpen, setPanelOpen] = useState(() => !projectPeriod && typeof window !== "undefined" && window.innerWidth >= 1280);
  const [mobilePanel, setMobilePanel] = useState(null);
  const [loadedRange, setLoadedRange] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const weekLength = phone ? 7 : 5;
  const range = useMemo(() => viewRange(view, focusDate, weekLength), [view, focusDate, weekLength]);
  const rangeFrom = range.from.getTime();
  const rangeTo = range.to.getTime();
  const rangeKey = `${rangeFrom}:${rangeTo}`;
  const loading = loadedRange !== rangeKey;

  const refreshEvents = useCallback(async signal => {
    const nextEvents = await loadCalendarEvents({
      from: new Date(rangeFrom),
      to: new Date(rangeTo),
      signal,
      skipOfflineCache: true
    });
    setEvents(nextEvents);
    setSelectedEvent(current => current
      ? nextEvents.find(event => event.id === current.id) ?? null
      : null);
  }, [rangeFrom, rangeTo]);

  useEffect(() => {
    const controller = new AbortController();
    loadCalendarEvents({
      from: new Date(rangeFrom),
      to: new Date(rangeTo),
      signal: controller.signal
    })
      .then(nextEvents => {
        if (controller.signal.aborted) return;
        setEvents(nextEvents);
        setSelectedEvent(current => current
          ? nextEvents.find(event => event.id === current.id) ?? null
          : null);
        setLoadedRange(rangeKey);
        setError("");
      })
      .catch(loadError => {
        if (!controller.signal.aborted && loadError.code !== "ERR_CANCELED") {
          setLoadedRange(rangeKey);
          setError("Der Kalender konnte nicht geladen werden.");
        }
      });
    return () => controller.abort();
  }, [rangeFrom, rangeKey, rangeTo]);

  useEffect(() => {
    if (!admin) return undefined;
    const controller = new AbortController();
    loadCalendarProjects({ signal: controller.signal })
      .then(setProjects)
      .catch(loadError => {
        if (loadError.code !== "ERR_CANCELED") {
          console.error("Kalenderprojekte konnten nicht geladen werden", loadError);
          setError("Die Projektliste für die Produktionsplanung konnte nicht geladen werden.");
        }
      });
    return () => controller.abort();
  }, [admin]);

  const shownEvents = useMemo(() => visibleEvents(events, filters), [events, filters]);

  const updateCalendar = (date, mode = view) => {
    const next = new URLSearchParams(searchParams);
    next.set("date", dateKey(date));
    next.set("view", mode);
    setSearchParams(next, { state: location.state });
  };

  const openForm = () => {
    if (phone) setMobilePanel("event");
    else setPanelOpen(true);
  };

  const selectEvent = event => {
    if (saving) return;
    setSelectedEvent(event);
    openForm();
  };

  const createAt = (date, allDay) => {
    if (saving) return;
    setDraftSlot({ date, allDay });
    setSelectedEvent(null);
    openForm();
  };

  const openDay = date => {
    updateCalendar(date, "day");
  };

  const save = async payload => {
    setSaving(true);
    setError("");
    try {
      const saved = await saveCalendarEvent(payload);
      setEvents(current => {
        const remaining = current.filter(event => event.id !== saved.id);
        if (new Date(saved.startAt) >= new Date(rangeTo) || new Date(saved.endAt) <= new Date(rangeFrom)) return remaining;
        return [...remaining, saved];
      });
      setSelectedEvent(saved);
      if (phone) setMobilePanel(null);
      await refreshEvents().catch(() => setError("Der Termin wurde gespeichert. Der Kalender konnte gerade nicht neu geladen werden."));
    } finally {
      setSaving(false);
    }
  };

  const remove = async event => {
    if (!window.confirm(`Termin „${event.title}“ wirklich löschen?`)) return;
    setSaving(true);
    setError("");
    try {
      await removeCalendarEvent(event.id);
      setEvents(current => current.filter(item => item.id !== event.id));
      setSelectedEvent(null);
      if (phone) setMobilePanel(null);
      await refreshEvents().catch(() => setError("Der Termin wurde gelöscht. Der Kalender konnte gerade nicht neu geladen werden."));
    } catch (removeError) {
      setError(removeError?.response?.data?.message || "Der Termin konnte nicht gelöscht werden.");
    } finally {
      setSaving(false);
    }
  };

  const selectProjectPeriodDay = async day => {
    if (!projectPeriod || saving) return;
    const clicked = new Date(day);
    clicked.setHours(0, 0, 0, 0);
    if (!selectionStart) {
      setSelectionStart(clicked);
      setError("");
      return;
    }
    if (clicked < selectionStart) {
      setError("Der Endtag darf nicht vor dem ausgewählten Starttag liegen.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await saveAssignmentCalendarPeriod(projectPeriod.assignmentId, {
        startAt: selectionStart.toISOString(),
        endAt: addDays(clicked, 1).toISOString(),
        allDay: true
      });
      await refreshEvents();
      setSelectionStart(null);
      navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
    } catch (saveError) {
      setError(saveError?.response?.data?.message || "Der Projektzeitraum konnte nicht in den Kalender übernommen werden.");
    } finally {
      setSaving(false);
    }
  };

  const provisionalEnd = projectPeriod && selectionStart
    ? new Date(`${projectPeriod.preliminaryEnd}T12:00:00`)
    : null;
  const selectionEnd = provisionalEnd && provisionalEnd >= selectionStart ? provisionalEnd : selectionStart;

  const eventReadOnly = Boolean(selectedEvent && (
    (selectedEvent.scope === "production" && !admin)
    || (selectedEvent.scope === "personal" && selectedEvent.ownerUserId !== user?.id)
  ));
  const periodSelection = projectPeriod ? { start: selectionStart, end: selectionEnd } : null;
  const onSelectDay = projectPeriod ? selectProjectPeriodDay : null;
  const form = <CalendarEventForm
    key={selectedEvent ? `${selectedEvent.id}:${selectedEvent.updatedAt}` : `new:${(draftSlot?.date ?? focusDate).toISOString()}:${draftSlot?.allDay}`}
    event={selectedEvent}
    focusDate={draftSlot?.date ?? focusDate}
    draftAllDay={draftSlot?.allDay}
    projects={projects}
    admin={admin}
    readOnly={eventReadOnly}
    saving={saving}
    mobile={phone}
    onSave={save}
    onDelete={remove}
    onNew={() => createAt(focusDate)}
  />;
  const filterForm = <CalendarFilters filters={filters}
    onChange={(key, checked) => setFilters(current => ({ ...current, [key]: checked }))} />;

  return (
    <div className="flex h-dvh overflow-hidden bg-slate-950 text-white">
      <SideBar selected={4} />
      <main className="relative flex min-w-0 flex-1 overflow-hidden">
        <section className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <header className="shrink-0 border-b border-slate-800 bg-slate-900/95 px-3 py-2 backdrop-blur sm:px-5">
            <div className={phone ? "grid grid-cols-2 items-center gap-y-1" : "flex flex-wrap items-center justify-between gap-3"}>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => updateCalendar(moveFocus(view, focusDate, -1))} aria-label="Vorheriger Zeitraum" className="min-w-9 rounded-lg border border-slate-700 px-2 py-2 text-slate-300 hover:bg-slate-800">‹</button>
                <button type="button" onClick={() => updateCalendar(new Date())} className="rounded-lg border border-slate-700 px-2 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800">Heute</button>
                <button type="button" onClick={() => updateCalendar(moveFocus(view, focusDate, 1))} aria-label="Nächster Zeitraum" className="min-w-9 rounded-lg border border-slate-700 px-2 py-2 text-slate-300 hover:bg-slate-800">›</button>
              </div>
              <h1 className={`min-w-0 flex-1 text-center text-base font-semibold capitalize text-white sm:text-lg ${phone ? "order-first col-span-2" : ""}`}>{formatViewTitle(view, focusDate, weekLength)}</h1>
              <div className="flex items-center justify-end gap-2">
                {!projectPeriod && <button type="button" disabled={saving} onClick={() => createAt(focusDate)} className="rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 sm:px-4">+ Termin</button>}
                <button type="button" onClick={() => phone ? setMobilePanel("filters") : setPanelOpen(open => !open)}
                  aria-label={phone ? "Kalender filtern" : "Kalendereinstellungen"}
                  className={`min-w-11 rounded-lg border px-2 py-2 text-sm ${panelOpen && !phone ? "border-sky-500 bg-sky-950 text-sky-300" : "border-slate-700 text-slate-300 hover:bg-slate-800"}`}>☰</button>
              </div>
            </div>
            <div className="mt-3 flex justify-center">
              <div className="grid grid-cols-3 rounded-lg bg-slate-800 p-1">
                {[["day", "Tag"], ["week", "Woche"], ["month", "Monat"]].map(([value, label]) => (
                  <button key={value} type="button" aria-pressed={view === value} disabled={Boolean(projectPeriod && value !== "month")} onClick={() => updateCalendar(focusDate, value)} className={`rounded-md px-4 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-35 ${view === value ? "bg-slate-600 text-white shadow" : "text-slate-400 hover:text-white"}`}>{label}</button>
                ))}
              </div>
            </div>
          </header>

          <div className={`min-h-0 flex-1 overflow-auto ${phone ? "p-1" : "p-2 sm:p-4"}`}>
            {projectPeriod && <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-700 bg-blue-950/60 p-4 text-sm text-blue-100">
              <div><strong>Projektzeitraum planen: {projectPeriod.projectTitle}</strong><span className="ml-2 text-blue-300">für {projectPeriod.assigneeName}</span><p className="mt-1 text-xs text-blue-200/80">{selectionStart ? `Start ${dateKey(selectionStart)} ist markiert. Das vorläufige Ende ${projectPeriod.preliminaryEnd} dient als Vorschau – klicke jetzt den gewünschten Endtag an.` : `Klicke zuerst den Starttag an. Danach wird der vorläufige Zeitraum bis ${projectPeriod.preliminaryEnd} farbig angezeigt.`}</p></div>
              <button type="button" onClick={() => navigate(-1)} className="rounded-lg border border-blue-600 px-3 py-2 text-xs hover:bg-blue-900">Planung abbrechen</button>
            </div>}
            {error && <div role="alert" className="mb-3 rounded-lg border border-rose-800 bg-rose-950/50 p-3 text-sm text-rose-300">{error}</div>}
            {loading ? (
              <div className="grid h-64 place-items-center text-sm text-slate-400">Kalender wird geladen…</div>
            ) : phone ? (
              <MobileCalendarViews date={focusDate} view={view} events={shownEvents}
                onSelectDate={day => updateCalendar(day)} onSelectEvent={selectEvent} periodSelection={periodSelection} onSelectPeriodDay={onSelectDay} />
            ) : view === "day" ? (
              <DayView date={focusDate} events={shownEvents} onSelect={selectEvent} onCreateAt={createAt} />
            ) : view === "week" ? (
              <WeekView date={focusDate} events={shownEvents} onSelect={selectEvent} onCreateAt={createAt} />
            ) : (
              <MonthView date={focusDate} events={shownEvents} onSelect={selectEvent} onCreateAt={createAt} onOpenDay={openDay} periodSelection={periodSelection} onSelectDay={onSelectDay} />
            )}
          </div>
        </section>

        {phone && mobilePanel && <MobileSheet title={mobilePanel === "filters" ? "Kalender filtern" : selectedEvent ? selectedEvent.title : "Neuer Termin"}
          busy={saving} onClose={() => setMobilePanel(null)}>
          {mobilePanel === "filters" ? filterForm : form}
        </MobileSheet>}
        {!phone && panelOpen && (
          <>
            <button type="button" aria-label="Seitenmenü schließen" onClick={() => setPanelOpen(false)} className="absolute inset-0 z-30 bg-black/50 xl:hidden" />
            <aside className="absolute inset-y-0 right-0 z-40 w-[min(90vw,360px)] overflow-y-auto border-l border-slate-700 bg-slate-800 p-4 shadow-2xl xl:relative xl:z-10 xl:w-80 xl:shrink-0 xl:shadow-none">
              <div className="mb-5 flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-sky-400">{admin ? "Planung & Einstellungen" : "Firmenkalender"}</p>
                  <p className="mt-1 text-xs text-slate-400">Termine planen und Ansichten filtern</p>
                </div>
                <button type="button" onClick={() => setPanelOpen(false)} aria-label="Seitenmenü schließen" className="rounded-lg p-2 text-slate-400 hover:bg-slate-700 hover:text-white">✕</button>
              </div>

              {form}

              <div className="my-6 border-t border-slate-700" />
              {filterForm}
            </aside>
          </>
        )}
      </main>
    </div>
  );
}
