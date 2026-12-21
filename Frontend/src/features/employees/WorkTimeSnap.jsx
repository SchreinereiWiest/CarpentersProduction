import { useState } from "react";
import WorkTimePanel from "./WorkTimePanel.jsx";
import { buttonClass, clock, errorText, fieldClass, hoursMinutes, minuteLabel, primaryClass, rangeClock, requestKey, workTimeWrite } from "./work-time-ui.js";

const reasons = {
    unconfirmed: "Für diesen Tag fehlt eine aktuelle bestätigte Arbeitszeit.",
    "other-day": "Mindestens eine Buchung reicht in einen anderen Kalendertag.",
    coverage: "Eine tatsächliche Pause, Arbeitsunterbrechung oder fehlende Arbeitszeit begrenzt die Zuordnung.",
    overlap: "Eine weitere Projektzeit überschneidet sich mit der möglichen Zuordnung.",
    absence: "Eine bestätigte Abwesenheit liegt im Zeitraum.",
    gap: "Eine Lücke ist größer als der eingestellte Höchstwert.",
    boundary: "Die benachbarten Zeiten haben innerhalb der eingestellten Verschiebung keine passende gemeinsame Viertelstundengrenze."
};

function Changes({ row, labels }) {
    const before = row.source.reduce((sum, item) => sum + item.duration, 0);
    const after = row.allocations.reduce((sum, item) => sum + item.duration, 0);
    return <>
        <ul className="space-y-2 text-sm">
            {row.source.map((source, index) => {
                const allocation = row.allocations[index];
                return <li key={source.id}>
                    <strong>{labels.get(source.id) ?? source.customWorkType ?? source.workType ?? "Projektzeit"}</strong>
                    <div className="tabular-nums">{clock(source.startedAt)}–{clock(source.endedAt)} → {clock(allocation.startedAt)}–{clock(allocation.endedAt)}</div>
                </li>;
            })}
        </ul>
        <p className="mt-2 text-sm">Projektzeit {hoursMinutes(before)} h → {hoursMinutes(after)} h ({hoursMinutes(after - before, true)} h)</p>
    </>;
}

export default function WorkTimeSnap({ day, state, userId, onClose, onChanged, onReview, onAssignGap }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [request, setRequest] = useState(null);
    const payload = state.data;
    const labels = new Map(day.projects.map(item => [item.id, item.project?.title ?? item.customWorkType ?? item.workType]));
    const gaps = payload?.gaps ?? day.projectGaps ?? [];
    const closable = gaps.filter(gap => gap.proposal).length;
    const save = async (action, row) => {
        setBusy(true);
        setError("");
        const targets = action === "apply-all" ? payload.proposals.map(item => item.fingerprint) : null;
        const key = `${action}:${targets?.join(",") ?? row.id ?? row.fingerprint}`;
        const id = request?.key === key ? request.id : requestKey();
        setRequest({ id, key });
        try {
            await workTimeWrite("post", `/days/${day.date}/snap`, {
                action, id: row?.id, fingerprint: row?.fingerprint, fingerprints: targets, options: row?.options ?? state.options
            }, userId, id);
            state.reload();
            onChanged();
        } catch (problem) {
            setError(errorText(problem));
            if (problem.response?.status === 409) state.reload();
        } finally {
            setBusy(false);
        }
    };
    return <WorkTimePanel title="15-Minuten-Snap prüfen" busy={busy} onClose={onClose}>
        <div className="space-y-4">
            <p className="text-sm text-slate-300">Der Vorschlag ändert die Projektzuordnung. Die erfasste Ist-Arbeitszeit und das Zeitkonto behalten ihre Werte.</p>
            <div className="grid gap-3 sm:grid-cols-2">
                {[["maxGapMinutes", "Maximale Lücke", 0, 15], ["maxShiftMinutes", "Maximale Verschiebung je Grenze", 1, 7]]
                    .map(([key, label, min, max]) => <label key={key} className="text-sm">{label} (min)
                        <input type="number" min={min} max={max} className={fieldClass} value={state.options[key]}
                            onChange={event => state.setOptions({ ...state.options, [key]: event.target.valueAsNumber || 0 })} />
                    </label>)}
            </div>
            {(error || state.error) && <p role="alert" className="text-rose-200">{error || state.error}</p>}
            {!payload && !state.error && <p role="status">Projektbuchungen werden geprüft …</p>}
            {gaps.length > 0 && <section aria-label="Offene Lücken" className="space-y-2">
                <h3 className="font-semibold">{gaps.length} {gaps.length === 1 ? "offene Lücke" : "offene Lücken"}</h3>
                <ul className="space-y-2">
                    {gaps.map(gap => <li key={gap.key} className="work-time-gap flex flex-wrap items-baseline justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                        <strong className="tabular-nums">{clock(gap.startAt)}–{rangeClock(day.date, gap.endAt)} · {minuteLabel(gap.minutes)} min</strong>
                        <span className="theme-text-secondary">{gap.proposal ? "Kann geschlossen werden"
                            : !gap.covered ? "Arbeitszeit klären" : day.status !== "confirmed" ? "Tagesbestätigung ausstehend" : "Projektzuordnung prüfen"}</span>
                        {gap.covered && !gap.proposal && <button type="button" className={buttonClass} disabled={busy}
                            onClick={() => onAssignGap(gap)}>Projektzeit zuordnen</button>}
                    </li>)}
                </ul>
                {onReview && (day.status !== "confirmed" || gaps.some(gap => !gap.covered)) &&
                    <button type="button" className={buttonClass} onClick={onReview} disabled={busy}>Arbeitszeit im Tagesabschluss prüfen</button>}
            </section>}
            {payload && <>
                {!payload.proposals.length && <p className="text-sm">Für diesen Stand liegt kein neuer Vorschlag vor.</p>}
                {payload.proposals.length > 1 && <button type="button" className={primaryClass} disabled={busy}
                    onClick={() => save("apply-all")}>{closable} vorgeschlagene Lücken schließen</button>}
                {payload.reasons.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-slate-300">
                    {payload.reasons.map(reason => <li key={reason}>{reasons[reason]}</li>)}
                </ul>}
                {payload.proposals.map(row => <section key={row.fingerprint} className="space-y-2 rounded-lg border border-slate-700 p-3">
                    <Changes row={row} labels={labels} />
                    <p className="text-sm">{row.gaps?.length > 1 ? `${row.gaps.length} Zuordnungslücken` : "Zuordnungslücke"} · {minuteLabel(row.gapMinutes)} min</p>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" className={primaryClass} disabled={busy} onClick={() => save("apply", row)}>{row.gaps?.length > 1 ? "Lücken schließen" : "Lücke schließen"}</button>
                        <button type="button" className={buttonClass} disabled={busy} onClick={() => save("dismiss", row)}>Nicht übernehmen</button>
                    </div>
                </section>)}
                {[...payload.active, ...payload.stale].map(row => <section key={row.id} className="space-y-2 rounded-lg border border-slate-700 p-3">
                    <h3 className="font-medium">{payload.active.some(active => active.id === row.id) ? "Übernommen" : "Überholt · Zuordnung ausgesetzt"}</h3>
                    <Changes row={row} labels={labels} />
                    <button type="button" className={buttonClass} disabled={busy} onClick={() => save("revert", row)}>Snap zurücknehmen</button>
                </section>)}
            </>}
        </div>
    </WorkTimePanel>;
}
