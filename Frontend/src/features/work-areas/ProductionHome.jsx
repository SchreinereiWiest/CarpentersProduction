import { useEffect, useState } from "react";
import axios from "axios";
import { Link, useSearchParams } from "react-router";
import { useAuth } from "../../app/providers/AuthContext.js";
import { EmptyState, StatusIndicator } from "../../shared/components/ui/WorkspaceUi.jsx";
import { formatGermanDate } from "../../shared/utils/date.js";
import { preflightStatuses } from "../projects/preflight/preflight-status.js";
import { projectStateLabels, projectWorkflowStage } from "../projects/project-workflow.js";
import { WorkAreaLayout } from "./WorkAreaLayout.jsx";
import { isProductionProject, projectCustomerName, useWorkAreaProjects } from "./workAreaProjects.js";

const projectTools = [
  ["Attachments", "Pläne & Anlagen"], ["Preflight", "Prüfprotokoll"],
  ["Nesting", "Nesting"], ["Cut", "Zuschnitt"], ["Cnc", "CNC"], ["List", "Stückliste"]
];

function ProductionTools({ project }) {
  const [report, setReport] = useState(null);
  const { id, localOnly } = project;

  useEffect(() => {
    if (localOnly) return;
    const controller = new AbortController();
    axios.get(`/api/projects/${id}/preflight`, { signal: controller.signal, skipOfflineCache: true }).then(({ data }) => {
      if (!controller.signal.aborted) setReport({ status: data.status });
    }).catch(() => { if (!controller.signal.aborted) setReport({ error: true }); });
    return () => controller.abort();
  }, [id, localOnly]);

  const status = preflightStatuses[report?.status];

  return <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">{project.title}</h2>
      <Link className="ui-link text-sm" to={`/Projects/${id}`}>Projektübersicht</Link>
    </div>
    <div>
      <h3 className="mb-1 text-xs text-gray-400">Technischer Prüf- und Freigabestand</h3>
      {status ? <>
        <StatusIndicator tone={status[2]}>{status[0]}</StatusIndicator>
        <p className="mt-1 text-sm text-gray-400">{status[1]}</p>
      </> : localOnly || report ? <p className="text-sm text-gray-400">Prüfstand nicht verfügbar.</p>
        : <p role="status" className="text-sm text-gray-400">Prüfstand wird geladen …</p>}
    </div>
    <div className="flex flex-wrap gap-2">
      {projectTools.map(([path, label]) => <Link key={path} to={`/Projects/${path}/${id}`} className="ui-button">{label}</Link>)}
    </div>
  </>;
}

export default function ProductionHome() {
  const { user } = useAuth();
  const { result, stages } = useWorkAreaProjects(user);
  const [params, setParams] = useSearchParams();
  const projectId = params.get("projekt");
  const sortBy = params.get("sort");
  const projects = (result?.projects ?? []).filter(isProductionProject)
    .sort((a, b) => sortBy === "termin"
      ? (a.installationDate ?? "9999").localeCompare(b.installationDate ?? "9999")
      : (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  const project = projects.find(item => item.id === projectId);

  function choose(key, value) {
    setParams(current => {
      if (value) current.set(key, value);
      else current.delete(key);
      return current;
    });
  }

  return <WorkAreaLayout title="Fertigung" actions={<div className="flex flex-wrap gap-2">
    <Link className="ui-button ui-button--primary" to="/Projects?bereich=fertigung&phase=fertigung">Projekte öffnen</Link>
    <Link className="ui-button" to="/Fertigung/Praxis">Praxis öffnen</Link>
  </div>}>
    <div className="grid items-start gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,25rem),1fr))]">
      <section className="space-y-3 rounded-xl border border-gray-700 bg-gray-800 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Aktuelle Projekte {result?.projects && <StatusIndicator>{projects.length}</StatusIndicator>}</h2>
          {projects.length > 1 && <label className="text-sm text-gray-300">Reihenfolge
            <select className="ml-2 rounded-md border border-gray-600 bg-gray-900 p-2" value={sortBy ?? ""}
              onChange={event => choose("sort", event.target.value)}>
              <option value="">Zuletzt geändert</option><option value="termin">Montagetermin</option>
            </select>
          </label>}
        </div>
        {!result && <p role="status">Projekte werden geladen …</p>}
        {result?.error && <p role="alert" className="ui-alert">{result.error}</p>}
        {result?.projects && !projects.length && <EmptyState>Keine aktiven Projekte oder Projekte in Fertigungsphasen vorhanden.</EmptyState>}
        {projects.length > 0 && <ul className="divide-y divide-gray-700">
          {projects.map(item => <li key={item.id} className="relative flex flex-wrap items-center justify-between gap-2 rounded-md px-2 py-3 has-[a:hover]:bg-[var(--theme-surface-muted)]">
            <div className="min-w-0 break-words">
              <Link to={`/Projects/${item.id}`}
                className="ui-accent-text font-medium hover:underline after:absolute after:inset-0 after:rounded-md focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-[var(--ui-accent)]">{item.title}</Link>
              <p className="text-sm text-gray-400">
                {[item.projectNumber, projectCustomerName(item.customer), item.installationDate && `Montage ${formatGermanDate(item.installationDate)}`].filter(Boolean).join(" · ")}
              </p>
              <p className="text-xs text-gray-400">{projectWorkflowStage(item, stages)?.label ?? "Ohne Arbeitsphase"} · {projectStateLabels[item.status] ?? item.status}</p>
            </div>
            <button type="button" className="ui-button relative z-10" aria-pressed={projectId === item.id}
              onClick={() => choose("projekt", item.id)}>Werkzeuge<span className="sr-only"> für {item.title}</span></button>
          </li>)}
        </ul>}
      </section>
      <section className="space-y-3 rounded-xl border border-gray-700 bg-gray-800 p-4">
        {project ? <ProductionTools key={project.id} project={project} /> :
          <EmptyState>{projectId && result?.projects ? "Das gewählte Projekt ist in dieser Ansicht nicht verfügbar." : "Wähle ein Projekt für die Fertigungswerkzeuge."}</EmptyState>}
      </section>
    </div>
  </WorkAreaLayout>;
}
