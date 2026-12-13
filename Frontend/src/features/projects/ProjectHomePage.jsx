import { useEffect, useState } from "react";
import axios from "axios";
import { Link, useParams } from "react-router";
import { useAuth } from "../../app/providers/AuthContext.js";
import { canAccessRequiredRole } from "../../app/routing/roleAuthorization.js";
import SideBar from "../../shared/components/sideBar.jsx";
import ProjectBar from "../../shared/components/projectBar.jsx";
import ImageGallery from "../../shared/components/images/imageGalery.jsx";
import { EmptyState, PageHeader, StatusIndicator } from "../../shared/components/ui/WorkspaceUi.jsx";
import { downloadFile } from "../../shared/api/file-api.js";
import { getProjectFile } from "../../shared/cache/project-cache.js";
import { hasLocalJsonChanges } from "../../shared/cache/json-cache-refresh.js";
import { getCachedProjectFile } from "../../shared/cache/project-indexed-db.js";
import { getProjectRecord } from "../../shared/projects/project-records.js";
import useCompanySettings from "../../shared/hooks/useCompanySettings.js";
import { formatGermanDate } from "../../shared/utils/date.js";
import { isProjectImageFile } from "./measurement/views/images/projectImages.js";
import { describeProjectWorkflow, projectStateLabels, projectWorkflowStage } from "./project-workflow.js";
import { useDeviceLayout } from "../../shared/workspace/device-layout.js";

const sources = { measurement: "aufmas", cabinet: "cabinet", parts: "list", production: "nesting" };

export default function ProjectHomePage() {
  const { projectId } = useParams();
  return <ProjectHome key={projectId} projectId={projectId} />;
}

