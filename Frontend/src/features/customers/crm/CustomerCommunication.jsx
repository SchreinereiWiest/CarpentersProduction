import { useState } from "react";
import { Link } from "react-router";
import { useEditorForm } from "../../../shared/workspace/editor-commands.js";
import { EmptyState, StatusIndicator } from "../../../shared/components/ui/WorkspaceUi.jsx";
import { ConfirmDialog, WorkspaceDialog } from "../../../shared/components/ui/WorkspaceDialog.jsx";
import { AppointmentForm, CommunicationForm } from "./CustomerCrmForms.jsx";
import {
  createCustomerAppointment,
  createCustomerCommunication,
  deleteCustomerAppointment,
  deleteCustomerCommunication,
  savePhoneCallNote,
  updateCustomerAppointment
} from "./customerCrmApi.js";
import {
  actorDisplayName,
  appointmentStatusLabels,
  calendarTypeLabels,
  communicationLabels,
  customerDisplayName,
  formatDateTime
} from "./customerCrmUtils.js";

const appointmentTones = { completed: "success", cancelled: "danger" };

const paperlessSearchUrl = (baseUrl, attachmentName) => {
  if (!baseUrl) return null;
  try {
    const url = new URL("documents", `${baseUrl.replace(/\/+$/, "")}/`);
    if (attachmentName) url.searchParams.set("query", attachmentName);
    return url.toString();
  } catch {
    return null;
  }
};

const formatDuration = seconds => {
  const total = Math.max(0, Number(seconds) || 0);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remaining = total % 60;
  return [hours ? `${hours} Std.` : null, minutes ? `${minutes} Min.` : null, `${remaining} Sek.`].filter(Boolean).join(" ");
};

const PhoneCallNoteEditor = ({ communication, busy, onSave, fullscreen }) => {
  const formRef = useEditorForm({ busy });
  const [content, setContent] = useState(communication.content || "");
  const changed = content.trim() !== (communication.content || "").trim();
  const inputId = `phone-note-${fullscreen ? "fullscreen" : "inline"}-${communication.id}`;
  return (
    <form
      ref={formRef}
      className="mt-4 border-t border-slate-700 pt-3"
      onSubmit={event => {
        event.preventDefault();
        void onSave(communication, content);
      }}
    >
      <label className="block text-xs font-medium text-slate-300" htmlFor={inputId}>Gesprächsinhalt</label>
      <textarea
        id={inputId}
        value={content}
        maxLength={10_000}
        rows={3}
        onChange={event => setContent(event.target.value)}
        placeholder="Gesprächsinhalt, Vereinbarungen oder Rückruf notieren …"
        className="mt-2 w-full resize-y rounded-lg border border-slate-600 bg-slate-950/70 px-3 py-2 text-left text-sm text-slate-200 outline-none focus:border-sky-500"
      />
      <div className="mt-2 flex items-center justify-between gap-3">
        <span className="text-[11px] text-slate-500">{content.length} / 10.000 Zeichen</span>
        <button type="submit" data-editor-save disabled={busy || !changed} className="ui-button ui-button--primary">Gesprächsinhalt speichern</button>
      </div>
    </form>
  );
};

