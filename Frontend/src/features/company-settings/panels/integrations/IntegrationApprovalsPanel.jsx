import { useState } from "react";
import { WorkspaceDialog } from "../../../../shared/components/ui/WorkspaceDialog.jsx";
import {
  cardClass, dateLabel, errorLabel, fieldClass, integrationRequest, primary, useIntegrationData
} from "./integrationSettingsData.js";
import { Field, LoadState, More } from "./integrationSettingsUi.jsx";

const statusLabels = {
  pending: "Zur Prüfung", approved: "Freigegeben", rejected: "Abgelehnt", expired: "Abgelaufen",
  executing: "Wird übernommen", succeeded: "Übernommen", failed: "Fehler", conflict: "Konflikt", cancelled: "Abgebrochen"
};
const fieldLabels = {
  firstName: "Vorname", lastName: "Nachname", companyName: "Firma", salutation: "Anrede", academicTitle: "Titelzusatz",
  name2: "Name 2", email: "E-Mail", phoneMobile: "Mobiltelefon", phoneLandline: "Festnetz", address: "Anschrift",
  street: "Straße", houseNumber: "Hausnummer", postalCode: "Postleitzahl", city: "Ort", country: "Land",
  useFirstAddressAsPostal: "Als Postanschrift verwenden", preferred: "Postanschrift", preferredPostalAddressId: "Postanschrift-ID",
  title: "Titel", info: "Aufgabenbeschreibung", dueDate: "Fälligkeit", assignees: "Zuständig", assigneeIds: "Zuständige IDs",
  status: "Status", subject: "Betreff", content: "Notiz", followUpDate: "Wiedervorlage", occurredAt: "Gesprächszeitpunkt",
  description: "Beschreibung", installationDate: "Montagetermin", stageId: "Projektphase", customerId: "Kunden-ID",
  projectId: "Projekt-ID", scope: "Kalenderbereich", type: "Typ", startAt: "Beginn", endAt: "Ende",
  annualSalary: "Jahresvergütung", vacationDays: "Urlaubstage", userId: "Mitarbeiter-ID",
  sha256: "SHA-256", mimeType: "Dateityp", size: "Dateigröße (Bytes)", netPrice: "Nettopreis",
  allDay: "Ganztägig", isPrivate: "Privat", isOffice: "Büroaufgabe", id: "ID", name: "Name"
};
const label = key => fieldLabels[key] ?? key;

function Value({ value }) {
  if (value === undefined || value === null || value === "") return <span aria-label="Leer">–</span>;
  if (typeof value === "boolean") return value ? "Ja" : "Nein";
  if (Array.isArray(value)) return value.length ? <ul className="space-y-1">
    {value.map((item, index) => <li key={item?.id ?? index}><Value value={item} /></li>)}
  </ul> : "–";
  if (typeof value === "object") return <dl className="space-y-1">
    {Object.entries(value).map(([field, item]) =>
      <div key={field}><dt className="text-xs text-gray-400">{label(field)}</dt><dd><Value value={item} /></dd></div>)}
  </dl>;
  return <span className="whitespace-pre-wrap break-words">{value}</span>;
}

