import { useEffect, useId, useRef } from "react";
import { Link } from "react-router";
import { primaryClass, secondaryClass } from "./preflight-ui.js";

export default function PreflightTransitionDialog({ projectId, message, continueLabel, onContinue, onCancel, busy }) {
  const titleId = useId();
  const messageId = useId();
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return <dialog ref={dialogRef} role="alertdialog" aria-labelledby={titleId} aria-describedby={messageId}
    className="m-auto w-11/12 max-w-lg rounded-xl border border-amber-700 bg-gray-900 p-6 text-white shadow-xl backdrop:bg-black/70"
    onCancel={event => {
      event.preventDefault();
      if (!busy) onCancel();
    }}>
    <h2 id={titleId} className="text-xl font-semibold text-amber-200">Hinweis zur Projektprüfung</h2>
    <p id={messageId} className="mt-3 text-gray-200">{message}</p>
    <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
      <button type="button" className={secondaryClass} onClick={onCancel} disabled={busy}>Abbrechen</button>
      <Link className={secondaryClass} to={`/Projects/Preflight/${projectId}`} aria-disabled={busy}
        onClick={event => {
          if (busy) event.preventDefault();
          else onCancel();
        }}>
        Prüfprotokoll öffnen
      </Link>
      <button type="button" className={primaryClass} onClick={onContinue} disabled={busy}>{continueLabel}</button>
    </div>
  </dialog>;
}
