import { useState } from "react";
import {
  cardClass, dateLabel, errorLabel, fieldClass, integrationRequest, primary, useIntegrationData
} from "./integrationSettingsData.js";
import { Field, LoadState, More } from "./integrationSettingsUi.jsx";

const statusNames = {
  open: "Code ausgegeben", claimed: "Bestätigung ausstehend", approved: "Abholung ausstehend",
  provisioned: "Aktivierung ausstehend", active: "Aktiv", lost: "Verloren", revoked: "Widerrufen", expired: "Abgelaufen"
};
const targets = { harness: "AI-Harness", "design-suite": "Design Suite · Mitgliedschaft" };
const finished = new Set(["lost", "revoked"]);
const defaultScopes = ["integration.capabilities.read", "integration.connection.verify"];
const root = "/pairings";

function PairingForm({ configuration, busy, onCreate }) {
  const [target, setTarget] = useState("harness");
  const [mode, setMode] = useState("delegated");
  const [scopes, setScopes] = useState([]);
  const options = configuration.scopes[mode] ?? [];
  function submit(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const legacy = String(values.get("legacyTokenId") ?? "").trim();
    onCreate({
      target, mode: target === "design-suite" ? "machine" : mode,
      name: values.get("name"), purpose: values.get("purpose"), instanceId: String(values.get("instanceId")).trim(),
      scopes: target === "design-suite" ? configuration.scopes.membership : scopes,
      ...(legacy && target === "harness" ? { legacyTokenId: legacy } : {})
    });
  }
  return <form className={cardClass} onSubmit={submit}>
    <h3 className="font-semibold">Neue Kopplung vorbereiten</h3>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Zielsystem"><select className={fieldClass} value={target} onChange={event => {
        setTarget(event.target.value);
        setScopes([]);
      }}>{Object.entries(targets).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
      <Field label="Instanz-ID"><input className={fieldClass} name="instanceId" required maxLength={36} /></Field>
      <Field label="Name"><input className={fieldClass} name="name" required maxLength={100} /></Field>
      <Field label="Zweck"><input className={fieldClass} name="purpose" required maxLength={300} /></Field>
      {target === "harness" && <>
        <Field label="Betriebsmodus"><select className={fieldClass} value={mode} onChange={event => {
          setMode(event.target.value);
          setScopes([]);
        }}><option value="delegated">Delegiert</option><option value="machine">Maschine</option></select></Field>
        <Field label="Vorhandene Token-ID für Migration (optional)"><input className={fieldClass} name="legacyTokenId" maxLength={36} /></Field>
      </>}
    </div>
    {target === "harness" ? <details className="space-y-2" open>
      <summary className="cursor-pointer">Gewünschte Scopes · {scopes.length} ausgewählt</summary>
      <button className="ui-button" type="button" onClick={() => setScopes(options.filter(scope => defaultScopes.includes(scope)))}>
        Nur Verbindungsprüfung auswählen
      </button>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map(scope => <label key={scope} className="flex items-start gap-2 break-all text-xs">
          <input type="checkbox" checked={scopes.includes(scope)} onChange={event =>
            setScopes(current => event.target.checked ? [...current, scope] : current.filter(value => value !== scope))} />
          <code>{scope}</code>
        </label>)}
      </div>
    </details> : <p className="text-sm text-gray-300">Erlaubt ist ausschließlich die Prüfung eines bekannten Mandanten-Benutzer-Paars.</p>}
    <button className={primary} disabled={busy || (target === "harness" && !scopes.length)}>Einmalcode erzeugen</button>
  </form>;
}

function GrantEditor({ row, options, busy, onUpdate }) {
  const [values, setValues] = useState(row.scopes);
  return <details>
    <summary className="cursor-pointer text-sm">Kopplungsrechte ändern</summary>
    <form className="space-y-2 py-2" onSubmit={(event) => {
      event.preventDefault();
      onUpdate(values);
    }}>
      <p className="text-sm text-gray-300">Entzogene Rechte gelten sofort. Neue Rechte erscheinen in einem Token, sobald das Zielsystem sie bei der Rotation ausdrücklich anfordert.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map(scope => <label key={scope} className="flex items-start gap-2 break-all text-xs">
          <input type="checkbox" checked={values.includes(scope)} onChange={event => {
            const checked = event.target.checked;
            setValues(values => checked ? [...values, scope] : values.filter(value => value !== scope));
          }} />
          <code>{scope}</code>
        </label>)}
      </div>
      <button className={primary} disabled={busy || !values.length}>Kopplungsrechte bestätigen</button>
    </form>
  </details>;
}

