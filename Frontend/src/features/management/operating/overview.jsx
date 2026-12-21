import axios from "axios";
import WorkTimeReportDialog from "./WorkTimeReportDialog.jsx";
import { WorkTimeWorkspace } from "../../employees/personal.jsx";
import WorkAssignmentsPanel from "../../assignments/WorkAssignmentsPanel.jsx";
import { assignmentStatuses } from "../../assignments/workAssignmentApi.js";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { dateInBerlin, today } from "@Engine/management/utils/dates.mjs";
import { getWorkTypeLabel, resolveProjectWorkflowStage } from "../../../shared/settings/company-settings.js";
import { useManagement } from "../hooks/useManagement.js";
import { buildEmployeeMetrics } from "../utils/workforceMetrics.js";

const plusDays = (value, days) => {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + days);
  return date.toLocaleDateString("en-CA");
};
const customerName = customer => customer?.companyName || [customer?.firstName, customer?.lastName].filter(Boolean).join(" ") || "Ohne Kundenname";
const inputClass = "w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-white outline-none focus:border-blue-500";
const displayDate = value => new Date(value).toLocaleDateString("de-DE");
const displayInclusiveEnd = value => {
  const date = new Date(value);
  date.setDate(date.getDate() - 1);
  return date.toLocaleDateString("de-DE");
};
const hours = minutes => `${new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 }).format((minutes || 0) / 60)} h`;
const money = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });

