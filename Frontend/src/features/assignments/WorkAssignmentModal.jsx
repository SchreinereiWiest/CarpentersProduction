import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import { useAuth } from "../../app/providers/AuthContext.js";
import {
  assignmentError, assignmentStatuses, loadAssignment, loadAssignmentOptions, loadAssignments, saveAssignment, updateAssignment
} from "./workAssignmentApi.js";

const fieldClass = "mt-1 w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100";
const primaryClass = "rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium hover:bg-blue-500 disabled:opacity-50";
const secondaryClass = "rounded-lg border border-slate-600 px-3 py-2 text-sm hover:bg-slate-800 disabled:opacity-50";

function PeoplePicker({ people, selected, onChange, disabled }) {
  return <fieldset disabled={disabled}>
    <legend className="text-sm font-medium text-slate-200">Bearbeiter</legend>
    <div className="mt-1 grid max-h-36 gap-2 overflow-auto rounded-lg border border-slate-700 bg-slate-950 p-3 sm:grid-cols-2">
      {people.map(person => <label key={person.id} className="flex items-center gap-2 text-sm text-slate-300">
        <input type="checkbox" checked={selected.includes(person.id)} onChange={event => {
          onChange(event.target.checked ? [...selected, person.id] : selected.filter(id => id !== person.id));
        }} />
        {person.name}
      </label>)}
      {!people.length && <span className="text-sm text-slate-400">Keine Bearbeiter verfügbar.</span>}
    </div>
  </fieldset>;
}

const activityColors = {
  comment: { card: "border-l-4 border-sky-400 bg-sky-950/75", accent: "text-sky-200", body: "text-sky-50" },
  assignment: { card: "border-l-4 border-amber-400 bg-amber-950/75", accent: "text-amber-200", body: "text-amber-50" }
};

function ActivityLog({ activities, people }) {
  const name = id => people.find(person => person.id === id)?.name || "Ehemaliger Mitarbeiter";
  return <section className="space-y-2 border-t border-slate-700 pt-4">
    <h3 className="font-semibold">Kommentare und Verlauf</h3>
    {activities.map(item => {
      const colors = activityColors[item.kind];
      const changes = item.details || {};
      const added = changes.addedNames ?? (changes.added || []).map(name);
      const removed = changes.removedNames ?? (changes.removed || []).map(name);
      const label = {
        comment: "Kommentar",
        created: "Auftrag erstellt",
        details: "Auftragsdaten geändert",
        status: [assignmentStatuses[changes.from], assignmentStatuses[changes.to]].filter(Boolean).join(" → "),
        assignment: [added.length ? `Zugewiesen an ${added.join(", ")}` : "", removed.length ? `Übergeben von ${removed.join(", ")}` : ""].filter(Boolean).join(" · ") || "Übergabe"
      }[item.kind];
      return <article key={item.id} className={`rounded-lg px-3 py-2 text-sm ${colors?.card ?? "bg-slate-800/65"}`}>
        <div className={`flex flex-wrap justify-between gap-2 text-xs ${colors?.accent ?? "text-slate-400"}`}>
          <span>{item.actor?.name || "Ehemaliger Mitarbeiter"}</span><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })}</time>
        </div>
        {label && <p className={`mt-1 font-medium ${colors?.accent ?? "text-slate-200"}`}>{label}</p>}
        {item.body && <p className={`mt-1 whitespace-pre-wrap break-words ${colors?.body ?? "text-slate-200"}`}>{item.body}</p>}
      </article>;
    })}
  </section>;
}