function ProjectHome({ projectId }) {
  const phone = useDeviceLayout() === "phone";
  const user = useAuth()?.user;
  const [project, setProject] = useState(null);
  const [customer, setCustomer] = useState(null);
  const [workflow, setWorkflow] = useState(null);
  const [error, setError] = useState("");
  const { settings } = useCompanySettings();
  const workflowStage = projectWorkflowStage(project, settings.management.workflowStates);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function load() {
      const current = await getProjectRecord(projectId);
      if (signal.aborted) return;
      if (!current) throw new Error("Projekt fehlt.");
      setProject(current);
      setCustomer(current.customer ?? current.customerSummary ?? null);

      if (!current.customer && !current.customerSummary && current.customerId && !phone) {
        axios.get(`/api/customers/get/${current.customerId}`, { signal })
          .then(({ data }) => { if (!signal.aborted) setCustomer(data.customer); })
          .catch(() => { /* Projektdaten sind auch ohne Zugriff auf CRM verfügbar. */ });
      }

      if (phone) return;
      const files = Object.entries(sources).map(async ([key, file]) => {
        if (!navigator.onLine && !current.localOnly) {
          const cached = await getCachedProjectFile({ projectId, file: `${file}.json` }).catch(() => null);
          return [key, cached && (hasLocalJsonChanges(cached) || cached.lastValidatedAt) ? cached.data : undefined];
        }
        const value = await getProjectFile({
          projectId,
          file: `${file}.json`,
          loadFromServer: { download: downloadFile, path: `/api/projects/generated/${projectId}/${file}` }
        }).catch(() => undefined);
        return [key, value];
      });
      const [documents, preflight] = await Promise.all([
        Promise.all(files),
        current.localOnly || !navigator.onLine ? null : axios.get(`/api/projects/${projectId}/preflight`, { signal, skipOfflineCache: true })
          .then(({ data }) => data.status).catch(() => null)
      ]);
      if (!signal.aborted) setWorkflow(describeProjectWorkflow(current, Object.fromEntries(documents), preflight));
    }

    load().catch(() => { if (!signal.aborted) setError("Das Projekt konnte nicht geladen werden."); });
    return () => controller.abort();
  }, [projectId, phone]);

  const contactName = customer?.companyName || [customer?.firstName, customer?.lastName].filter(Boolean).join(" ");
  const projectPath = tool => `/Projects/${tool}/${projectId}`;
  const images = (project?.files ?? []).filter(file => (
    file.category !== "production-attachment" && file.category !== "measurement-image" &&
    isProjectImageFile(file)
  ));

  if (phone) return <div className="flex h-dvh overflow-hidden">
    <main className="min-w-0 flex-1 space-y-3 overflow-y-auto p-3">
      <PageHeader title={project?.title || "Projekt"} backTo="/Projects" backLabel="Projekte"
        description={project?.projectNumber}
        status={project && <StatusIndicator>{projectStateLabels[project.status] ?? project.status}</StatusIndicator>} />
      {error && <p role="alert" className="ui-alert">{error}</p>}
      {!project && !error && <p role="status">Projekt wird geladen …</p>}
      {project && <>
        <section className="space-y-2 rounded-xl border border-gray-700 bg-gray-800 p-3">
          <h2 className="font-semibold">Projektdaten</h2>
          <dl className="grid gap-2 text-sm">
            {[
              ["Kunde", contactName], ["Arbeitsphase", workflowStage?.label],
              ["Projektstart", project.startDate && formatGermanDate(project.startDate)],
              ["Montage", project.installationDate && formatGermanDate(project.installationDate)],
              ["Fertigstellung", project.completionDate && formatGermanDate(project.completionDate)]
            ].filter(([, value]) => value).map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-x-3">
              <dt className="text-gray-400">{label}</dt><dd className="min-w-0 break-words">{value}</dd>
            </div>)}
          </dl>
          {project.description && <p className="whitespace-pre-wrap break-words text-sm">{project.description}</p>}
          {project.internalNotes && <p className="whitespace-pre-wrap break-words text-sm">{project.internalNotes}</p>}
        </section>
        <div className="flex flex-wrap gap-2">
          <Link className="ui-button ui-button--primary" to={projectPath("Attachments")}>Anlagen & Pläne</Link>
          <Link className="ui-button" to={projectPath("List")}>Stückliste</Link>
          <Link className="ui-button" to={`${projectPath("List")}?ansicht=notizen`}>Notizen</Link>
          <Link className="ui-button" to={projectPath("Time")}>Zeiterfassung</Link>
          <Link className="ui-button" to={projectPath("Preflight")}>Prüfprotokoll</Link>
          {project.customerId && canAccessRequiredRole(user?.role, "admin") && user.features?.includes("crm") &&
            <Link className="ui-button" to={`/Kontakte/${project.customerId}`}>Kundenkontakt</Link>}
        </div>
      </>}
    </main>
  </div>;

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-gray-900 text-white">
      <SideBar selected={2} />
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="shrink-0 border-b border-gray-700"><ProjectBar selected={0} /></div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-6xl space-y-5 px-4 py-5 sm:px-7">
            <PageHeader data-tour="project-home-summary" title={project?.title || "Projektübersicht"}
              backTo="/Projects" backLabel="Projekte"
              description={project && <div className="flex flex-wrap gap-x-4 gap-y-1">
                {contactName && <span>{contactName}</span>}
                {project.localOnly && !contactName && <span>Lokales Projekt ohne Kunde</span>}
                {project.projectNumber && <span>Projekt-Nr. {project.projectNumber}</span>}
                {project.startDate && <span>Start am {formatGermanDate(project.startDate)}</span>}
              </div>}
              status={project && <StatusIndicator>{projectStateLabels[project.status] ?? project.status ?? "—"}</StatusIndicator>}
            />
            {error && <p className="ui-alert" role="alert">{error}</p>}
            {!project && !error && <p role="status" className="text-sm text-gray-400">Projekt wird geladen …</p>}
            {project && <>
              <section className="space-y-4 rounded-xl border border-gray-700 bg-gray-800 p-4 sm:p-5" aria-labelledby="project-progress">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h2 id="project-progress" className="text-lg font-semibold">Projektfortschritt</h2>
                    <p className="mt-1 text-sm text-gray-400">Arbeitsphase · {workflowStage?.label ?? "Nicht zugeordnet"}</p>
                  </div>
                  {workflow?.next && <Link className="ui-button ui-button--primary" to={projectPath(workflow.next.path)}>
                    {workflow.next.label} <span aria-hidden="true">→</span>
                  </Link>}
                </div>
                <p className="text-xs text-gray-400">Das Prüfprotokoll bezieht sich auf den gespeicherten Serverstand.</p>
                {!workflow ? <p role="status" className="text-sm text-gray-400">Projektfortschritt wird geladen …</p> :
                  <ul className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr))]">
                    {workflow.steps.map(step => <li key={step.path} className="rounded-lg border border-gray-700 bg-gray-900 p-3">
                      <Link className="ui-link mb-1 block text-sm font-medium" to={projectPath(step.path)}>{step.title}</Link>
                      <StatusIndicator tone={step.tone}>{step.status}</StatusIndicator>
                    </li>)}
                  </ul>}
              </section>
              <section data-tour="project-home-content" className="space-y-4 rounded-xl border border-gray-700 bg-gray-800 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold">Projektdetails</h2>
                  <div className="flex flex-wrap gap-2">
                    <Link className="ui-button" to={projectPath("Attachments")}>Anlagen & Fertigungspläne</Link>
                    <Link className="ui-button" data-tour="project-home-print" to={`${projectPath("Aufmas")}?view=expose`}>Exposé & Druckprofile</Link>
                  </div>
                </div>
                {project.description && <p className="whitespace-pre-wrap break-words text-sm text-gray-300">{project.description}</p>}
                <h3 className="font-medium">Projektbilder</h3>
                {images.length > 0 ? <ImageGallery files={images} /> : <EmptyState>Keine Projektbilder vorhanden.</EmptyState>}
              </section>
            </>}
          </div>
        </div>
      </main>
    </div>
  );
}
