import { useState } from "react";
import { clockMinutes } from "@Engine/time-tracking/work-schedule.js";
import WorkTimePanel from "./WorkTimePanel.jsx";
import { buttonClass, errorText, fieldClass, hoursMinutes, primaryClass, workTimeWrite } from "./work-time-ui.js";

const days = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
export default function WorkScheduleEditor({ week, effectiveFrom, userId, manager, onClose, onSaved }) {
    const [plan, setPlan] = useState(week);
    const [from, setFrom] = useState(effectiveFrom);
    const [to, setTo] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const change = (weekday, patch) => setPlan(previous => previous.map(day => day.weekday === weekday ? { ...day, ...patch } : day));
    const replaceBreak = (day, index, patch) => change(day.weekday, {
        breaks: day.breaks.map((pause, position) => position === index ? { ...pause, ...patch } : pause)
    });
    const save = async event => {
        event.preventDefault();
        setBusy(true);
        setError("");
        try {
            await workTimeWrite("post", "/schedule", { effectiveFrom: from, effectiveTo: to || null, week: plan }, userId);
            onSaved();
        } catch (problem) {
            setError(errorText(problem));
        } finally {
            setBusy(false);
        }
    };
    const scheduledMinutes = day => Math.max(0, clockMinutes(day.end) - clockMinutes(day.start) -
        day.breaks.reduce((sum, pause) => sum + Math.max(0, clockMinutes(pause.end) - clockMinutes(pause.start)), 0));
    return <WorkTimePanel title="Regelarbeitszeiten" busy={busy} onClose={onClose}>
        <form className="space-y-4" onSubmit={save}>
            {manager && <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm">Gültig ab
                    <input type="date" required className={fieldClass} value={from} onChange={event => setFrom(event.target.value)} />
                </label>
                <label className="text-sm">Gültig bis (ausschließlich)
                    <input type="date" className={fieldClass} value={to} onChange={event => setTo(event.target.value)} />
                </label>
            </div>}
            {plan.map(day => <fieldset disabled={!manager} key={day.weekday} className="space-y-2 rounded-lg border border-slate-700 p-3">
                <legend className="px-1 text-sm font-medium">{days[day.weekday]}</legend>
                <label className="flex min-h-10 items-center gap-2">
                    <input type="checkbox" checked={day.enabled} onChange={event => change(day.weekday, { enabled: event.target.checked })} />
                    Arbeitstag
                </label>
                {day.enabled && <>
                    <div className="grid grid-cols-2 gap-3">
                        {["start", "end"].map((key, index) => <label key={key} className="text-sm">{index ? "Soll-Ende" : "Soll-Beginn"}
                            <input type="time" required className={fieldClass} value={day[key]} onChange={event => change(day.weekday, { [key]: event.target.value })} />
                        </label>)}
                    </div>
                    {day.breaks.map((pause, index) => <div key={index} className="grid grid-cols-2 gap-3">
                        {["start", "end"].map((key, side) => <label key={key} className="text-sm">{side ? "Pause bis" : "Pause ab"}
                            <input type="time" required className={fieldClass} value={pause[key]} onChange={event => replaceBreak(day, index, { [key]: event.target.value })} />
                        </label>)}
                        {manager && <button type="button" className={buttonClass} onClick={() => change(day.weekday, { breaks: day.breaks.filter((_, position) => position !== index) })}>Pause entfernen</button>}
                    </div>)}
                    {Number.isFinite(scheduledMinutes(day)) && <p className="text-sm text-slate-300">Soll {hoursMinutes(scheduledMinutes(day))} h</p>}
                    {manager && <button type="button" className={buttonClass} onClick={() => change(day.weekday, { breaks: [...day.breaks, { start: "12:00", end: "12:30" }] })}>Sollpause hinzufügen</button>}
                </>}
            </fieldset>)}
            {error && <p role="alert" className="text-rose-200">{error}</p>}
            {manager && <button className={primaryClass} disabled={busy}>Neue Planversion speichern</button>}
        </form>
    </WorkTimePanel>;
}
