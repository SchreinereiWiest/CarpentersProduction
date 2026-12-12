import { useEffect, useState } from "react";
import axios from "axios";
import { Link } from "react-router";
import { useAuth } from "../../app/providers/AuthContext.js";
import { EmptyState, StatusIndicator } from "../../shared/components/ui/WorkspaceUi.jsx";
import { formatGermanDate } from "../../shared/utils/date.js";
import { projectWorkflowStage } from "../projects/project-workflow.js";
import { WorkAreaLayout } from "./WorkAreaLayout.jsx";
import { planningStageIds, projectCustomerName, useWorkAreaProjects } from "./workAreaProjects.js";

export default function PreparationHome() {
  const { user } = useAuth();
  const { canOpenProjects, result, stages } = useWorkAreaProjects(user);
  const canPurchase = user.features?.includes("shop");
  const canPreviewPurchases = canPurchase && user.role === "admin";
  const [purchases, setPurchases] = useState(null);

  useEffect(() => {
    if (!canPreviewPurchases) return;
    const controller = new AbortController();
    axios.get("/api/dashboard", { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setPurchases(data);
    }).catch(() => {
      if (!controller.signal.aborted) setPurchases({});
    });
    return () => controller.abort();
  }, [canPreviewPurchases]);

  const current = result?.projects?.filter(project => project.status !== "archive") ?? [];
  const planning = current.filter(project => planningStageIds.includes(project.managementStage?.stageId));
  const recent = [...current].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "")).slice(0, 7);

  return <WorkAreaLayout title="Arbeitsvorbereitung" actions={canOpenProjects && <div className="flex flex-wrap gap-2">
    <Link className="ui-button ui-button--primary" to="/Projects?bereich=av">Projekte öffnen</Link>
    <Link className="ui-button" to="/Projects/Create" state={{ mode: "create" }}>Projekt anlegen</Link>
  </div>}>
    <div className="grid items-start gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,24rem),1fr))]">
      {canOpenProjects && <section className="space-y-4 rounded-xl border border-gray-700 bg-gray-800 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Zuletzt aktualisierte Projekte</h2>
          {result?.projects && <Link className="ui-link text-sm" to="/Projects?bereich=av&phase=planung">
            {planning.length} {planning.length === 1 ? "Projekt" : "Projekte"} in Planungsphasen
          </Link>}
        </div>
        {!result && <p role="status">Projekte werden geladen …</p>}
        {result?.error && <p role="alert" className="ui-alert">{result.error}</p>}
        {result?.projects && !recent.length && <EmptyState>Keine aktuellen Projekte vorhanden.</EmptyState>}
        {recent.length > 0 && <ul className="divide-y divide-gray-700">
          {recent.map(project => <li key={project.id}>
            <Link to={`/Projects/${project.id}`} aria-label={project.title}
              className="group flex flex-wrap items-center justify-between gap-2 rounded-md px-2 py-3 hover:bg-[var(--theme-surface-muted)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ui-accent)]">
              <div className="min-w-0 break-words">
                <span className="ui-accent-text font-medium group-hover:underline">{project.title}</span>
                <p className="text-sm text-gray-400">
                  {[project.projectNumber, projectCustomerName(project.customer), project.updatedAt && formatGermanDate(project.updatedAt)].filter(Boolean).join(" · ")}
                </p>
              </div>
              <StatusIndicator>{projectWorkflowStage(project, stages)?.label ?? "Ohne Arbeitsphase"}</StatusIndicator>
            </Link>
          </li>)}
        </ul>}
      </section>}
      <div className="space-y-4">
        {canOpenProjects && <section className="space-y-2 rounded-xl border border-gray-700 bg-gray-800 p-4">
          <h2 className="font-semibold">Lager & Material</h2>
          <p className="text-sm text-gray-400">Bestände und Materialdaten findest du im Lager.</p>
          <Link className="ui-button" to="/Storage">Lager öffnen</Link>
        </section>}
        {canPurchase && <section className="space-y-3 rounded-xl border border-gray-700 bg-gray-800 p-4">
          <h2 className="font-semibold">Einkauf</h2>
          {canPreviewPurchases && (!purchases ? <p role="status">Einkaufsübersicht wird geladen …</p>
            : Array.isArray(purchases.releasedPurchases) ? <ul className="space-y-1 text-sm text-gray-300">
              <li><Link className="ui-link" to="/Purchasing?tab=released">
                {purchases.releasedPurchases.length === 100 ? "Mindestens " : ""}{purchases.releasedPurchases.length} {purchases.releasedPurchases.length === 1 ? "freigegebene Position" : "freigegebene Positionen"}
              </Link></li>
              {purchases.openDeliveries?.length > 0 && <li><Link className="ui-link" to="/Purchasing?tab=purchased">
                {purchases.openDeliveries.length} {purchases.openDeliveries.length === 1 ? "Projekt" : "Projekte"} mit offenen Lieferungen und Auftragsbestätigung
              </Link></li>}
            </ul> : <p className="text-sm text-gray-400">Einkaufsübersicht derzeit nicht verfügbar.</p>)}
          <Link className="ui-button" to="/Purchasing">Einkauf öffnen</Link>
        </section>}
      </div>
    </div>
  </WorkAreaLayout>;
}
