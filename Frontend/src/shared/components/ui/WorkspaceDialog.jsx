import { useEffect, useId, useRef } from "react";

const dialogWidths = {
  compact: "max-w-md",
  standard: "max-w-2xl",
  wide: "max-w-6xl",
  editor: "max-w-[1550px]"
};

export function WorkspaceDialog({ title, children, onClose, busy = false, wide = false, size = wide ? "wide" : "standard", className = "" }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    const previouslyFocused = document.activeElement;
    if (dialog.showModal) dialog.showModal();
    else dialog.open = true;
    return () => {
      if (dialog.close) dialog.close();
      else dialog.open = false;
      previouslyFocused?.focus();
    };
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onCancel={event => {
      event.preventDefault();
      if (!busy) onClose();
    }} className={`m-auto max-h-[90dvh] w-[94vw] overflow-auto rounded-2xl border border-slate-700 bg-slate-900 p-5 text-slate-100 backdrop:bg-black/65 ${dialogWidths[size]} ${className}`}>
      <header className="mb-4 flex items-center justify-between gap-3">
        <h2 id={titleId} className="text-xl font-semibold">{title}</h2>
        <button type="button" className="ui-button" onClick={onClose} disabled={busy} aria-label="Schließen">✕</button>
      </header>
      {children}
    </dialog>
  );
}

export function ConfirmDialog({ title, children, onCancel, onConfirm, confirmLabel, busy }) {
  return (
    <WorkspaceDialog title={title} onClose={onCancel} busy={busy}>
      <p className="text-sm text-gray-300">{children}</p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" className="ui-button" onClick={onCancel} disabled={busy}>Abbrechen</button>
        <button type="button" className="ui-button ui-button--danger" onClick={onConfirm} disabled={busy}>
          {busy ? "Wird verarbeitet …" : confirmLabel}
        </button>
      </div>
    </WorkspaceDialog>
  );
}