const CommunicationCard = ({ communication, busy, onRemove, onSavePhoneNote, paperlessBaseUrl, fullscreen = false }) => {
  const importedEmail = communication.source === "imap";
  const phoneCall = communication.source === "asterisk";
  const outbound = importedEmail && communication.direction === "outbound";
  return (
    <div className={`flex ${outbound ? "justify-end" : "justify-start"}`}>
      <article className={`w-full border p-4 shadow-sm ${fullscreen ? "max-w-[82%]" : "max-w-[92%]"} ${outbound
        ? "rounded-2xl rounded-br-sm border-gray-700 bg-gray-900"
        : "rounded-2xl rounded-bl-sm border-slate-700 bg-slate-800/70"
      }`}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className={`flex flex-wrap items-center gap-2 ${outbound ? "justify-end" : "justify-start"}`}>
              <span className="ui-status">{communicationLabels[communication.type] ?? communication.type}</span>
              {importedEmail && <span className="ui-status">Automatisch · {outbound ? "Ausgehend" : "Eingehend"}</span>}
              {phoneCall && <span className="ui-status" data-tone={communication.phoneCall?.status === "missed" ? "warning" : undefined}>Automatisch · {communication.phoneCall?.status === "missed" ? "Verpasst" : "Telefonat"}</span>}
              <h3 className="break-words font-medium">{communication.subject || "Ohne Betreff"}</h3>
            </div>
            <p className={`mt-1 text-xs text-slate-500 ${outbound ? "text-right" : "text-left"}`}>{formatDateTime(communication.occurredAt || communication.createdAt)} · {importedEmail ? "IMAP-Abruf" : phoneCall ? `Asterisk · ${formatDuration(communication.phoneCall?.durationSeconds)}` : actorDisplayName(communication.createdBy)}{communication.project ? ` · ${communication.project.title}` : ""}</p>
            {importedEmail && <p className={`mt-1 break-all text-xs text-slate-400 ${outbound ? "text-right" : "text-left"}`}>Von: {communication.fromAddress || "—"} · An: {(communication.toAddresses || []).join(", ") || "—"}</p>}
            {phoneCall && <p className="mt-1 text-left text-xs text-slate-400">Rufnummer: {communication.phoneCall?.callerNumber || communication.fromAddress || "—"}{communication.phoneCall?.answeredAt ? ` · Angenommen ${formatDateTime(communication.phoneCall.answeredAt)}` : ""}</p>}
          </div>
          {!importedEmail && !phoneCall && <button type="button" disabled={busy} onClick={() => onRemove(communication)} className="ui-button ui-button--danger shrink-0">Löschen</button>}
        </div>
        {communication.content && !phoneCall && <p className={`mt-3 whitespace-pre-wrap break-words text-sm text-slate-300 ${outbound ? "text-right" : "text-left"}`}>{communication.content}</p>}
        {(communication.attachments || []).length > 0 && <div className={`mt-3 flex flex-wrap gap-2 ${outbound ? "justify-end" : "justify-start"}`}>{communication.attachments.map((attachment, index) => {
          const href = paperlessSearchUrl(paperlessBaseUrl, attachment.name);
          const label = `${attachment.name || "Anhang"}${attachment.size ? ` · ${Math.ceil(attachment.size / 1024)} KB` : ""}`;
          return href ? <a key={`${attachment.name}-${index}`} href={href} target="_blank" rel="noopener noreferrer" className="ui-link rounded-full border border-gray-700 px-3 py-1 text-xs" title="In Paperless suchen">{label} ↗</a> : <span key={`${attachment.name}-${index}`} className="rounded-full border border-slate-700 px-3 py-1 text-xs text-slate-400">{label}</span>;
        })}</div>}
        {communication.followUpDate && <p className={`mt-3 text-xs font-medium text-[var(--ui-warning)] ${outbound ? "text-right" : "text-left"}`}>Wiedervorlage: {formatDateTime(communication.followUpDate)}</p>}
        {phoneCall && <PhoneCallNoteEditor key={`${communication.id}:${communication.updatedAt || communication.content}`} communication={communication} busy={busy} onSave={onSavePhoneNote} fullscreen={fullscreen} />}
      </article>
    </div>
  );
};

const CommunicationTimeline = ({ communications, busy, onRemove, onSavePhoneNote, paperlessBaseUrl, fullscreen = false }) => (
  <div className={`${fullscreen ? "space-y-4" : "max-h-[34rem] space-y-3 overflow-y-auto overscroll-contain pr-2"}`}>
    {communications.length === 0 && <EmptyState>Noch keine Kundenkontakte erfasst.</EmptyState>}
    {communications.map(communication => (
      <CommunicationCard
        key={communication.id}
        communication={communication}
        busy={busy}
        onRemove={onRemove}
        onSavePhoneNote={onSavePhoneNote}
        paperlessBaseUrl={paperlessBaseUrl}
        fullscreen={fullscreen}
      />
    ))}
  </div>
);

