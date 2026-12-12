import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useAuth } from "../../app/providers/AuthContext.js";
import { EmptyState, StatusIndicator } from "../../shared/components/ui/WorkspaceUi.jsx";
import { assignmentDueDate, assignmentStatuses, loadAssignments } from "../assignments/workAssignmentApi.js";
import { euro, officeApi } from "../management/office/officeApi.js";
import { WorkAreaLayout } from "./WorkAreaLayout.jsx";

const taskRoute = "/Buero/Auftraege";
const officeRoute = "/Management/Office";
const card = "space-y-3 rounded-xl border border-gray-700 bg-gray-800 p-4";

function Metric({ label, value, to }) {
  return <Link to={to} className={`${card} ui-link block`}>
    <span className="block text-sm">{label}</span>
    <strong className="block text-lg text-gray-100">{value}</strong>
  </Link>;
}

export default function OfficeHome() {
  const { user } = useAuth();
  const canManageBusiness = user.features?.includes("business-management");
  const [office, setOffice] = useState(null);
  const [tasks, setTasks] = useState(null);
  const [blocked, setBlocked] = useState(null);
  const [overdue, setOverdue] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    loadAssignments({ view: "team", status: "active", limit: 6 }, signal).then(data => {
      if (!signal.aborted) setTasks(data);
    }).catch(() => { if (!signal.aborted) setTasks({ error: true }); });
    loadAssignments({ view: "team", due: "overdue", limit: 1, includeTotal: true }, signal).then(data => {
      if (!signal.aborted) setOverdue(data);
    }).catch(() => { if (!signal.aborted) setOverdue({}); });
    if (canManageBusiness) {
      officeApi("get", "/overview", { signal }).then(data => {
        if (!signal.aborted) setOffice(data);
      }).catch(() => { if (!signal.aborted) setOffice({ error: true }); });
    } else {
      loadAssignments({ view: "team", status: "blocked", limit: 1, includeTotal: true }, signal).then(data => {
        if (!signal.aborted) setBlocked(data);
      }).catch(() => { if (!signal.aborted) setBlocked({ error: true }); });
    }
    return () => controller.abort();
  }, [canManageBusiness]);

  const metricValue = (result, value) => !result ? "Wird geladen …" : value ?? "Nicht verfügbar";
  const overdueMetric = <Metric label="Überfällige Aufträge" value={metricValue(overdue, overdue?.total)} to={`${taskRoute}?due=overdue`} />;

  return <WorkAreaLayout title="Büro" actions={<div className="flex flex-wrap gap-2">
    <Link className="ui-button ui-button--primary" to={taskRoute}>Zuweisungen verwalten</Link>
    {canManageBusiness && <Link className="ui-button" to="/Management">Management öffnen</Link>}
  </div>}>
    {canManageBusiness ? <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr))]">
      <Metric label="Offene Büroaufträge" value={metricValue(office, office?.taskCount)} to={`${officeRoute}?view=documents&list=tasks`} />
      <Metric label="Offene Eingangsbelege" value={metricValue(office, office?.receiptCount)} to={`${officeRoute}?view=documents&list=receipts`} />
      {overdueMetric}
      <Metric label="Geplante Ausgaben · 30 Tage" value={metricValue(office, office?.expense == null ? null : euro(office.expense))} to={`${officeRoute}?view=liquidity&kind=expense`} />
    </div> : <div className="grid gap-3 sm:grid-cols-2">
      {overdueMetric}
      <Metric label="Blockierte Aufträge" to={`${taskRoute}?status=blocked`} value={metricValue(blocked, blocked?.total)} />
    </div>}
    <div className="grid items-start gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,25rem),1fr))]">
      <section className={card}>
        <h2 className="font-semibold">Aufgaben & Zuweisungen</h2>
        <div className="flex flex-wrap gap-2">
          <Link className="ui-button" to={`${taskRoute}?assignee=unassigned`}>Unzugewiesen</Link>
          <Link className="ui-button" to={`${taskRoute}?status=open`}>Offen</Link>
          <Link className="ui-button" to={`${taskRoute}?status=in_progress`}>In Arbeit</Link>
          <Link className="ui-button" to={`${taskRoute}?status=blocked`}>Blockiert</Link>
          <Link className="ui-button" to={`${taskRoute}?due=overdue`}>Überfällig</Link>
        </div>
        {!tasks && <p role="status">Aufträge werden geladen …</p>}
        {tasks?.error && <p role="alert" className="ui-alert">Aufträge konnten nicht geladen werden.</p>}
        {tasks?.assignments?.length === 0 && <EmptyState>Keine offenen Teamaufträge sichtbar.</EmptyState>}
        {tasks?.assignments?.length > 0 && <ul className="divide-y divide-gray-700">
          {tasks.assignments.map(task => <li key={task.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
            <div className="min-w-0">
              <Link className="ui-link break-words" to={`${taskRoute}?auftrag=${encodeURIComponent(task.id)}`}>{task.title}</Link>
              <p className="text-sm text-gray-400">
                {[task.assignees.map(person => person.name).join(", ") || "Unzugewiesen", assignmentDueDate(task.dueDate)].filter(Boolean).join(" · ")}
              </p>
            </div>
            <StatusIndicator tone={task.status === "blocked" ? "warning" : "neutral"}>{assignmentStatuses[task.status]}</StatusIndicator>
          </li>)}
        </ul>}
      </section>
      {canManageBusiness && <section className={card}>
        <h2 className="font-semibold">Büroarbeiten</h2>
        {office?.error && <p role="alert" className="ui-alert">Die Übersicht zu Büroarbeiten ist derzeit nicht verfügbar.</p>}
        <Link className="ui-link block" to={`${officeRoute}?view=documents&list=receipts&filter=inbox`}>Zu prüfende Belege</Link>
        <Link className="ui-link block" to={`${officeRoute}?view=liquidity&filter=overdue`}>Überfällige Zahlungen</Link>
        {office?.overdueRows?.length > 0 && <ul className="space-y-1 text-sm text-gray-300">
          {office.overdueRows.slice(0, 3).map(row => <li key={row.id}>{row.title} · {euro(row.remaining)}</li>)}
        </ul>}
        <div className="flex flex-wrap gap-2">
          <Link className="ui-button" to={officeRoute}>Büroarbeiten öffnen</Link>
          <Link className="ui-button" to="/Management/Goals">Jahresziele</Link>
        </div>
      </section>}
    </div>
  </WorkAreaLayout>;
}
