import { useEffect, useId, useRef } from "react";

export default function MobileSheet({ title, onClose, busy, children }) {
    const dialog = useRef(null);
    const titleId = useId();
    useEffect(() => { dialog.current?.showModal(); }, []);

    return <dialog ref={dialog} aria-labelledby={titleId} className="mobile-sheet" onCancel={event => {
        event.preventDefault();
        if (!busy) onClose();
    }}>
        <header className="flex items-center justify-between gap-2 border-b border-gray-700 px-3">
            <h2 id={titleId} className="font-semibold">{title}</h2>
            <button type="button" disabled={busy} onClick={onClose} className="ui-link shrink-0 px-2">Schließen</button>
        </header>
        <div className="mobile-sheet__body">{children}</div>
    </dialog>;
}