export default function CustomerCommunication({ customer, calendarEvents, paperlessBaseUrl, refresh }) {
  const [form, setForm] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [contactHistoryFullscreen, setContactHistoryFullscreen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { id, projects = [], communications = [], appointments = [] } = customer;

  async function runMutation(operation) {
    setBusy(true);
    setError("");
    try {
      await operation();
      setForm(null);
      setConfirmation(null);
      try {
        await refresh();
      } catch {
        setError("Die Änderung wurde gespeichert. Der Kontakt konnte nicht neu geladen werden.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function apply(operation) {
    try {
      await runMutation(operation);
    } catch (problem) {
      setConfirmation(null);
      setError(problem.response?.data?.message || "Die Änderung konnte nicht gespeichert werden.");
    }
  }

  const timelineProps = {
    communications,
    busy,
    onRemove: record => setConfirmation({ type: "communication", record }),
    onSavePhoneNote: (record, content) => apply(() => savePhoneCallNote(id, record.id, content)),
    paperlessBaseUrl
  };

  function setAppointmentStatus(appointment, status) {
    void apply(() => updateCustomerAppointment(id, appointment.id, { status }));
  }

  return (
    <div className="space-y-4">
      <div data-tour="contact-crm-actions" className="flex flex-wrap gap-2">
        <button type="button" className="ui-button ui-button--primary" disabled={busy}
          onClick={() => setForm(form === "communication" ? null : "communication")}>Kontakt erfassen</button>
        <button type="button" className="ui-button" disabled={busy}
          onClick={() => setForm(form === "appointment" ? null : "appointment")}>Termin erstellen</button>
      </div>

      {error && <p role="alert" className="ui-alert text-sm">{error}</p>}
      {form === "communication" && <CommunicationForm projects={projects} busy={busy}
        onCancel={() => setForm(null)}
        onSubmit={payload => runMutation(() => createCustomerCommunication(id, payload))} />}
      {form === "appointment" && <AppointmentForm projects={projects} addresses={customer.addresses ?? []} busy={busy}
        onCancel={() => setForm(null)}
        onSubmit={payload => runMutation(() => createCustomerAppointment(id, payload))} />}

    <section data-tour="contact-crm-history" className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="font-semibold">Kontaktverlauf</h2><p className="text-xs text-slate-500">Telefonie, E-Mail, Schriftverkehr und Notizen</p></div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-500">{communications.length} Einträge</span>
          <button type="button" onClick={() => setContactHistoryFullscreen(true)} className="ui-button">Vollbild öffnen</button>
        </div>
      </div>
      <CommunicationTimeline {...timelineProps} />
    </section>

    <section data-tour="contact-crm-appointments" className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="font-semibold">Termine & Kalender</h2><p className="text-xs text-slate-500">Kundentermine und automatisch verknüpfte Projektplanung</p></div>
        <Link to="/Calendar" className="ui-link text-sm">Kalender öffnen</Link>
      </div>
      <div className="space-y-3">
        {appointments.length === 0 && calendarEvents.length === 0 && <EmptyState>Noch keine Termine vorhanden.</EmptyState>}
        {appointments.map(appointment => (
          <article key={`appointment-${appointment.id}`} className="rounded-lg border border-slate-700 bg-slate-800/60 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2"><StatusIndicator tone={appointmentTones[appointment.status]}>{appointmentStatusLabels[appointment.status] ?? appointment.status}</StatusIndicator><h3 className="font-medium">{appointment.title}</h3></div>
                <p className="mt-1 text-xs text-slate-400">{formatDateTime(appointment.startAt)} – {formatDateTime(appointment.endAt)}</p>
                {appointment.project && <p className="mt-1 text-xs text-slate-500">Projekt: {appointment.project.title}</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                {appointment.status === "planned" && <button type="button" onClick={() => setAppointmentStatus(appointment, "completed")} disabled={busy} className="ui-button">Erledigt</button>}
                {appointment.status === "planned" && <button type="button" onClick={() => setAppointmentStatus(appointment, "cancelled")} disabled={busy} className="ui-button">Absagen</button>}
                <button type="button" disabled={busy} onClick={() => setConfirmation({ type: "appointment", record: appointment })} className="ui-button ui-button--danger">Löschen</button>
              </div>
            </div>
            {appointment.description && <p className="mt-2 text-sm text-slate-300">{appointment.description}</p>}
          </article>
        ))}
        {calendarEvents.map(event => (
          <article key={`calendar-${event.id}`} className="rounded-lg border border-slate-700 bg-slate-800/60 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2"><span className="ui-status">Kalender · {calendarTypeLabels[event.type] ?? event.type}</span><h3 className="font-medium">{event.title}</h3></div>
                <p className="mt-1 text-xs text-slate-400">{formatDateTime(event.startAt)} – {formatDateTime(event.endAt)} · {event.project.title}</p>
              </div>
              <Link to={`/Calendar?date=${encodeURIComponent(event.startAt)}&view=day`} className="ui-link text-sm">Anzeigen</Link>
            </div>
            {event.description && <p className="mt-2 text-sm text-slate-300">{event.description}</p>}
          </article>
        ))}
      </div>
    </section>

      {contactHistoryFullscreen && <WorkspaceDialog title={`Kontaktverlauf · ${customerDisplayName(customer)}`}
        wide onClose={() => setContactHistoryFullscreen(false)}><CommunicationTimeline {...timelineProps} fullscreen /></WorkspaceDialog>}
      {confirmation && <ConfirmDialog title={confirmation.type === "appointment" ? "Termin löschen?" : "Kontakteintrag löschen?"}
        busy={busy} onCancel={() => setConfirmation(null)} confirmLabel="Löschen"
        onConfirm={() => apply(() => confirmation.type === "appointment"
          ? deleteCustomerAppointment(id, confirmation.record.id)
          : deleteCustomerCommunication(id, confirmation.record.id))}>
        Der Eintrag „{confirmation.record.title || confirmation.record.subject || "Ohne Betreff"}“ wird aus dem Kontakt entfernt.
      </ConfirmDialog>}
    </div>
  );
}
