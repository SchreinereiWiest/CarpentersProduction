import { useEffect, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import { useAuth } from "../../app/providers/AuthContext.js";
import WorkAssignmentModal from "./WorkAssignmentModal.jsx";
import { assignmentDueDate, assignmentError, assignmentStatuses, loadAssignments } from "./workAssignmentApi.js";

const controlClass = "rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100";
const pageSize = 50;

export default function WorkAssignmentsPanel({
  title = "Aufträge", initialView = "relevant", initialStatus = "active", onChanged, tour, defaultPrivate = true
}) {
  const user = useAuth()?.user;
  const panel = useRef(null);
  const { hash } = useLocation();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState(initialView);
  const [status, setStatus] = useState(initialStatus);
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
    const controller = new AbortController();
    loadAssignments({ view, status, search, offset: page * pageSize }, controller.signal)
      .then(response => { if (!controller.signal.aborted) { setResult(response); setError(""); } })
      .catch(loadError => {
        if (!controller.signal.aborted) setError(assignmentError(loadError, "Aufträge konnten nicht geladen werden."));
      });
    return () => controller.abort();
  }, [view, status, search, page, revision]);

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
      <button type="button" onClick={() => setCreating(true)} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold hover:bg-blue-500">+ Auftrag</button>
    </header>
    <div className="mb-4 flex flex-wrap gap-2">
      <input aria-label="Aufträge suchen" placeholder="Aufträge suchen" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} className={controlClass} />
      <select aria-label="Auftragsansicht" value={view} onChange={event => { setView(event.target.value); setPage(0); }} className={controlClass}>
        {(initialView !== "team" || user?.role === "admin") && <option value="relevant">Alle sichtbaren Aufträge</option>}
        <option value="mine">Mir zugewiesen</option><option value="created">Von mir erstellt</option>
        {(user?.role === "admin" || initialView === "team") && <option value="team">Teamaufträge</option>}
      </select>
      <select aria-label="Auftragsstatus filtern" value={status} onChange={event => { setStatus(event.target.value); setPage(0); }} className={controlClass}>
        <option value="active">Alle offenen Aufträge</option><option value="">Alle Status</option>
        {Object.entries(assignmentStatuses).filter(([id]) => id !== "cancelled").map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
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
      defaultPrivate={defaultPrivate} onClose={close} onChanged={() => {
        setRevision(current => current + 1);
        onChanged?.();
      }} />}
  </section>;
}
