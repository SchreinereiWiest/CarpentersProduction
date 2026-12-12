import { EmptyState, StatusIndicator } from "../../../shared/components/ui/WorkspaceUi.jsx";
import { Fragment, useMemo, useState } from "react";
import { Link } from "react-router";

import { createCommission } from "../../commercial/commercialApi.js";
import { formatGermanDate } from "../../../shared/utils/date.js";
import useCompanySettings from "../../../shared/hooks/useCompanySettings.js";
import { projectWorkflowStage } from "../../projects/project-workflow.js";

const documentLabel = type => type === "invoice" ? "Rechnung" : "Angebot";

export function CustomerProjectsList({ projects, commissions, selectionMode, selectedProjectIds, onToggleProject, onOpenDocument, onRemoveCommission, canOpenProjects, canOpenCommission, documentsLoading = false }) {
  const { settings } = useCompanySettings();
  const grouped = useMemo(() => {
    const byCommission = new Map(commissions.map(commission => [commission.id, { ...commission, projects: [] }]));
    const standalone = [];
    for (const project of projects) {
      if (byCommission.has(project.commissionId)) byCommission.get(project.commissionId).projects.push(project);
      else standalone.push(project);
    }
    return { commissions: [...byCommission.values()].filter(commission => commission.projects.length > 0), standalone };
  }, [commissions, projects]);

  const visibleProjects = selectionMode ? grouped.standalone : projects;
  const projectRow = (project, nested = false) => {
    const selected = selectedProjectIds.includes(project.id);
    return (
      <tr key={project.id} className={`border-t border-slate-700 ${selected ? "bg-[var(--theme-accent-soft)]" : "bg-gray-800"}`}>
        <td data-label="Projekt" className={`px-5 py-4 ${nested ? "sm:pl-10" : ""}`}>
          <div className="min-w-0">
            {selectionMode ? <label className="flex min-h-10 items-center gap-2 font-medium">
              <input type="checkbox" checked={selected} onChange={() => onToggleProject(project.id)} className="size-4 shrink-0" />
              {project.title}
            </label> : canOpenProjects ? <Link to={`/Projects/${project.id}`} className="ui-link font-medium">{project.title}</Link>
              : <p className="font-medium">{project.title}</p>}
            {project.projectNumber && <p className="mt-1 text-xs text-gray-400">{project.projectNumber}</p>}
            {project.description && <p className="mt-1 line-clamp-2 text-xs text-gray-400">{project.description}</p>}
          </div>
        </td>
        <td data-label="Start" className="px-5 py-4 text-sm text-slate-300">{formatGermanDate(project.startDate)}</td>
        <td data-label="Arbeitsphase" className="px-5 py-4"><StatusIndicator>{projectWorkflowStage(project, settings.management.workflowStates)?.label ?? "—"}</StatusIndicator></td>
        <td data-label="Aktionen" className="px-5 py-4 text-right">{!selectionMode && <button type="button" className="ui-button" disabled={documentsLoading} onClick={() => onOpenDocument({ type: "project", id: project.id, label: project.title })}>Beleg</button>}</td>
      </tr>
    );
  };

  return (
    <section data-tour="contact-detail-projects" className="min-w-0 w-full flex-1 overflow-hidden rounded-xl border border-slate-800 bg-gray-800">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3 sm:px-5"><div><h2 className="font-semibold">Projekte</h2><p className="text-xs text-slate-500">{selectionMode ? `${visibleProjects.length} nicht kommissionierte Projekte auswählen` : `${projects.length} dem Kunden zugeordnet`}</p></div>{selectionMode && <span className="rounded-full bg-blue-500/15 px-3 py-1 text-xs font-semibold text-blue-300">{selectedProjectIds.length} ausgewählt</span>}</div>
      {visibleProjects.length === 0 ? <div className="p-8 text-center text-sm text-slate-500">{selectionMode ? "Keine nicht kommissionierten Projekte verfügbar." : "Noch keine Projekte vorhanden."}</div> : <div className="max-h-[36rem] overflow-auto"><table className="responsive-card-table w-full table-fixed"><thead><tr className="bg-gray-800"><th className="w-5/12 px-5 py-3 text-left text-xs font-semibold uppercase text-slate-400">Projekt</th><th className="w-2/12 px-5 py-3 text-left text-xs font-semibold uppercase text-slate-400">Start</th><th className="w-2/12 px-5 py-3 text-left text-xs font-semibold uppercase text-slate-400">Arbeitsphase</th><th className="w-3/12 px-5 py-3 text-right text-xs font-semibold uppercase text-slate-400">Aktionen</th></tr></thead><tbody>
        {!selectionMode && grouped.commissions.map(commission => (
          <Fragment key={commission.id}>
            <tr className="border-y border-gray-700 bg-gray-900">
              <td colSpan={4} className="px-5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="font-semibold">Kommission · {commission.title}</span>
                    <span className="ml-2 text-xs text-gray-400">{commission.commissionNumber || `${commission.projects.length} Projekte`}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {canOpenCommission && <Link to={`/Kommissionen/${commission.id}`} className="ui-button">Großkalkulation</Link>}
                    <button type="button" disabled={documentsLoading} onClick={() => onOpenDocument({ type: "commission", id: commission.id, label: commission.title })} className="ui-button">Beleg</button>
                    <button type="button" onClick={() => onRemoveCommission(commission)} className="ui-button ui-button--danger">Auflösen</button>
                  </div>
                </div>
              </td>
            </tr>
            {commission.projects.map(project => projectRow(project, true))}
          </Fragment>
        ))}
        {!selectionMode && grouped.commissions.length > 0 && grouped.standalone.length > 0 && <tr className="border-y border-slate-700 bg-slate-900/70"><td colSpan={4} className="px-5 py-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Einzelprojekte</td></tr>}
        {grouped.standalone.map(project => projectRow(project))}
      </tbody></table></div>}
    </section>
  );
}

export function CommissionSection({ customerId, projects, commissions, selectionMode, selectedProjectIds, onStart, onCancel, onFinished }) {
  const [title, setTitle] = useState("");
  const [commissionNumber, setCommissionNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const availableCount = projects.filter(project => !project.commissionId).length;

  const cancel = () => { setTitle(""); setCommissionNumber(""); setMessage(null); onCancel(); };
  const create = async event => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await createCommission(customerId, { title, commissionNumber, projectIds: selectedProjectIds });
      setTitle("");
      setCommissionNumber("");
      setMessage({ type: "success", text: "Kommission wurde angelegt." });
      await onFinished();
    } catch (error) {
      setMessage({ type: "error", text: error.response?.data?.message || "Kommission konnte nicht angelegt werden." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-gray-700 bg-gray-800 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-semibold text-gray-100">Kommissionen</h2><p className="mt-1 text-sm text-slate-400">Mehrere Einzelprojekte in der Projektliste auswählen und zu einem Großauftrag bündeln.</p></div><span className="rounded-full bg-blue-500/15 px-3 py-1 text-xs font-semibold text-blue-300">{commissions.length} Kommissionen</span></div>
      {!selectionMode ? <div className="mt-5 rounded-xl border border-dashed border-slate-600 bg-slate-950/40 p-4"><div className="flex flex-wrap items-center justify-between gap-4"><div><h3 className="text-sm font-semibold">Neue Kommission</h3><p className="mt-1 text-xs text-slate-500">{availableCount} nicht kommissionierte Projekte verfügbar. Nach dem Start erfolgt die Auswahl direkt in der Projektliste.</p></div><button type="button" disabled={availableCount < 2} onClick={() => { setMessage(null); onStart(); }} className="ui-button">Kommission erstellen</button></div>{message && <p role="status" className={`mt-3 text-sm ${message.type === "error" ? "text-[var(--ui-danger)]" : "text-[var(--ui-success)]"}`}>{message.text}</p>}</div> : <form onSubmit={create} className="mt-5 rounded-xl border border-gray-700 bg-gray-900 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-sm font-semibold text-gray-100">Projekte oben auswählen</h3><p className="mt-1 text-xs text-gray-400">Kommissionierte Projekte sind ausgeblendet. Ausgewählt: {selectedProjectIds.length} von {availableCount}.</p></div><button type="button" onClick={cancel} className="text-xs text-slate-400 hover:text-white">Auswahl abbrechen</button></div><div className="mt-4 grid gap-3 sm:grid-cols-2"><label><span className="mb-1 block text-xs text-slate-400">Bezeichnung</span><input required value={title} onChange={event => setTitle(event.target.value)} placeholder="z. B. Innenausbau Villa Müller" className="w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm outline-none focus:border-blue-500" /></label><label><span className="mb-1 block text-xs text-slate-400">Kommissionsnummer</span><input value={commissionNumber} onChange={event => setCommissionNumber(event.target.value)} placeholder="optional" className="w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm outline-none focus:border-blue-500" /></label></div>{message && <p role="status" className={`mt-3 text-sm ${message.type === "error" ? "text-[var(--ui-danger)]" : "text-[var(--ui-success)]"}`}>{message.text}</p>}<div className="mt-4 flex justify-end gap-2"><button type="button" onClick={cancel} className="ui-button">Abbrechen</button><button disabled={busy || selectedProjectIds.length < 2} className="ui-button">{busy ? "Wird angelegt …" : "Auswahl bestätigen"}</button></div></form>}
    </section>
  );
}

export function CommercialDocumentsSection({ documents, onAddDocument }) {
  return (
    <section className="rounded-xl border border-gray-700 bg-gray-800 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-semibold text-gray-100">Angebote & Rechnungen</h2><p className="mt-1 text-sm text-slate-400">Belege laufen unabhängig von der Kommissionierung und können frei oder mit Projektbezug angelegt werden.</p></div><button type="button" onClick={onAddDocument} className="ui-button ui-button--primary">+ Beleg hinzufügen</button></div>
      {documents.length > 0 ? <div className="mt-4 max-h-72 overflow-y-auto rounded-lg border border-slate-700">{documents.map(document => <Link key={document.id} to={`/Belege/${document.id}`} className="flex items-center justify-between gap-4 border-b border-slate-700 bg-slate-900/60 px-4 py-3 last:border-b-0 hover:bg-slate-700"><span className="min-w-0"><span className="ui-link block truncate text-sm font-medium">{document.documentNumber} · {document.title}</span><span className="mt-0.5 block truncate text-xs text-slate-500">{documentLabel(document.documentType)} · {document.project?.title || document.commission?.title || "Kundenbeleg"}</span></span><span className="shrink-0 text-sm font-semibold tabular-nums">{new Intl.NumberFormat("de-DE", { style: "currency", currency: document.currency || "EUR" }).format(document.totals?.gross || 0)}</span></Link>)}</div> : <div className="mt-4"><EmptyState>Noch keine Angebote oder Rechnungen angelegt.</EmptyState></div>}
    </section>
  );
}
