import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { useAuth } from "../../../app/providers/AuthContext.js";
import SideBar from "../../../shared/components/sideBar.jsx";
import PaperlessDocumentViewer from "../../../shared/components/PaperlessDocumentViewer.jsx";
import { EmptyState, PageHeader, StatusIndicator } from "../../../shared/components/ui/WorkspaceUi.jsx";
import { ConfirmDialog } from "../../../shared/components/ui/WorkspaceDialog.jsx";
import { getS3FileUrl } from "../../../shared/cache/project-asset-cache.js";
import { formatGermanDate } from "../../../shared/utils/date.js";
import ProjectImportDialog from "../../projects/import/ProjectImportDialog.jsx";
import CommercialDocumentModal from "../../commercial/CommercialDocumentModal.jsx";
import { deleteCommission, loadCustomerCommercial } from "../../commercial/commercialApi.js";
import { CommercialDocumentsSection, CommissionSection, CustomerProjectsList } from "../components/CustomerCommercialSections.jsx";
import CustomerCommunication from "../crm/CustomerCommunication.jsx";
import { loadCustomerCrm } from "../crm/customerCrmApi.js";
import { customerDisplayName, customerStatusLabels, formatCurrency, formatDateTime } from "../crm/customerCrmUtils.js";

const tabs = [
  ["overview", "", "Übersicht"],
  ["crm", "/crm", "Kommunikation & Termine"],
  ["projects", "/projekte", "Projekte & Kommissionen"],
  ["documents", "/dokumente", "Dokumente & Belege"]
];

const Detail = ({ label, children }) => (
  <div className="min-w-0">
    <dt className="text-xs text-gray-400">{label}</dt>
    <dd className="mt-1 break-words text-sm">{children ?? "—"}</dd>
  </div>
);