export default function WorkAssignmentModal({ assignmentId, source, isOffice = false, defaultPrivate = true, onClose, onChanged }) {
  const currentUser = useAuth()?.user;
  const dialog = useRef(null);
  const titleId = useId();
  const kind = source?.kind;
  const sourceId = source?.id;
  const [assignment, setAssignment] = useState(null);
  const [options, setOptions] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [showHandoff, setShowHandoff] = useState(false);
  const [draft, setDraft] = useState(() => ({
    title: source?.title?.slice(0, 200) || "", info: "", dueDate: "", projectId: source?.projectId || "",
    assigneeIds: !source && defaultPrivate && currentUser?.id ? [currentUser.id] : [],
    isPrivate: !source && defaultPrivate
  }));
  const [note, setNote] = useState("");
  const [comment, setComment] = useState("");
  const assignable = (options?.assignees || []).filter(person =>
    (assignment?.kind ?? kind) !== "paperless_document" || ["admin", "manager"].includes(person.role)
  );
  const setField = (field, value) => setDraft(current => ({ ...current, [field]: value }));

  useEffect(() => {
    const element = dialog.current;
    if (element.showModal) element.showModal();
    else element.open = true;
    return () => { if (element.close) element.close(); else element.open = false; };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const loadTask = async () => {
      if (assignmentId) return loadAssignment(assignmentId, controller.signal);
      if (!sourceId) return null;
      const { assignments } = await loadAssignments({ kind, sourceId }, controller.signal);
      return assignments[0] ? loadAssignment(assignments[0].id, controller.signal) : null;
    };
    Promise.all([loadAssignmentOptions(controller.signal), loadTask()])
      .then(([nextOptions, task]) => {
        if (controller.signal.aborted) return;
        setOptions(nextOptions);
        setAssignment(task);
        if (task) setDraft({
          title: task.title, info: task.info || "", dueDate: task.dueDate?.slice(0, 10) || "",
          assigneeIds: task.assignees.map(person => person.id), isPrivate: task.isPrivate
        });
      })
      .catch(loadError => { if (!controller.signal.aborted) setError(assignmentError(loadError, "Der Auftrag konnte nicht geladen werden.")); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [assignmentId, kind, sourceId]);

  const persist = async payload => {
    setBusy(true);
    setError("");
    try {
      if (!assignment) {
        const created = await saveAssignment({ ...draft, ...(isOffice ? { isOffice } : {}), ...(sourceId ? { kind, sourceId } : {}) });
        onChanged?.(created);
        onClose();
        return;
      }
      const updated = await updateAssignment(assignment.id, { version: assignment.version, ...payload });
      if (updated) setAssignment(updated);
      onChanged?.(updated);
      if (!updated) onClose();
      if (payload.action === "comment") setComment("");
      if (payload.action === "assignment") {
        setNote("");
        setShowHandoff(false);
      }
      if (payload.action === "details") setEditing(false);
    } catch (saveError) {
      setError(assignmentError(saveError, "Der Auftrag konnte nicht gespeichert werden."));
      if (assignment && saveError.response?.status === 409) {
        await loadAssignment(assignment.id).then(setAssignment).catch(() => null);
      }
    } finally {
      setBusy(false);
    }
  };

  const cancelled = assignment?.status === "cancelled";
  return <dialog ref={dialog} aria-labelledby={titleId} onCancel={event => {
    event.preventDefault();
    if (!busy) onClose();
  }} className="m-auto max-h-[min(90dvh,var(--mobile-viewport-height,90dvh))] w-[min(94vw,48rem)] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-5 text-slate-100 shadow-2xl backdrop:bg-black/65 sm:p-6">
    <header className="mb-5 flex items-start justify-between gap-4">
      <div>
        <h2 id={titleId} className="text-xl font-semibold">{assignment?.title || "Neuer Auftrag"}</h2>
        {assignment?.createdBy && <p className="mt-1 text-sm text-slate-400">Erstellt von {assignment.createdBy.name}{assignment.isPrivate ? " · Privat" : ""}</p>}
      </div>
      <button type="button" onClick={onClose} disabled={busy} aria-label="Schließen" className={secondaryClass}>✕</button>
    </header>
    {loading && <p role="status" className="text-sm text-slate-400">Auftrag wird geladen …</p>}
    {error && <p role="alert" className="mb-4 rounded-lg bg-rose-950/60 p-3 text-sm text-rose-200">{error}</p>}
    {options && (!assignment || editing) && <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      void persist({ action: "details", title: draft.title, info: draft.info, dueDate: draft.dueDate });
    }}>
      <label className="block text-sm">Titel<input value={draft.title} onChange={event => setField("title", event.target.value)} required maxLength={200} className={fieldClass} /></label>
      <label className="block text-sm">Beschreibung<textarea value={draft.info} onChange={event => setField("info", event.target.value)} rows={4} maxLength={8000} className={fieldClass} /></label>
      <label className="block text-sm">Fällig am<input type="date" value={draft.dueDate} onChange={event => setField("dueDate", event.target.value)} className={fieldClass} /></label>
      {!assignment && !sourceId && <>
        {!!options.projects.length && <label className="block text-sm">Projekt (optional)<select value={draft.projectId} onChange={event => setField("projectId", event.target.value)} className={fieldClass}>
          <option value="">Ohne Projekt</option>
          {options.projects.map(project => <option key={project.id} value={project.id}>{[project.projectNumber, project.title].filter(Boolean).join(" · ")}</option>)}
        </select></label>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.isPrivate} onChange={event => setField("isPrivate", event.target.checked)} /> Privater Auftrag</label>
      </>}
      {!assignment && !draft.isPrivate && <PeoplePicker people={assignable} selected={draft.assigneeIds} onChange={value => setField("assigneeIds", value)} disabled={busy} />}
      <div className="flex justify-end gap-2">
        {editing && <button type="button" onClick={() => setEditing(false)} className={secondaryClass}>Abbrechen</button>}
        <button type="submit" disabled={busy || !draft.title.trim() || (!assignment && !draft.isPrivate && !draft.assigneeIds.length)} className={primaryClass}>{assignment ? "Änderungen speichern" : "Auftrag erstellen"}</button>
      </div>
    </form>}
    {assignment && !editing && <div className="space-y-4">
      {assignment.info && <p className="whitespace-pre-wrap break-words text-sm text-slate-300">{assignment.info}</p>}
      <div className="flex flex-wrap gap-3 text-sm">
        {assignment.project && <Link to={`/Projects/${assignment.project.id}`} onClick={onClose} className="text-sky-300 hover:underline">{assignment.project.title}</Link>}
        {assignment.href && assignment.kind.endsWith("_document") && <Link to={assignment.href} onClick={onClose} className="text-sky-300 hover:underline">Beleg öffnen</Link>}
        {assignment.dueDate && <span className="text-slate-400">Fällig am {new Date(assignment.dueDate).toLocaleDateString("de-DE", { timeZone: "UTC" })}</span>}
      </div>
      <div className="grid gap-3 rounded-lg bg-slate-800/60 p-3 sm:grid-cols-2">
        <label className="block text-sm">Status<select value={assignment.status} disabled={busy || cancelled} onChange={event => persist({ action: "status", status: event.target.value })} className={fieldClass}>
          {Object.entries(assignmentStatuses).filter(([id]) => id !== "cancelled" || cancelled).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <div className="text-sm text-slate-300"><p className="font-medium">Bearbeiter</p><p className="mt-1">{assignment.assignees.map(person => person.name).join(", ") || "Nicht zugewiesen"}</p></div>
      </div>
      {!cancelled && <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => {
          setDraft(current => ({ ...current, title: assignment.title, info: assignment.info || "", dueDate: assignment.dueDate?.slice(0, 10) || "" }));
          setEditing(true);
        }} className={secondaryClass}>Details bearbeiten</button>
        {!assignment.isPrivate && <button type="button" disabled={busy} onClick={() => {
          setField("assigneeIds", assignment.assignees.map(person => person.id));
          setShowHandoff(value => !value);
        }} className={secondaryClass}>Weitergeben / neu zuweisen</button>}
      </div>}
      {showHandoff && <form className="space-y-3 rounded-lg border border-slate-700 p-3" onSubmit={event => {
        event.preventDefault();
        void persist({ action: "assignment", assigneeIds: draft.assigneeIds, note });
      }}>
        <PeoplePicker people={assignable} selected={draft.assigneeIds} onChange={value => setField("assigneeIds", value)} disabled={busy} />
        <label className="block text-sm">Übergabenotiz<textarea value={note} onChange={event => setNote(event.target.value)} maxLength={4000} className={fieldClass} /></label>
        <button type="submit" disabled={busy || !draft.assigneeIds.length} className={primaryClass}>Zuweisung speichern</button>
      </form>}
      <ActivityLog activities={assignment.activities} people={options.assignees} />
      {!cancelled && <form className="space-y-2" onSubmit={event => {
        event.preventDefault();
        void persist({ action: "comment", comment });
      }}>
        <label className="block text-sm">Kommentar<textarea value={comment} onChange={event => setComment(event.target.value)} required maxLength={8000} className={fieldClass} /></label>
        <button type="submit" disabled={busy || !comment.trim()} className={primaryClass}>Kommentieren</button>
      </form>}
    </div>}
  </dialog>;
}
