import { useState } from "react";
import {
    buttonClass, clock, errorText, fieldClass, hoursMinutes, minuteLabel, primaryClass, rangeClock, requestKey, workTimeWrite
} from "./work-time-ui.js";

export default function WorkTimeDraft({ day, userId, onBooked, onReload, onBusy }) {
    const { workDraft: draft } = day;
    const [selected, setSelected] = useState([]);
    const [acknowledged, setAcknowledged] = useState(false);
    const [reason, setReason] = useState("");
    const [busy, setBusy] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState("");
    const [request, setRequest] = useState(null);
    const extraMinutes = draft.gaps.filter(gap => selected.includes(gap.key))
        .reduce((sum, gap) => sum + gap.additionalMinutes, 0);
    const hasWork = draft.intervals.length > 0 || extraMinutes > 0;
    const book = async () => {
        if (busy || saved) return;
        setBusy(true);
        onBusy(true);
        setError("");
        const id = request ?? requestKey();
        setRequest(id);
        try {
            await workTimeWrite("post", `/days/${day.date}/book-work`, {
                fingerprint: draft.fingerprint, gaps: selected, acknowledge: acknowledged, reason
            }, userId, id);
            setSaved(true);
            onBooked();
        } catch (problem) {
            setError(errorText(problem));
        } finally {
            setBusy(false);
            onBusy(false);
        }
    };
    return <section className="space-y-3 rounded-xl border theme-border theme-surface p-3" aria-label="Arbeitszeit aus Buchungen">
        <h3 className="font-semibold">Arbeitszeit aus Buchungen</h3>
        <p className="text-sm theme-text-secondary">Prüfe, ob die Projektbuchungen deine tatsächliche Arbeit abbilden. Erfasste Pausen werden abgezogen.</p>
        <p className="flex items-baseline justify-between gap-2 text-sm"><span>Netto nach Übernahme</span>
            <strong className="text-xl tabular-nums">{hoursMinutes(Math.floor(draft.netMinutes + extraMinutes))} h</strong>
        </p>
        {draft.intervals.length > 0 && <ul aria-label="Vorgeschlagene Arbeitsphasen" className="flex flex-wrap gap-2 text-sm">
            {draft.intervals.map(({ startAt, endAt }) => <li className="rounded-lg border theme-border px-2 py-1" key={startAt}>
                {clock(startAt)}–{rangeClock(day.date, endAt)}
            </li>)}
        </ul>}
        {draft.gaps.length > 0 && <fieldset disabled={busy || saved} className="space-y-2">
            <legend className="mb-1 text-sm font-medium">Ungeklärte Zeiten zwischen Buchungen</legend>
            {draft.gaps.map(gap => <label key={gap.key} className="work-time-gap flex min-h-11 items-center gap-3 rounded-lg border px-3 py-2 text-sm">
                <input type="checkbox" checked={selected.includes(gap.key)} onChange={event => {
                    setSelected(event.target.checked ? [...selected, gap.key] : selected.filter(key => key !== gap.key));
                    setRequest(null);
                }} />
                <span>{clock(gap.startAt)}–{rangeClock(day.date, gap.endAt)} · {minuteLabel(gap.additionalMinutes)} min gearbeitet</span>
            </label>)}
        </fieldset>}
        {hasWork && <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={acknowledged} disabled={busy || saved} onChange={event => {
                setAcknowledged(event.target.checked);
                setRequest(null);
            }} />
            Ich bestätige die vorgeschlagenen Zeiten als tatsächlich geleistete Arbeit.
        </label>}
        {day.needsReconfirmation && <label className="block text-sm">Grund der Korrektur
            <textarea className={fieldClass} value={reason} onChange={event => { setReason(event.target.value); setRequest(null); }} />
        </label>}
        <button type="button" className={primaryClass}
            disabled={busy || saved || !hasWork || !acknowledged || (day.needsReconfirmation && !reason.trim())}
            onClick={book}>Arbeitszeit rückwirkend buchen</button>
        {error && <div role="alert" className="space-y-2 text-sm text-[var(--ui-danger)]">
            <p>{error}</p><button type="button" className={buttonClass} onClick={onReload}>Daten neu laden</button>
        </div>}
    </section>;
}
