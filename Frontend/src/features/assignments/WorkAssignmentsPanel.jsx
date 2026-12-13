import { useEffect, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import { useAuth } from "../../app/providers/AuthContext.js";
import WorkAssignmentModal from "./WorkAssignmentModal.jsx";
import { assignmentDueDate, assignmentError, assignmentStatuses, loadAssignmentOptions, loadAssignments } from "./workAssignmentApi.js";

const controlClass = "rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100";
const filterFields = [
  ["area", "Arbeitsbereich", [["office", "Büro"], ["general", "Ohne Büro-Kennzeichnung"]]],
  ["kind", "Auftragsquelle", [["task", "Aufgabe"], ["project", "Projekt"], ["paperless_document", "Paperless-Beleg"], ["commercial_document", "Kaufmännischer Beleg"]]],
  ["due", "Fälligkeit", [["overdue", "Überfällig"], ["today", "Heute"], ["none", "Ohne Termin"]]],
  ["sort", "Sortierung", [["recent", "Zuletzt geändert"]]]
];
const filterKeys = [...filterFields.map(([key]) => key), "assignee", "projectId"];
const personalFilters = [filterFields.find(([key]) => key === "due"),
  ["source", "Quelle", [["documents", "Belege und Dokumente"]]]];
const pageSize = 50;

export default function WorkAssignmentsPanel({
  title = "Aufträge", initialView = "relevant", initialStatus = "active", onChanged, tour, defaultPrivate = true, central = false, personal = false
}) {
  const user = useAuth()?.user;
  const panel = useRef(null);
  const { hash } = useLocation();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState(initialView);
  const [localStatus, setLocalStatus] = useState(initialStatus);
  const status = central || personal ? params.get("status") ?? initialStatus : localStatus;
  const keys = central ? filterKeys : personal ? ["due", "source"] : [];
  const filterQuery = new URLSearchParams(keys.flatMap(key =>
    params.get(key) ? [[key, params.get(key)]] : [])).toString();
  const [options, setOptions] = useState(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const assignmentId = params.get("auftrag");

  useEffect(() => {
    if (hash === "#auftraege") panel.current?.scrollIntoView?.();
  }, [hash]);

  useEffect(() => {
    if (!central) return;
    const controller = new AbortController();
    loadAssignmentOptions(controller.signal).then(data => {
      if (!controller.signal.aborted) setOptions(data);
    }).catch(() => {
      if (!controller.signal.aborted) setOptions({ error: true });
    });
    return () => controller.abort();
  }, [central]);

  useEffect(() => {
    const controller = new AbortController();
    loadAssignments({ view, status, search, offset: page * pageSize, ...Object.fromEntries(new URLSearchParams(filterQuery)) }, controller.signal)
      .then(response => { if (!controller.signal.aborted) { setResult(response); setError(""); } })
      .catch(loadError => {
        if (!controller.signal.aborted) setError(assignmentError(loadError, "Aufträge konnten nicht geladen werden."));
      });
    return () => controller.abort();
  }, [view, status, search, page, revision, filterQuery]);

  function setFilter(key, value) {
    setPage(0);
    setParams(current => {
      if (value || key === "status") current.set(key, value);
      else current.delete(key);
      return current;
    });
  }

  const open = id => {
    setParams(current => { current.set("auftrag", id); return current; });
  };
  const close = () => {
    setCreating(false);
    if (assignmentId) setParams(current => { current.delete("auftrag"); return current; }, { replace: true });
  };

  return <section id="auftraege" ref={panel} data-tour={tour} className="rounded-2xl border border-slate-700 bg-slate-800/60 p-4 sm:p-5">
    <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-xl font-semibold">{title}</h2>
      <button type="button" onClick={() => setCreating(true)} className="ui-button ui-button--primary">+ Auftrag</button>
    </header>
    <div className="mb-4 flex flex-wrap gap-2">
      <input aria-label="Aufträge suchen" placeholder="Aufträge suchen" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} className={controlClass} />
      {!central && !personal && <select aria-label="Auftragsansicht" value={view} onChange={event => { setView(event.target.value); setPage(0); }} className={controlClass}>
        {(initialView !== "team" || user?.role === "admin") && <option value="relevant">Alle sichtbaren Aufträge</option>}
        <option value="mine">Mir zugewiesen</option><option value="created">Von mir erstellt</option>
        {(user?.role === "admin" || initialView === "team") && <option value="team">Teamaufträge</option>}
      </select>}
      <select aria-label="Auftragsstatus filtern" value={status} onChange={event => { if (central || personal) setFilter("status", event.target.value);
        else { setLocalStatus(event.target.value); setPage(0); } }} className={controlClass}>
        <option value="active">Alle offenen Aufträge</option><option value="">Alle Status</option>
        {Object.entries(assignmentStatuses).filter(([id]) => id !== "cancelled").map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
      {(central ? [
        ...filterFields,
        ["assignee", "Bearbeiter", [["unassigned", "Unzugewiesen"], ...(options?.assignees ?? []).map(person => [person.id, person.name])]],
        ["projectId", "Projekt", (options?.projects ?? []).map(project => [project.id, project.title])]
      ] : personal ? personalFilters : []).map(([key, label, values]) => <label key={key} className="flex flex-col gap-1 text-xs text-gray-400">
        {label}
        <select aria-label={label} className={controlClass} value={params.get(key) ?? ""} onChange={event => setFilter(key, event.target.value)}>
          <option value="">{key === "sort" ? "Fälligkeit" : "Alle"}</option>
          {values.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>)}
      {central && options?.error && <p role="status" className="w-full text-sm text-gray-400">Bearbeiter und Projekte konnten nicht geladen werden.</p>}
    </div>
    {error ? <p role="alert" className="text-sm text-rose-300">{error}</p> : !result ? <p role="status" className="text-sm text-slate-400">Aufträge werden geladen …</p> : result.assignments.length ? (
      <ul className="divide-y divide-slate-700 rounded-lg border border-slate-700 bg-slate-900/60">
        {result.assignments.map(task => <li key={task.id}>
          <button type="button" onClick={() => open(task.id)} className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-slate-800">
            <span className="min-w-0"><span className="block truncate font-medium">{task.title}</span><span className="block text-xs text-slate-400">{[task.project?.title, task.assignees.map(person => person.name).join(", "), task.isPrivate ? "Privat" : null].filter(Boolean).join(" · ")}</span></span>
            <span className="text-sm text-slate-300">{assignmentStatuses[task.status]}{task.dueDate ? ` · ${assignmentDueDate(task.dueDate)}` : ""}</span>
          </button>
        </li>)}
      </ul>
    ) : <p className="text-sm text-slate-400">Keine passenden Aufträge.</p>}
    {(page > 0 || result?.hasMore) && <nav aria-label="Auftragsseiten" className="mt-4 flex items-center justify-between text-sm">
      <button type="button" disabled={!page} onClick={() => setPage(current => current - 1)} className="text-sky-300 disabled:opacity-40">Zurück</button>
      <span>Seite {page + 1}</span>
      <button type="button" disabled={!result?.hasMore} onClick={() => setPage(current => current + 1)} className="text-sky-300 disabled:opacity-40">Weiter</button>
    </nav>}
    {(creating || assignmentId) && <WorkAssignmentModal key={assignmentId ?? "new"} assignmentId={assignmentId}
      isOffice={central && params.get("area") === "office" && user?.features?.includes("business-management")}
      defaultPrivate={defaultPrivate} onClose={close} onChanged={() => {
        setRevision(current => current + 1);
        onChanged?.();
      }} />}
  </section>;
}