function ApprovalDialog({ id, titleOf, services, actors, onClose, onDone }) {
  const resource = useIntegrationData(`/approvals/${id}`, 0);
  const draft = resource.data;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [decision, setDecision] = useState(null);

  async function submit() {
    setBusy(true);
    setError("");
    try {
      await integrationRequest(`/approvals/${id}/decision`, {
        method: "POST", data: { decision, fingerprint: draft.fingerprint }
      });
      onDone();
    } catch (requestError) {
      setError(errorLabel(requestError));
      setBusy(false);
    }
  }

  return <WorkspaceDialog title={draft ? titleOf(draft.operation) : "Aktionsentwurf"} onClose={onClose} busy={busy}>
    <LoadState resource={resource} />
    {draft && <div className="space-y-4">
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="text-gray-400">Status</dt><dd>{statusLabels[draft.status]}</dd></div>
        <div><dt className="text-gray-400">Gültig bis</dt><dd>{dateLabel(draft.expiresAt)}</dd></div>
        <div className="min-w-0"><dt className="text-gray-400">Dienst</dt><dd className="break-all">{services.get(draft.serviceId) || draft.serviceId}</dd></div>
        <div className="min-w-0"><dt className="text-gray-400">Entwurf für</dt><dd className="break-all">{actors.get(draft.actorId) || draft.actorId}</dd></div>
      </dl>
      {draft.proposal && <>
        {draft.proposal.targets.length > 0 && <details className="text-sm">
          <summary className="cursor-pointer">Betroffene Datensätze</summary>
          <ul className="space-y-1 py-2">
            {draft.proposal.targets.map(target => <li key={`${target.kind}-${target.id}`} className="break-all">
              {target.kind} · {target.id} · {target.version}
            </li>)}
          </ul>
        </details>}
        <ul className="space-y-2" aria-label="Vorgeschlagene Feldänderungen">
          {Object.entries(draft.proposal.after).map(([field, value]) => <li key={field} className={cardClass}>
            <h3 className="font-medium">{label(field)}</h3>
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div className="min-w-0"><p className="text-xs text-gray-400">Bisher</p><Value value={draft.proposal.before[field]} /></div>
              <div className="min-w-0"><p className="text-xs text-gray-400">Vorschlag</p><Value value={value} /></div>
            </div>
          </li>)}
        </ul>
      </>}
      {/^\/(Aufgaben\?|Kontakte\/info\/|Projects\/|Calendar$|Documents\?|Belege\/|Mitarbeiter$|Purchasing$)/.test(draft.result?.href ?? "") && <a className="ui-button" href={draft.result.href}>Datensatz in Carpenters öffnen</a>}
      {draft.reason && <code className="break-all text-xs text-gray-400">{draft.reason}</code>}
      {error && <p role="alert" className="ui-alert">{error}</p>}
      {draft.status === "pending" && <div className="flex flex-wrap justify-end gap-2">
        {decision ? <>
          <button type="button" className="ui-button" onClick={() => setDecision(null)} disabled={busy}>Zurück zur Prüfung</button>
          <button type="button" className={decision === "approve" ? primary : "ui-button ui-button--danger"} onClick={submit} disabled={busy}>
            {decision === "approve" ? "Freigabe bestätigen" : "Ablehnung bestätigen"}
          </button>
        </> : <>
          <button type="button" className="ui-button" onClick={() => setDecision("reject")}>Ablehnen</button>
          <button type="button" className={primary} onClick={() => setDecision("approve")}>Felder freigeben</button>
        </>}
      </div>}
    </div>}
  </WorkspaceDialog>;
}

export default function IntegrationApprovalsPanel({ configuration }) {
  const [status, setStatus] = useState("pending");
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState(null);
  const approvals = useIntegrationData("/approvals", revision, status ? new URLSearchParams({ status }).toString() : "");
  const accounts = useIntegrationData("/accounts", 0);
  const members = useIntegrationData("/memberships", 0);
  const services = new Map(accounts.data?.items.map(item => [item.id, item.name]));
  const actors = new Map(members.data?.items.map(item => [item.userId, item.name]));
  const titleOf = id => configuration.scopes.find(scope => scope.id === id)?.label ?? id;
  return <div className="space-y-4">
    <Field label="Freigabestatus">
      <select className={fieldClass} value={status} onChange={event => setStatus(event.target.value)}>
        <option value="">Alle Status</option>
        {Object.entries(statusLabels).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
    </Field>
    <LoadState resource={approvals} />
    {approvals.data?.items.length === 0 && <p className="text-sm text-gray-400">Für diesen Status liegen keine Entwürfe vor.</p>}
    {approvals.data?.items.map(item => <article key={item.id} className={cardClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">{titleOf(item.operation)}</h3>
        <p className="text-sm">{statusLabels[item.status]} · {dateLabel(item.createdAt)}</p>
      </div>
      <p className="break-all text-xs text-gray-400">{services.get(item.serviceId) || item.serviceId} · {actors.get(item.actorId) || item.actorId}</p>
      <button type="button" className="ui-button" onClick={() => setSelected(item.id)}>Entwurf ansehen</button>
    </article>)}
    <More resource={approvals} />
    {selected && <ApprovalDialog id={selected} titleOf={titleOf} services={services} actors={actors} onClose={() => setSelected(null)}
      onDone={() => { setSelected(null); setRevision(value => value + 1); }} />}
  </div>;
}
