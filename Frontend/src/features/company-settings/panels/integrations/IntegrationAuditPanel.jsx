import { useState } from "react";
import { Field, LoadState, More } from "./integrationSettingsUi.jsx";
import { cardClass, dateLabel, fieldClass, primary, useIntegrationData } from "./integrationSettingsData.js";

const actorLabels = { allowed: "Erlaubt", denied: "Verweigert", changed: "Geändert" };

export default function IntegrationAuditPanel({ configuration }) {
  const [filter, setFilter] = useState("");
  const [revision, setRevision] = useState(0);
  const events = useIntegrationData("/audit", revision, filter);
  const services = useIntegrationData("/accounts", 0);
  const members = useIntegrationData("/memberships", 0);
  const names = new Map(services.data?.items.map(item => [item.id, item.name]));
  const actors = new Map(members.data?.items.map(item => [item.userId, item.name]));

  function submit(event) {
    event.preventDefault();
    const params = new URLSearchParams();
    for (const [field, value] of new FormData(event.currentTarget)) {
      if (!value) continue;
      params.set(field, ["from", "to"].includes(field) ? new Date(value).toISOString() : value.trim());
    }
    setFilter(params.toString());
    setRevision(value => value + 1);
  }

  return <div className="space-y-4">
    <p className="text-sm text-gray-400">Aufbewahrung · {configuration.auditRetentionDays} Tage</p>
    <form className={cardClass} onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Dienst">
          <select name="serviceId" className={fieldClass}>
            <option value="">Alle Dienste</option>
            {services.data?.items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </Field>
        <Field label="Benutzer">
          <input name="actorId" className={fieldClass} list="integration-audit-actors" placeholder="Name auswählen oder Benutzer-ID eingeben" maxLength={36} />
          <datalist id="integration-audit-actors">
            {members.data?.items.map(item => <option key={item.id} value={item.userId} label={item.name} />)}
          </datalist>
        </Field>
        <Field label="Operation"><input name="operation" className={fieldClass} maxLength={64} /></Field>
        <Field label="Ergebnis">
          <select name="result" className={fieldClass}>
            <option value="">Alle Ergebnisse</option>
            {Object.entries(actorLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </Field>
        <Field label="Von"><input name="from" type="datetime-local" className={fieldClass} /></Field>
        <Field label="Bis"><input name="to" type="datetime-local" className={fieldClass} /></Field>
        <Field label="Run-ID"><input name="runId" className={fieldClass} maxLength={36} /></Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary}>Anwenden</button>
        <More resource={services} /><More resource={members} />
      </div>
    </form>
    <LoadState resource={services} /><LoadState resource={members} /><LoadState resource={events} />
    {events.data?.items.length === 0 && <p className="text-sm text-gray-400">Keine Einträge im gewählten Zeitraum.</p>}
    {events.data?.items.map(event => <article key={event.id} className={cardClass}>
      <div className="flex flex-wrap justify-between gap-2">
        <h3 className="break-all font-medium">{event.operation}</h3>
        <p className="text-sm">{actorLabels[event.result] ?? event.result} · {dateLabel(event.createdAt)}</p>
      </div>
      <p className="break-all text-sm text-gray-400">{names.get(event.serviceId) || event.serviceId}
        {event.actorUserId && ` · ${actors.get(event.actorUserId) || event.actorUserId}`}
      </p>
      {event.reason && <code className="break-all text-xs text-gray-300">{event.reason}</code>}
      <details className="text-sm">
        <summary className="cursor-pointer">Korrelation</summary>
        <dl className="mt-2 grid gap-2 sm:grid-cols-2">
          {Object.entries({ Dienst: event.serviceId, Token: event.tokenId, Benutzer: event.actorUserId, Anfrage: event.requestId,
            Run: event.runId, Step: event.stepId, Referenz: event.entityId }).filter(([, value]) => value).map(([label, value]) => (
            <div key={label} className="min-w-0"><dt className="text-gray-400">{label}</dt><dd><code className="break-all text-xs">{value}</code></dd></div>
          ))}
        </dl>
      </details>
    </article>)}
    <More resource={events} />
  </div>;
}