function ContactOverview({ customer, calendarEvents, editState }) {
  const [referenceTime] = useState(Date.now);
  const starts = [...(customer.appointments ?? []).filter(item => item.status === "planned"), ...calendarEvents]
    .map(item => Date.parse(item.startAt)).filter(time => time >= referenceTime);
  const contacts = (customer.communications ?? [])
    .map(item => Date.parse(item.occurredAt || item.createdAt)).filter(Number.isFinite);
  const projects = customer.projects ?? [];
  const values = projects.map(item => item.finalValue ?? item.estimatedValue).filter(value => value != null);

  return (
    <div data-tour="contact-detail-data" className="space-y-4">
      <dl className="grid gap-3 rounded-xl border border-gray-700 bg-gray-800 p-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr))]">
        <Detail label="Letzter Kontakt">{formatDateTime(contacts.length ? Math.max(...contacts) : null)}</Detail>
        <Detail label="Nächster Termin">{formatDateTime(starts.length ? Math.min(...starts) : null)}</Detail>
        <Detail label="Aktive Projekte">{projects.filter(project => project.status === "active").length}</Detail>
        {values.length > 0 && <Detail label="Projektvolumen">{formatCurrency(values.reduce((sum, value) => sum + Number(value), 0))}</Detail>}
      </dl>
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr))]">
        <section className="rounded-xl border border-gray-700 bg-gray-800 p-4">
          <h2 className="mb-4 font-semibold">Stammdaten</h2>
          <dl className="grid grid-cols-2 gap-3">
            <Detail label="Firma">{customer.companyName}</Detail>
            <Detail label="Kundennummer">{customer.customerNumber}</Detail>
            <Detail label="Vorname">{customer.firstName}</Detail>
            <Detail label="Nachname">{customer.lastName}</Detail>
            <Detail label="Bevorzugter Kontaktweg">{customer.preferredContact}</Detail>
            <Detail label="Quelle">{customer.source}</Detail>
            <Detail label="Bewertung">{customer.customerRating ?? 0} / 5</Detail>
            <Detail label="Kunde seit">{formatGermanDate(customer.createdAt)}</Detail>
            <Detail label="Newsletter">{customer.newsletterOptIn ? "Angemeldet" : "Nicht angemeldet"}</Detail>
            {customer.phoneMobile && customer.phoneLandline && <Detail label="Festnetz">
              <a className="ui-link" href={`tel:${customer.phoneLandline}`}>{customer.phoneLandline}</a>
            </Detail>}
          </dl>
          {customer.notes && <>
            <h3 className="mt-4 text-sm font-semibold">Interne Kundennotiz</h3>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-gray-300">{customer.notes}</p>
          </>}
        </section>
        <section className="rounded-xl border border-gray-700 bg-gray-800 p-4">
          <h2 className="mb-4 font-semibold">Adressen</h2>
          {!customer.addresses?.length && <EmptyState>Keine Adresse hinterlegt.</EmptyState>}
          <div className="space-y-3">
            {customer.addresses?.map((address, index) => (
              <address key={address.id} className="rounded-lg border border-gray-700 bg-gray-900 p-3 text-sm not-italic">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">Adresse {index + 1}</p>
                  <Link className="ui-link" to={`/Kontakte/edit/${customer.id}?adresse=${encodeURIComponent(address.id)}`}
                    state={editState} aria-label={`Adresse ${index + 1} bearbeiten`}>Bearbeiten</Link>
                </div>
                <p>{address.street} {address.houseNumber}</p>
                <p>{address.postalCode} {address.city}</p>
                {address.country && <p>{address.country}</p>}
                {address.street && address.city && <a className="ui-link inline-flex min-h-11 items-center"
                  target="_blank" rel="noopener noreferrer"
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([address.street, address.houseNumber, address.postalCode, address.city, address.country].filter(Boolean).join(" "))}`}>
                  In Karten öffnen
                </a>}
                {(address.floor || address.elevatorAvailable || address.parkingInfo) && <p className="mt-1 text-xs text-gray-400">
                  {[address.floor && `Etage ${address.floor}`, address.elevatorAvailable && "Aufzug vorhanden", address.parkingInfo].filter(Boolean).join(" · ")}
                </p>}
              </address>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function CustomerFiles({ customer, openDocument, openFile }) {
  return (
    <section className="space-y-3 rounded-xl border border-gray-700 bg-gray-800 p-4">
      <h2 className="font-semibold">Kundendateien & Paperless</h2>
      {!customer.files?.length && !customer.paperlessDocuments?.length && <EmptyState>Keine direkten Kundendateien.</EmptyState>}
      {customer.files?.map(file => {
        const name = file.originalName || file.fileName;
        const description = `${file.category || file.mimeType || "Datei"} · ${formatGermanDate(file.uploadedAt)}`;
        const previewable = file.mimeType === "application/pdf" || file.mimeType?.startsWith("image/");
        return (
          <div key={file.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-gray-900 p-3">
            <div className="min-w-0 break-words text-sm"><p>{name}</p><p className="text-xs text-gray-400">{description}</p></div>
            {previewable && <button type="button" className="ui-button" onClick={() => openFile(file)} aria-label={`${name} öffnen`}>Öffnen</button>}
          </div>
        );
      })}
      {customer.paperlessDocuments?.map(document => (
        <button key={document.id} type="button" onClick={() => openDocument(document)} className="flex w-full items-center gap-3 rounded-lg bg-gray-900 p-2 text-left hover:bg-gray-700">
          <img src={`/api/paperless/documents/${document.id}/thumbnail?v=2`} alt="" loading="lazy" className="h-14 w-11 shrink-0 rounded object-contain" />
          <span className="min-w-0 break-words text-sm">
            <span className="ui-link block">{document.title}</span>
            <span className="block text-xs text-gray-400">Paperless · {document.documentType || document.originalFileName || "Dokument"}{document.project ? ` · ${document.project.title}` : ""}</span>
          </span>
        </button>
      ))}
    </section>
  );
}

export default function CustomerDetailsPage({ section = "overview" }) {
  const { userid } = useParams();
  return <ContactWorkspace key={userid} userid={userid} section={section} />;
}

function ContactWorkspace({ userid, section }) {
  const navigate = useNavigate();
  const { state, pathname } = useLocation();
  const editState = { ...state, contactPath: pathname };
  const { user } = useAuth();
  const canOpenProjects = user?.features?.includes("work-preparation");
  const canOpenCommission = canOpenProjects && user?.features?.includes("calculation");
  const [crm, setCrm] = useState(null);
  const [commercial, setCommercial] = useState(null);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [viewer, setViewer] = useState(null);
  const [selectedProjectIds, setSelectedProjectIds] = useState(null);
  const [commissionToRemove, setCommissionToRemove] = useState(null);
  const [removingCommission, setRemovingCommission] = useState(false);
  const [documentModalTarget, setDocumentModalTarget] = useState(null);
  const projectPanelRef = useRef(null);
  const refreshVersion = useRef(0);
  const base = `/Kontakte/info/${userid}`;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    loadCustomerCrm(userid, { signal }).then(data => {
      if (!signal.aborted) setCrm(data);
    }).catch(() => {
      if (!signal.aborted) setError("Der Kontakt konnte nicht geladen werden.");
    });
    loadCustomerCommercial(userid, { signal }).then(data => {
      if (!signal.aborted) setCommercial(data);
    });
    return () => controller.abort();
  }, [userid]);

  const refresh = async () => {
    const version = ++refreshVersion.current;
    const updated = await loadCustomerCrm(userid);
    if (version === refreshVersion.current) setCrm(updated);
  };
  const refreshRelated = async () => {
    const [crmResult, commercialResult] = await Promise.allSettled([refresh(), loadCustomerCommercial(userid)]);
    if (commercialResult.status === "fulfilled") setCommercial(commercialResult.value);
    setActionError(crmResult.status === "rejected" || commercialResult.status === "rejected"
      ? "Die Änderung wurde gespeichert. Einzelne Kontaktdaten konnten nicht aktualisiert werden." : "");
  };

  async function removeCommission() {
    setRemovingCommission(true);
    setActionError("");
    try {
      await deleteCommission(commissionToRemove.id);
      await refreshRelated();
    } catch (problem) {
      setActionError(problem.response?.data?.message || "Die Kommission konnte nicht aufgelöst werden.");
    } finally {
      setCommissionToRemove(null);
      setRemovingCommission(false);
    }
  }

  async function openFile(file) {
    setActionError("");
    try {
      const contentUrl = await getS3FileUrl(file);
      setViewer({ document: { ...file, source: "carpenters", title: file.originalName || file.fileName }, contentUrl });
    } catch {
      setActionError("Die Kundendatei konnte nicht geöffnet werden.");
    }
  }

  const customer = crm?.customer;
  const projects = customer?.projects ?? [];
  const commissions = commercial?.commissions ?? [];
  const documents = commercial?.documents ?? [];
  const phone = customer?.phoneMobile || customer?.phoneLandline;
  const name = customerDisplayName(customer);
  const person = [customer?.firstName, customer?.lastName].filter(Boolean).join(" ");

  return (
    <div className="flex h-dvh overflow-hidden bg-gray-900 text-white">
      <SideBar selected={5} />
      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1500px] space-y-4 px-4 py-5 sm:px-6 lg:px-8">
          <PageHeader title={customer ? name : "Kontakt"} backTo={state?.contactsList ?? "/Kontakte"} backLabel="Kontakte"
            status={customer && <StatusIndicator tone={customer.customerStatus === "active" ? "success" : "neutral"}>
              {customerStatusLabels[customer.customerStatus] ?? customer.customerStatus ?? "—"}
            </StatusIndicator>}
            description={customer && <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {customer.companyName && person && <span>{person}</span>}
              {phone && <a className="ui-link" href={`tel:${phone}`}>{phone}</a>}
              {customer.email && <a className="ui-link break-all" href={`mailto:${customer.email}`}>{customer.email}</a>}
            </div>}
            actions={customer && <Link className="ui-button" to={`/Kontakte/edit/${userid}`} state={editState}>Stammdaten bearbeiten</Link>}
          />
          <nav aria-label="Kontaktbereiche" data-tour="contact-detail-actions" className="flex flex-wrap gap-1 border-b border-gray-700 pb-2">
            {tabs.map(([id, path, label]) => (
              <Link key={id} className="ui-nav-link rounded-md px-3 py-2 text-sm font-medium"
                aria-current={section === id ? "page" : undefined} to={base + path} state={state}
                data-tour-contact-crm-route={id === "crm" ? base + path : undefined}
                data-tour={`contact-tab-${id}`}>{label}</Link>
            ))}
          </nav>
          {error && <p role="alert" className="ui-alert text-sm">{error}</p>}
          {actionError && <p role="alert" className="ui-alert text-sm">{actionError}</p>}
          {!customer && !error && <p role="status" className="text-sm text-gray-400">Kontakt wird geladen …</p>}
          {customer && section === "overview" && <ContactOverview customer={customer} editState={editState} calendarEvents={crm.calendarEvents ?? []} />}
          {customer && section === "crm" && <CustomerCommunication customer={customer} calendarEvents={crm.calendarEvents ?? []}
            paperlessBaseUrl={crm.integrations?.paperlessBaseUrl} refresh={refresh} />}
          {customer && (section === "projects" || section === "documents") && !commercial &&
            <p role="status" className="text-sm text-gray-400">Kommissionen und Belege werden geladen …</p>}
          {customer && (section === "projects" || section === "documents") && !!commercial?.loadErrors?.length &&
            <p role="alert" className="ui-alert ui-alert--warning text-sm">Einzelne Kommissionen oder Belege konnten nicht geladen werden.</p>}
          {customer && section === "projects" && <div ref={projectPanelRef} className="space-y-4">
            {canOpenProjects && <div className="flex flex-wrap gap-2">
              <Link className="ui-button ui-button--primary" to={`/Kontakte/NewProject/${userid}`}>Projekt anlegen</Link>
              <button type="button" className="ui-button" onClick={() => setShowImport(true)}>Projekt importieren</button>
            </div>}
            <CustomerProjectsList projects={projects} commissions={commissions} canOpenProjects={canOpenProjects}
              canOpenCommission={canOpenCommission} selectionMode={selectedProjectIds !== null}
              selectedProjectIds={selectedProjectIds ?? []} onToggleProject={id => setSelectedProjectIds(current =>
                current.includes(id) ? current.filter(item => item !== id) : [...current, id])}
              onOpenDocument={setDocumentModalTarget} documentsLoading={!commercial} onRemoveCommission={setCommissionToRemove} />
            <CommissionSection customerId={userid} projects={projects} commissions={commissions}
              selectionMode={selectedProjectIds !== null} selectedProjectIds={selectedProjectIds ?? []}
              onStart={() => {
                setSelectedProjectIds([]);
                projectPanelRef.current?.querySelector('[data-tour="contact-detail-projects"]')?.scrollIntoView?.({ block: "nearest" });
              }} onCancel={() => setSelectedProjectIds(null)}
              onFinished={async () => { await refreshRelated(); setSelectedProjectIds(null); }} />
          </div>}
          {customer && section === "documents" && <div className="space-y-4">
            <CustomerFiles customer={customer} openFile={openFile} openDocument={document => setViewer({ document })} />
            {commercial && <CommercialDocumentsSection documents={documents}
              onAddDocument={() => setDocumentModalTarget({ type: "free", label: "Freier Kundenbeleg" })} />}
          </div>}
        </div>
      </main>
      {showImport && <ProjectImportDialog open fixedCustomer={customer} onClose={() => setShowImport(false)}
        onImported={projectId => { setShowImport(false); navigate(`/Projects/List/${projectId}`); }} />}
      {viewer && <PaperlessDocumentViewer {...viewer}
        sourceLabel={viewer.contentUrl ? "direkt aus Carpenters Garage" : undefined}
        onSaved={viewer.contentUrl ? refresh : undefined} onClose={() => setViewer(null)} />}
      {documentModalTarget && <CommercialDocumentModal customerId={userid} target={documentModalTarget}
        projects={projects} commissions={commissions} documents={documents} onClose={() => setDocumentModalTarget(null)} />}
      {commissionToRemove && <ConfirmDialog title="Kommission auflösen?" confirmLabel="Auflösen"
        busy={removingCommission} onCancel={() => setCommissionToRemove(null)} onConfirm={removeCommission}>
        Die Kommission „{commissionToRemove.title}“ wird aufgelöst. Die Projekte bleiben bestehen.
      </ConfirmDialog>}
    </div>
  );
}