function PairingCard({ row, busy, change, options }) {
  const [fingerprint, setFingerprint] = useState("");
  const approval = row.status === "claimed";
  const act = (operation, rest = {}) => change(row.id, operation, { version: row.version, ...rest });
  return <article className={cardClass}>
    <div className="flex flex-wrap justify-between gap-2">
      <h3 className="min-w-0 break-words font-semibold">{row.name} · {targets[row.target]}</h3>
      <span className="text-sm text-gray-300">{statusNames[row.status] || row.status}</span>
    </div>
    <p className="break-words text-sm text-gray-300">{row.purpose}</p>
    <dl className="grid gap-2 text-xs sm:grid-cols-2">
      {Object.entries({
        Kopplung: row.id, Instanz: row.instanceId, Mandant: row.tenantId, Dienstkonto: row.serviceAccountId,
        Audience: row.audience, Clientidentität: row.clientSan, Clientzertifikat: row.clientFingerprint, Prüfschlüssel: row.proofKeyId,
        Delegationsschlüssel: row.delegationKeyId, Kopplungscode: dateLabel(row.exchangeDeadline), Revision: row.version,
        AktuellesToken: row.current?.prefix, Tokenablauf: row.current && dateLabel(row.current.expiresAt),
        ZuletztGeprüft: row.current?.lastVerifiedAt && dateLabel(row.current.lastVerifiedAt),
        VorgängerGültigBis: row.previous && dateLabel(row.previous.expiresAt),
        RotationBestätigenBis: row.nextDeadline && dateLabel(row.nextDeadline)
      }).filter(([, value]) => value).map(([label, value]) => <div key={label} className="min-w-0">
        <dt className="text-gray-400">{label.replace(/([a-zäöü])([A-Z])/g, "$1 $2")}</dt><dd className="break-all">{value}</dd>
      </div>)}
    </dl>
    <details className="text-sm"><summary className="cursor-pointer">Freigegebene Scopes</summary>
      <ul className="mt-1 break-all text-xs">{row.scopes.map(scope => <li key={scope}><code>{scope}</code></li>)}</ul>
    </details>
    {row.target === "harness" && row.status === "active" && (!row.legacyTokenId || row.cutoverAt) &&
      <GrantEditor key={row.version} row={row} options={options} busy={busy} onUpdate={scopes => act("grants", { scopes })} />}
    {approval && <form className="space-y-2" onSubmit={event => {
      event.preventDefault();
      if (fingerprint.trim() === row.clientFingerprint) act("approve", { fingerprint: fingerprint.trim() });
    }}>
      <Field label="SHA-256-Fingerprint aus dem Zielsystem abgleichen und eingeben">
        <input value={fingerprint} onChange={event => setFingerprint(event.target.value)} className={fieldClass} maxLength={64} required />
      </Field>
      <button className={primary} disabled={busy || fingerprint.trim() !== row.clientFingerprint}>Kopplung freigeben</button>
    </form>}
    <div className="flex flex-wrap gap-2">
      {row.status === "provisioned" && <button className={primary} disabled={busy || !row.current?.lastVerifiedAt}
        onClick={() => act("activate")}>Geprüfte Kopplung aktivieren</button>}
      {row.status === "active" && row.legacyTokenId && !row.cutoverAt && <button className="ui-button" disabled={busy} onClick={() => {
        if (window.confirm("Alle bisherigen ungekoppelten Tokens dieses Dienstkontos widerrufen?")) act("cutover");
      }}>Legacy-Zugänge abschalten</button>}
      {!finished.has(row.status) && <>
        <button className="ui-button" disabled={busy} onClick={() => {
          if (window.confirm("Diese Kopplung und ihre Tokens als verloren markieren und sperren?")) act("revoke", { status: "lost" });
        }}>Als verloren melden</button>
        <button className="ui-button" disabled={busy} onClick={() => {
          if (window.confirm("Diese Kopplung und ihre Tokens widerrufen?")) act("revoke", { status: "revoked" });
        }}>Widerrufen</button>
      </>}
    </div>
  </article>;
}

export default function IntegrationPairingsPanel() {
  const [revision, setRevision] = useState(0);
  const [enrollment, setEnrollment] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const resource = useIntegrationData(root, revision);
  const configuration = resource.data;
  async function post(path, body) {
    setBusy(true);
    setError("");
    if (path) setEnrollment(null);
    try {
      const result = await integrationRequest(root + path, { method: "POST", data: body });
      if (result.enrollment) setEnrollment({ ...result.enrollment, ...result.pairing });
      setRevision(value => value + 1);
    } catch (error) {
      setError(errorLabel(error));
    } finally { setBusy(false); }
  }
  return <div className="space-y-4">
    <LoadState resource={resource} />
    {error && <p role="alert" className="ui-alert">{error}</p>}
    {enrollment && <section className={cardClass}>
      <h3 className="font-semibold">Einmalige Kopplungsdaten</h3>
      <p className="text-sm">Gültig bis {dateLabel(enrollment.exchangeDeadline)}. Übertrage diese Angaben in das Security Center des Zielsystems.</p>
      <Field label="Einmalige Kopplungsdaten">
        <textarea readOnly className={fieldClass} rows={8} onFocus={event => event.target.select()} value={JSON.stringify({
          version: "1", pairingId: enrollment.id, tenantId: enrollment.tenantId, instanceId: enrollment.instanceId,
          audience: enrollment.audience, clientSan: enrollment.clientSan, challenge: enrollment.challenge, code: enrollment.code
        }, null, 2)} />
      </Field>
      <button className="ui-button" type="button" onClick={() => setEnrollment(null)}>Kopplungsdaten schließen</button>
    </section>}
    {configuration && <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="break-all text-sm text-gray-300">Mandant {configuration.tenantId} · {configuration.enabled ? "Kopplung aktiviert" : "Kopplung deaktiviert"}</p>
        <button className="ui-button" type="button" onClick={() => { setEnrollment(null); setRevision(value => value + 1); }}>Status aktualisieren</button>
      </div>
      {configuration.enabled && <PairingForm configuration={configuration} busy={busy} onCreate={body => {
        setEnrollment(null);
        void post("", body);
      }} />}
      {configuration.items.map(row => <PairingCard key={row.id} row={row} busy={busy} options={configuration.scopes[row.mode] || []}
        change={(id, action, body) => void post(`/${id}/${action}`, body)} />)}
      {!configuration.items.length && <p className="text-sm text-gray-400">Keine Kopplungen vorhanden.</p>}
      <More resource={resource} />
    </>}
  </div>;
}
