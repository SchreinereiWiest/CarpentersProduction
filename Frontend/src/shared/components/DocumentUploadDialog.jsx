import { useId, useRef, useState } from "react";
import { createUuid } from "../utils/uuid.js";
import { WorkspaceDialog } from "./ui/WorkspaceDialog.jsx";

const inputClass = "mt-1 block w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 focus-visible:outline-2 focus-visible:outline-blue-400";

const fileSizeLabel = size => size < 1024 * 1024
  ? `${Math.max(1, Math.round(size / 1024))} KB`
  : `${(size / (1024 * 1024)).toLocaleString("de-DE", { maximumFractionDigits: 1 })} MB`;

function fileError(file, target) {
  if (!file?.size) return "Bitte eine Datei auswählen, die Inhalt hat.";
  if (file.size > target.maxBytes) return `Die Datei darf höchstens ${fileSizeLabel(target.maxBytes)} groß sein.`;
  if (target.mimeTypes && !target.mimeTypes.includes(file.type)) return "Bitte eine PDF- oder JPEG-Datei auswählen.";
  return "";
}

export default function DocumentUploadDialog({
  title, targets, initialTarget, customerName, projects, onClose, onUpload, onUploaded
}) {
  const [targetId, setTargetId] = useState(initialTarget);
  const [file, setFile] = useState(null);
  const [displayName, setDisplayName] = useState("");
  const [projectId, setProjectId] = useState("");
  const [progress, setProgress] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const requestId = useRef(null);
  const name = useId();
  const target = targets.find(item => item.id === targetId);

  function chooseFile(selected) {
    if (!selected || pending.current) return;
    const message = fileError(selected, target);
    setError(message);
    setFile(message ? null : selected);
    requestId.current = null;
  }

  function changeTarget(nextTarget) {
    setTargetId(nextTarget.id);
    setError(file ? fileError(file, nextTarget) : "");
    requestId.current = null;
  }

  async function submit(event) {
    event.preventDefault();
    if (pending.current || target.disabled || !file) return;
    const invalid = fileError(file, target);
    if (invalid) {
      setError(invalid);
      return;
    }

    pending.current = true;
    setBusy(true);
    setProgress(0);
    setError("");
    let result;
    try {
      if (customerName) requestId.current ??= createUuid();
      result = await onUpload({
        target: targetId,
        file,
        displayName: displayName.trim(),
        projectId: target.acceptsProject ? projectId : "",
        requestId: requestId.current,
        onUploadProgress: event => setProgress(event.total ? Math.round(event.loaded / event.total * 100) : null)
      });
    } catch (problem) {
      const data = problem.response?.data;
      setError(data?.message || data?.error || (problem.response
        ? "Die Datei konnte nicht hochgeladen werden."
        : "Die Verbindung wurde unterbrochen. Bitte vor einem erneuten Upload den Dokumentbereich prüfen."));
      return;
    } finally {
      pending.current = false;
      setBusy(false);
    }
    onClose();
    await onUploaded?.(result, targetId);
  }

  return (
    <WorkspaceDialog title={title} busy={busy} onClose={onClose}>
      <form className="space-y-4" onSubmit={submit}>
        {customerName && <p className="text-sm">Zugeordnet zu: <strong>{customerName}</strong></p>}
        <fieldset className="grid gap-2 sm:grid-cols-2" disabled={busy}>
          <legend className="mb-1 text-sm font-medium">Speicherort</legend>
          {targets.map(item => (
            <label key={item.id} className={`flex items-start gap-2 rounded-lg border p-3 text-sm
              ${item.id === targetId ? "border-blue-500 bg-blue-950/35" : "border-slate-700"}`}>
              <input type="radio" name={name} checked={item.id === targetId} disabled={item.disabled}
                onChange={() => changeTarget(item)} className="mt-1" />
              <span><strong className="block">{item.label}</strong><span className="text-slate-300">{item.disabled || item.description}</span></span>
            </label>
          ))}
        </fieldset>
        <label className="block cursor-pointer rounded-xl border border-dashed border-slate-600 bg-slate-950/50 p-4 text-center hover:border-blue-500 focus-within:outline-2"
          onDragOver={event => event.preventDefault()} onDrop={event => {
            event.preventDefault();
            chooseFile(event.dataTransfer.files[0]);
          }}>
          <span className="block break-words text-sm font-medium">{file?.name || "Datei auswählen oder hierher ziehen"}</span>
          <span className="block text-xs text-slate-300">
            {file && `${fileSizeLabel(file.size)} · ${file.type || "Binärdatei"} · `}
            {target.mimeTypes ? "PDF oder JPEG" : "Alle Dateiformate"} · maximal {fileSizeLabel(target.maxBytes)}
          </span>
          <input aria-label="Datei auswählen" type="file" accept={target.mimeTypes?.join(",")} className="sr-only" disabled={busy}
            onChange={event => { chooseFile(event.target.files[0]); event.target.value = ""; }} />
        </label>
        {customerName && (
          <label className="block text-sm">Anzeigename (optional)
            <input className={inputClass} value={displayName} maxLength={240} disabled={busy}
              onChange={event => setDisplayName(event.target.value)} />
          </label>
        )}
        {target.acceptsProject && !!projects?.length && (
          <label className="block text-sm">Projekt (optional)
            <select className={inputClass} value={projectId} disabled={busy}
              onChange={event => { setProjectId(event.target.value); requestId.current = null; }}>
              <option value="">Nur Kunde</option>
              {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
            </select>
          </label>
        )}
        {error && <p role="alert" className="ui-alert text-sm">{error}</p>}
        {busy && <div role="status" className="space-y-1 text-sm">
          <p>{progress === 100 ? "Datei wird gespeichert …" : "Datei wird hochgeladen …"}</p>
          <progress aria-label="Uploadfortschritt" value={progress ?? undefined} max={100} className="w-full" />
        </div>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="ui-button" onClick={onClose} disabled={busy}>Abbrechen</button>
          <button type="submit" className="ui-button ui-button--primary"
            disabled={!file || busy || Boolean(target.disabled) || Boolean(fileError(file, target))}>Hochladen</button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}
