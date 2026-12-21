import { useEffect, useId, useRef } from "react";
import { WorkspaceDialog } from "../../shared/components/ui/WorkspaceDialog.jsx";
import { useDeviceLayout } from "../../shared/workspace/device-layout.js";

function isBackdrop(event) {
    if (event.target !== event.currentTarget) return false;
    const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
    return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
}

export default function WorkTimePanel({ title, onClose, busy, children, centered = false }) {
    const phone = useDeviceLayout() === "phone";
    const ref = useRef(null);
    const beganOnBackdrop = useRef(false);
    const headingId = useId();
    useEffect(() => {
        if (centered) return undefined;
        const dialog = ref.current;
        const focused = document.activeElement;
        if (dialog.showModal) dialog.showModal();
        else dialog.open = true;
        return () => {
            if (dialog.close) dialog.close();
            else dialog.open = false;
            focused?.focus();
        };
    }, [centered]);

    if (centered) return <WorkspaceDialog title={title} onClose={onClose} busy={busy} size="wide" className="work-time-dialog">{children}</WorkspaceDialog>;
    return <dialog ref={ref} aria-labelledby={headingId} className={`work-time-dialog work-time-panel ${phone ? "work-time-panel--bottom" : ""}`}
        onPointerDown={event => { beganOnBackdrop.current = isBackdrop(event); }}
        onClick={event => {
            if (!busy && beganOnBackdrop.current && isBackdrop(event)) onClose();
            beganOnBackdrop.current = false;
        }}
        onCancel={event => {
            event.preventDefault();
            if (!busy) onClose();
        }}>
        <header className="flex items-center justify-between gap-4 border-b theme-border px-4 py-3">
            <h2 id={headingId} className="text-lg font-semibold">{title}</h2>
            <button type="button" className="ui-button" onClick={onClose} disabled={busy}>Schließen</button>
        </header>
        <div className="min-h-0 overflow-y-auto overscroll-contain p-4">{children}</div>
    </dialog>;
}
