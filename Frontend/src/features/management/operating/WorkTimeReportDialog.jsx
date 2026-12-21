import { useState } from "react";
import axios from "axios";
import WorkTimePanel from "../../employees/WorkTimePanel.jsx";
import {
    buttonClass, clock, dayLabel, errorText, fieldClass, hoursMinutes, lastDayOfMonth, primaryClass
} from "../../employees/work-time-ui.js";

const endpoint = "/api/management/time-reports";
const columns = ["Datum", "Beginn", "Ende", "Pausen", "Netto", "Soll", "Differenz", "Hinweis"];

export default function WorkTimeReportDialog({ employeeId, employees, initialMonth, onClose, onOpenDays }) {
    const [userId, setUserId] = useState(employeeId);
    const [month, setMonth] = useState(initialMonth);
    const [customRange, setCustomRange] = useState(false);
    const [from, setFrom] = useState(`${initialMonth}-01`);
    const [to, setTo] = useState(() => lastDayOfMonth(initialMonth));
    const [report, setReport] = useState(null);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const change = (setter, value) => {
        setter(value);
        setReport(null);
        setError("");
        setMessage("");
    };
    const parameters = () => ({
        userId, from: customRange ? from : `${month}-01`, to: customRange ? to : lastDayOfMonth(month)
    });
    const retrieve = async action => {
        setBusy(true);
        setError("");
        setMessage("");
        const printWindow = action === "print" ? window.open("", "_blank") : null;
        try {
            const params = parameters();
            if (action === "preview") {
                const { data } = await axios.get(endpoint, { params, skipOfflineCache: true });
                setReport(data);
                return;
            }
            const { data, headers } = await axios.get(`${endpoint}/pdf`, {
                params: { ...params, revision: report?.revision }, responseType: "blob", skipOfflineCache: true
            });
            const utfName = headers["content-disposition"]?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
            const named = headers["content-disposition"]?.match(/filename="([^"]+)"/i)?.[1];
            const name = utfName ? decodeURIComponent(utfName) : named ?? `Arbeitszeitnachweis_${params.from.slice(0, 7)}.pdf`;
            const url = URL.createObjectURL(data);
            if (printWindow) {
                printWindow.opener = null;
                printWindow.location.replace(url);
                setMessage("PDF geöffnet. Im PDF-Betrachter kann der Nachweis gedruckt werden.");
            } else {
                const download = document.createElement("a");
                download.href = url;
                download.download = name;
                document.body.append(download);
                download.click();
                download.remove();
                setMessage(action === "print" ? "PDF heruntergeladen. Öffne es zum Drucken." : "PDF heruntergeladen.");
            }
            window.setTimeout(() => URL.revokeObjectURL(url), 120_000);
        } catch (problem) {
            printWindow?.close();
            const body = problem.response?.data;
            if (body instanceof Blob) {
                try { setError(JSON.parse(await body.text()).message || errorText(problem)); }
                catch { setError(errorText(problem)); }
            } else setError(errorText(problem));
        } finally {
            setBusy(false);
        }
    };
    const coverage = report?.coverage;
    const valid = userId && (customRange ? from && to && from <= to : /^\d{4}-\d{2}$/.test(month));

    return <WorkTimePanel centered title="Arbeitszeitnachweis" busy={busy} onClose={onClose}>
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); void retrieve("preview"); }}>
            <fieldset disabled={busy} className="space-y-3">
                <label className="block text-sm">Mitarbeiter
                    <select className={fieldClass} value={userId} onChange={event => change(setUserId, event.target.value)}>
                        {employees.map(employee => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                    </select>
                </label>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                    <input type="checkbox" checked={customRange} onChange={event => change(setCustomRange, event.target.checked)} />
                    Eigenen Zeitraum wählen
                </label>
                {customRange ? <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm">Von
                        <input type="date" required className={fieldClass} value={from} onChange={event => change(setFrom, event.target.value)} />
                    </label>
                    <label className="block text-sm">Bis einschließlich
                        <input type="date" required className={fieldClass} value={to} min={from} onChange={event => change(setTo, event.target.value)} />
                    </label>
                </div> : <label className="block text-sm">Monat und Jahr
                    <input type="month" required className={fieldClass} value={month} onChange={event => change(setMonth, event.target.value)} />
                </label>}
            </fieldset>
            <div className="flex flex-wrap gap-2">
                <button className={buttonClass} disabled={!valid || busy}>Vorschau</button>
                <button type="button" className={primaryClass} disabled={!valid || busy} onClick={() => retrieve("pdf")}>PDF erstellen</button>
                <button type="button" className={buttonClass} disabled={!valid || busy} onClick={() => retrieve("print")}>Drucken</button>
            </div>
            {busy && <p role="status">Arbeitszeitnachweis wird geladen …</p>}
            {error && <p role="alert" className="text-sm text-rose-200">{error}</p>}
            {message && <p role="status" className="text-sm text-emerald-200">{message}</p>}
        </form>
        {report && <div className="mt-4 space-y-4">
            <section className="space-y-2 rounded-lg border border-slate-700 p-3" aria-label="Stand des Nachweises">
                <p className={coverage.incomplete ? "font-semibold text-amber-200" : "font-semibold text-emerald-200"}>{
                    !coverage.hadData ? "Keine Daten · vorläufig"
                        : coverage.incomplete ? "Vorläufig / unvollständig" : "Vollständig"
                }</p>
                {coverage.missing.length > 0 && <p className="text-sm">Fehlende Aufzeichnungen: {coverage.missing.map(dayLabel).join(", ")}</p>}
                {coverage.pending.length > 0 && <p className="text-sm">Offene Arbeitstage: {coverage.pending.map(dayLabel).join(", ")}</p>}
                {coverage.planned?.length > 0 && <p className="text-sm">{coverage.planned.length} geplante Arbeitstage liegen in der Zukunft.</p>}
                {coverage.open.length > 0 && <p className="text-sm">Pausen prüfen: {coverage.open.map(dayLabel).join(", ")}</p>}
                {coverage.corrected.length > 0 && <p className="text-sm">Nachträglich korrigiert: {coverage.corrected.map(dayLabel).join(", ")}</p>}
                <button type="button" className={buttonClass} onClick={() => onOpenDays(userId, coverage.missing[0] ?? coverage.pending[0] ?? report.reportPeriod.from)}>Tagesnachweise öffnen</button>
            </section>
            {report.weekGroups.map(week => <section key={`${week.year}-${week.week}`} className="overflow-x-auto">
                <h3 className="mb-1 font-semibold">KW {week.week} / {week.year}</h3>
                <table className="min-w-full text-left text-xs">
                    <thead><tr>{columns.map(label => <th key={label} scope="col" className="px-2 py-1">{label}</th>)}</tr></thead>
                    <tbody>{week.rows.map(row => <tr key={row.date} className="border-t border-slate-700">
                        {[dayLabel(row.date), clock(row.startAt), clock(row.endAt), hoursMinutes(row.breakMinutes),
                            hoursMinutes(row.netMinutes), hoursMinutes(row.targetMinutes), hoursMinutes(row.differenceMinutes, true),
                            row.notes.join(" · ")].map((value, index) => <td key={index} className="px-2 py-1">{value}</td>)}
                    </tr>)}</tbody>
                    <tfoot><tr className="border-t border-slate-500">
                        <th colSpan="3" scope="row" className="px-2 py-1">KW-Summe</th>
                        {["breakMinutes", "netMinutes", "targetMinutes", "differenceMinutes"].map(field =>
                            <td key={field} className="px-2 py-1">{hoursMinutes(week.totals[field], field === "differenceMinutes")}</td>)}
                        <td />
                    </tr></tfoot>
                </table>
            </section>)}
            <p className="text-sm">Netto {hoursMinutes(report.totals.netMinutes)} h · Soll {hoursMinutes(report.totals.targetMinutes)} h · Zeitkontostand {hoursMinutes(report.account.closingMinutes, true)} h</p>
        </div>}
    </WorkTimePanel>;
}