export default function ManagementOverview() {
  const { workspace, companySettings, year, busy, request, refresh } = useManagement();
  const navigate = useNavigate();
  const [showTimeAccount, setShowTimeAccount] = useState(false);
  const [showWorkReport, setShowWorkReport] = useState(false);
  const [timeAccountDate, setTimeAccountDate] = useState(null);
  const [planning, setPlanning] = useState(false);
  const [assignmentError, setAssignmentError] = useState("");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState(() => workspace.employees.find(item => item.isActive)?.id || workspace.employees[0]?.id || "");
  const assignmentByEmployee = useMemo(() => workspace.assignments.reduce((groups, item) => {
    (groups[item.assigneeId] ||= []).push(item);
    return groups;
  }, {}), [workspace.assignments]);
  const openTasks = useMemo(() => (workspace.workAssignments || []).filter(task => task.status !== "completed"), [workspace.workAssignments]);
  const workAssignmentByEmployee = useMemo(() => openTasks.reduce((groups, task) => {
    task.assignees.forEach(assignee => (groups[assignee.id] ||= []).push(task));
    return groups;
  }, {}), [openTasks]);
  const assignedProjectIds = new Set(openTasks.map(item => item.project?.id).filter(Boolean));
  const stageByProject = new Map((workspace.projectStages || []).map(item => [item.projectId, item.stageId]));
  const activeEmployees = workspace.employees.filter(item => item.isActive);
  const profile = (workspace.employeeProfiles || []).find(item => item.userId === selectedEmployeeId);
  const profileKey = `${selectedEmployeeId}:${profile?.updatedAt || "new"}`;
  const [profileState, setProfileState] = useState(() => ({ key: profileKey, vacationDays: profile?.vacationDays ?? 30, annualSalary: profile?.annualSalary ?? 0 }));
  const profileDraft = profileState.key === profileKey
    ? profileState
    : { key: profileKey, vacationDays: profile?.vacationDays ?? 30, annualSalary: profile?.annualSalary ?? 0 };
  const selectedEmployee = workspace.employees.find(item => item.id === selectedEmployeeId);
  const metrics = useMemo(() => buildEmployeeMetrics({
    employeeId: selectedEmployeeId,
    year,
    settings: companySettings,
    timeSummary: workspace.timeSummary || [],
    vacationEvents: workspace.vacationEvents || [],
    vacationDays: profileDraft.vacationDays
  }), [companySettings, profileDraft.vacationDays, selectedEmployeeId, workspace.timeSummary, workspace.vacationEvents, year]);
  const setProfileValue = (key, value) => setProfileState({ ...profileDraft, key: profileKey, [key]: value });

  const refreshTasks = () => refresh().catch(error => setAssignmentError(error.response?.data?.message || "Aufträge konnten nicht aktualisiert werden."));

  const openCalendarPlanning = (assignment, project, employee) => {
    const schedule = (workspace.projectSchedules || []).find(item => item.projectId === project.id);
    const preliminaryStart = schedule?.plannedStart?.slice(0, 10)
      || (project.startDate ? dateInBerlin(project.startDate) : today());
    const preliminaryEnd = String(schedule?.plannedEnd || project.installationDate || plusDays(preliminaryStart, 7)).slice(0, 10);
    navigate(`/Calendar?view=month&date=${preliminaryStart}`, { state: { projectPeriod: {
      assignmentId: assignment.id,
      projectId: project.id,
      projectTitle: project.title,
      assigneeId: employee.id,
      assigneeName: employee.name,
      info: assignment.info || "",
      preliminaryStart,
      preliminaryEnd
    } } });
  };

  const planTask = async (task, employee, project, previous) => {
    if (previous) {
      openCalendarPlanning(previous, project, employee);
      return;
    }
    setPlanning(true);
    setAssignmentError("");
    try {
      const { data } = await axios.post("/api/management/assignments", {
        projectId: project.id, assigneeId: employee.id, info: task.info, planningOnly: true
      });
      openCalendarPlanning(data, project, employee);
    } catch (error) {
      setAssignmentError(error.response?.data?.message || "Die Kalenderplanung konnte nicht geöffnet werden.");
    } finally {
      setPlanning(false);
    }
  };

  return <div className="space-y-6">
    <div data-tour="management-metrics" className="grid gap-4 sm:grid-cols-3">
      <Metric label="Aktive Mitarbeitende" value={activeEmployees.length} />
      <Metric label="Laufende Zuweisungen" value={openTasks.length} />
      <Metric label="Noch nicht zugewiesene Projekte" value={workspace.projects.filter(item => !assignedProjectIds.has(item.id)).length} />
    </div>

    <WorkAssignmentsPanel title="Aufträge zuweisen" initialView="team" tour="management-assignment" defaultPrivate={false} onChanged={refreshTasks} />
    {assignmentError && <p role="alert" className="text-sm text-rose-300">{assignmentError}</p>}

    <div className="grid gap-4 xl:grid-cols-2">
      {workspace.employees.map(employee => {
        const assignments = assignmentByEmployee[employee.id] || [];
        const tasks = workAssignmentByEmployee[employee.id] || [];
        const taskProjectIds = new Set(tasks.map(task => task.project?.id));
        const otherPeriods = assignments.filter(item => item.calendarEvent && !taskProjectIds.has(item.projectId));
        return <section key={employee.id} className={`rounded-2xl border bg-gray-800 p-5 ${employee.isActive ? "border-gray-700" : "border-gray-800 opacity-65"}`}>
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold">{employee.name}</h2>
              <p className="mt-1 text-xs text-gray-500">{employee.role} · {employee.isActive ? "aktiv" : "deaktiviert"}</p>
            </div>
            <span className="rounded-full bg-gray-900 px-3 py-1 text-sm text-blue-300">{tasks.length} {tasks.length === 1 ? "Auftrag" : "Aufträge"}</span>
          </div>
          <div className="mt-4 space-y-3">
            {!tasks.length && !otherPeriods.length && <p className="text-sm text-gray-500">Keine offenen Aufträge.</p>}
            {tasks.map(task => {
              const project = workspace.projects.find(item => item.id === task.project?.id);
              const period = assignments.find(item => item.projectId === project?.id);
              return <article key={task.id} className="rounded-xl border border-gray-700 bg-gray-900 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <Link to={`?auftrag=${task.id}#auftraege`} className="font-semibold text-blue-300 hover:underline">{task.title}</Link>
                    {project && <p className="mt-1 text-xs text-gray-500">{customerName(project.customer)} · {resolveProjectWorkflowStage(companySettings.management.workflowStates, stageByProject.get(project.id))?.label ?? "—"}</p>}
                  </div>
                  <span className="text-xs text-gray-400">{assignmentStatuses[task.status]}</span>
                </div>
                {project && <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button type="button" disabled={planning || !employee.isActive} onClick={() => planTask(task, employee, project, period)} className="rounded-lg border border-blue-800 px-3 py-2 text-xs text-blue-300 hover:bg-blue-950 disabled:opacity-50">{period?.calendarEvent ? "Zeitraum ändern" : "Projektzeitraum im Kalender"}</button>
                  {period?.calendarEvent && <span className="text-xs text-green-300">{displayDate(period.calendarEvent.startAt)} – {displayInclusiveEnd(period.calendarEvent.endAt)}</span>}
                  {period?.calendarEvent && <button type="button" disabled={busy} onClick={() => request("delete", `/assignments/${period.id}?planningOnly=true`, undefined, "Zeitraum entfernt.")} className="text-xs text-rose-300 hover:underline">Zeitraum entfernen</button>}
                </div>}
              </article>;
            })}
            {otherPeriods.map(period => {
              const project = workspace.projects.find(item => item.id === period.projectId);
              if (!project) return null;
              return <article key={period.id} className="rounded-xl border border-gray-700 bg-gray-900 p-4">
                <Link to={`/Projects/${project.id}`} className="font-medium text-blue-300 hover:underline">{project.title}</Link>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-green-300">{displayDate(period.calendarEvent.startAt)} – {displayInclusiveEnd(period.calendarEvent.endAt)}</span>
                  <button type="button" onClick={() => openCalendarPlanning(period, project, employee)} className="rounded-lg border border-blue-800 px-3 py-2 text-blue-300">Zeitraum ändern</button>
                  <button type="button" disabled={busy} onClick={() => request("delete", `/assignments/${period.id}?planningOnly=true`, undefined, "Zeitraum entfernt.")} className="text-rose-300 hover:underline">Zeitraum entfernen</button>
                </div>
              </article>;
            })}
          </div>
        </section>;
      })}
    </div>

    <section data-tour="management-employees" className="rounded-2xl border border-gray-700 bg-gray-800 p-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">Mitarbeiterdaten {year}</h2>
          <p className="mt-1 text-sm text-gray-400">Arbeitszeit, Jahreskapazität, Urlaub und Gehalt je Mitarbeiter auswerten.</p>
        </div>
        <Field label="Mitarbeiter auswählen">
          <select value={selectedEmployeeId} onChange={event => { setSelectedEmployeeId(event.target.value); setTimeAccountDate(null); }} className={`${inputClass} min-w-64`}>
            {workspace.employees.map(employee => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
          </select>
        </Field>
      </div>

      {selectedEmployee && <div className="mt-5 space-y-5">
        <div className="flex flex-wrap gap-2">
          <button type="button" aria-expanded={showTimeAccount} onClick={() => setShowTimeAccount(value => !value)}
            className="rounded-lg border border-gray-600 px-4 py-2 text-sm hover:bg-gray-700">Zeitkonto / Überstunden</button>
          <button type="button" onClick={() => setShowWorkReport(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-600 px-4 py-2 text-sm hover:bg-gray-700">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="size-4">
              <path d="M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6zM17 12h1" />
            </svg>
            Arbeitszeitnachweis
          </button>
        </div>
        {showTimeAccount && <WorkTimeWorkspace key={`${selectedEmployeeId}:${timeAccountDate ?? ""}`} userId={selectedEmployeeId} manager
          initialDate={timeAccountDate ?? (Number(today().slice(0, 4)) === Number(year) ? today() : `${year}-01-01`)}
          initialTab={timeAccountDate ? "today" : "account"} settings={companySettings} />}
        {showWorkReport && <WorkTimeReportDialog employeeId={selectedEmployeeId} employees={workspace.employees}
          initialMonth={Number(today().slice(0, 4)) === Number(year) ? today().slice(0, 7) : `${year}-01`}
          onClose={() => setShowWorkReport(false)} onOpenDays={(id, date) => {
            setSelectedEmployeeId(id);
            setTimeAccountDate(date);
            setShowTimeAccount(true);
            setShowWorkReport(false);
          }} />}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Metric label="Produktive Stunden" value={hours(metrics.productiveMinutes)} />
          <Metric label="Unproduktive Stunden" value={hours(metrics.unproductiveMinutes)} />
          <Metric label="Gebuchte Stunden gesamt" value={hours(metrics.productiveMinutes + metrics.unproductiveMinutes)} />
          <Metric label="Maximale Jahresarbeitszeit" value={hours(metrics.maximumMinutes)} />
          <Metric label="Nach erfasstem Urlaub verfügbar" value={hours(Math.max(0, metrics.maximumMinutes - metrics.vacationMinutes))} />
          <Metric label="Erfasstes Jahresgehalt" value={money.format(Number(profileDraft.annualSalary || 0))} />
        </div>

        <div className="grid gap-5 xl:grid-cols-[1.4fr_1fr]">
          <div className="overflow-hidden rounded-xl border border-gray-700">
            <table className="w-full text-sm">
              <thead className="bg-gray-900 text-left text-xs uppercase tracking-wider text-gray-500"><tr><th className="px-4 py-3">Kostenstelle / Tätigkeit</th><th className="px-4 py-3 text-right">Produktive Zeit</th></tr></thead>
              <tbody className="divide-y divide-gray-700">
                {metrics.productiveRows.map((row, index) => <tr key={`${row.workType}:${row.customWorkType || ""}:${index}`}><td className="px-4 py-3">{getWorkTypeLabel(companySettings.workTypes, row.workType, row.customWorkType)}</td><td className="px-4 py-3 text-right font-medium text-blue-300">{hours(row.minutes)}</td></tr>)}
                {!metrics.productiveRows.length && <tr><td colSpan="2" className="px-4 py-8 text-center text-gray-500">Für dieses Jahr wurden noch keine produktiven Stunden erfasst.</td></tr>}
              </tbody>
              <tfoot className="bg-gray-900/60 font-semibold"><tr><td className="px-4 py-3">Summe</td><td className="px-4 py-3 text-right">{hours(metrics.productiveMinutes)} / {hours(metrics.maximumMinutes)}</td></tr></tfoot>
            </table>
          </div>

          <div className="rounded-xl border border-gray-700 bg-gray-900 p-4">
            <h3 className="font-semibold">Urlaub und Gehalt</h3>
            <p className="mt-1 text-xs text-gray-500">Urlaub wird gegen die Arbeitsblöcke des jeweiligen Tages gerechnet. Kurze Freitage und untertägige Abwesenheiten belasten nur die tatsächlich fehlenden Stunden.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Field label="Verfügbare Urlaubstage"><input type="number" min="0" max="366" step="0.5" value={profileDraft.vacationDays} onChange={event => setProfileValue("vacationDays", event.target.value)} className={inputClass} /></Field>
              <Field label="Jahresgehalt"><div className="flex items-center gap-2"><input type="number" min="0" step="0.01" value={profileDraft.annualSalary} onChange={event => setProfileValue("annualSalary", event.target.value)} className={inputClass} /><span className="text-gray-500">€</span></div></Field>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-gray-500">Urlaubsanspruch</dt><dd className="mt-1 font-medium">{hours(metrics.entitlementMinutes)}</dd></div>
              <div><dt className="text-gray-500">Kalenderverbrauch</dt><dd className="mt-1 font-medium text-amber-300">{hours(metrics.vacationMinutes)}</dd></div>
              <div><dt className="text-gray-500">Verbleibend</dt><dd className="mt-1 font-medium text-green-300">{hours(metrics.remainingVacationMinutes)}</dd></div>
              <div><dt className="text-gray-500">Ø Regelarbeitstag</dt><dd className="mt-1 font-medium">{hours(metrics.regularDayMinutes)}</dd></div>
            </dl>
            <button type="button" disabled={busy} onClick={() => request("put", `/employees/${selectedEmployeeId}/profile`, { vacationDays: profileDraft.vacationDays, annualSalary: profileDraft.annualSalary }, "Mitarbeiterdaten gespeichert.")} className="mt-5 w-full rounded-lg bg-blue-600 px-4 py-2 font-medium hover:bg-blue-500 disabled:opacity-50">Urlaub und Gehalt speichern</button>
          </div>
        </div>
      </div>}
    </section>
  </div>;
}

function Metric({ label, value }) {
  return <div className="rounded-2xl border border-gray-700 bg-gray-800 p-5"><p className="text-sm text-gray-400">{label}</p><p className="mt-2 text-3xl font-semibold text-blue-300">{value}</p></div>;
}

function Field({ label, children }) {
  return <label className="block text-sm text-gray-400"><span className="mb-1.5 block">{label}</span>{children}</label>;
}
