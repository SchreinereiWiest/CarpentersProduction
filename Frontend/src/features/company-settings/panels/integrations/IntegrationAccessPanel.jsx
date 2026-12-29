import { useState } from "react";
import { ConfirmDialog, WorkspaceDialog } from "../../../../shared/components/ui/WorkspaceDialog.jsx";
import { Field, LoadState, More, ScopeCatalog } from "./integrationSettingsUi.jsx";
import { cardClass, dateLabel, errorLabel, fieldClass, integrationRequest, primary, useIntegrationData } from "./integrationSettingsData.js";

function ScopePicker({ configuration, candidates, grants, onChange, original = [] }) {
  const [profile, setProfile] = useState("");
  const profileScopes = configuration.profiles.find(item => item.id === profile)?.scopes || [];
  const added = grants.filter(id => !original.includes(id));
  const removed = original.filter(id => !grants.includes(id));
  return <fieldset className="space-y-2 rounded-lg border border-gray-700 p-3">
    <legend className="px-1 text-sm font-medium">Einzelberechtigungen</legend>
    <Field label="Profil als Auswahlhilfe">
      <select className={fieldClass} value={profile} onChange={event => setProfile(event.target.value)}>
        <option value="">Ohne Profil</option>
        {configuration.profiles.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </Field>
    {configuration.scopes.filter(scope => candidates.includes(scope.id)).map(scope => (
      <label key={scope.id} className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={grants.includes(scope.id)} onChange={event =>
          onChange(event.target.checked ? [...grants, scope.id] : grants.filter(id => id !== scope.id))} />
        <span>{scope.label} {profileScopes.includes(scope.id) && <small className="text-gray-400">(Profilvorschlag)</small>}
          <code className="block break-all text-xs text-gray-400">{scope.id}</code>
        </span>
      </label>
    ))}
    {!candidates.length && <p className="text-sm text-gray-400">Für diesen Dienst sind keine Einzelberechtigungen verfügbar.</p>}
    {added.length > 0 && <p className="break-words text-xs text-emerald-300">Hinzugefügt • {added.join(", ")}</p>}
    {removed.length > 0 && <p className="break-words text-xs text-amber-300">Entzogen • {removed.join(", ")}</p>}
  </fieldset>;
}

function AccessDialog({ configuration, account, dialog, onClose, onDone }) {
  const token = dialog.token;
  const creatingService = dialog.type === "create-service";
  const editingService = dialog.type === "edit-service";
  const isService = creatingService || editingService;
  const editingToken = dialog.type === "edit-token";
  const rotating = dialog.type === "rotate";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [step, setStep] = useState(1);
  const [name, setName] = useState(isService ? account?.name ?? "" : token?.name ?? "");
  const [purpose, setPurpose] = useState(account?.purpose ?? "");
  const [mode, setMode] = useState(account?.mode ?? "machine");
  const [issuer, setIssuer] = useState("");
  const [publicKey, setPublicKey] = useState("");
  const [grants, setGrants] = useState(token?.scopes ?? (editingService ? account.scopes : []));
  const [days, setDays] = useState(30);
  const [limit, setLimit] = useState(token?.requestsPerMinute ?? 30);
  const [overlap, setOverlap] = useState(0);
  const tokenPath = `/accounts/${account?.id}/tokens`;
  const candidates = isService
    ? Object.entries(configuration.operations).filter(([, operation]) => operation.modes.includes(mode)).map(([id]) => id)
    : account.scopes;

  async function submit(event) {
    event.preventDefault();
    if (!isService && !rotating && !editingToken && step === 1) {
      setStep(2);
      return;
    }
    const tokenInputs = { scopes: grants, requestsPerMinute: Number(limit) };
    const serviceInputs = { name, purpose, scopes: grants, ...(publicKey.trim() ? { publicKey: publicKey.trim() } : {}) };
    let path;
    let data;
    let method = "POST";
    if (creatingService) {
      path = "/accounts";
      data = { ...serviceInputs, mode, ...(mode === "delegated" ? { issuer } : {}) };
    } else if (editingService) {
      path = `/accounts/${account.id}`;
      method = "PATCH";
      data = { ...serviceInputs, version: account.grantVersion };
    } else if (rotating) {
      path = `${tokenPath}/${token.id}/rotate`;
      data = { version: token.grantVersion, expiresInDays: Number(days), overlapMinutes: Number(overlap) };
    } else if (editingToken) {
      path = `${tokenPath}/${token.id}`;
      method = "PATCH";
      data = { ...tokenInputs, version: token.grantVersion };
    } else {
      path = tokenPath;
      data = { ...tokenInputs, name, expiresInDays: Number(days), version: account.grantVersion };
    }
    setBusy(true);
    setError("");
    try {
      const result = await integrationRequest(path, { method, data });
      onDone(result, creatingService);
    } catch (requestError) {
      setError(errorLabel(requestError));
      setBusy(false);
    }
  }

  const titles = {
    "create-service": "Service-Account anlegen", "edit-service": "Service-Account bearbeiten",
    "create-token": "API-Token anlegen", "edit-token": "Tokenrechte ändern", rotate: "API-Token rotieren"
  };
  return <WorkspaceDialog title={titles[dialog.type]} onClose={onClose} busy={busy}>
    <form className="space-y-4" onSubmit={submit}>
      {error && <p role="alert" className="ui-alert">{error}</p>}
      {(isService || (!token && step === 1)) && <Field label="Name">
        <input className={fieldClass} value={name} maxLength={100} onChange={event => setName(event.target.value)} required />
      </Field>}
      {isService && <Field label="Zweck">
        <input className={fieldClass} value={purpose} maxLength={300} onChange={event => setPurpose(event.target.value)} required />
      </Field>}
      {creatingService && <Field label="Betriebsmodus">
        <select className={fieldClass} value={mode} onChange={event => { setMode(event.target.value); setGrants([]); setPublicKey(""); }}>
          <option value="machine">Maschine</option>
          <option value="delegated">Mit Benutzerdelegation</option>
        </select>
      </Field>}
      {isService && mode === "delegated" && <>
        {creatingService && <Field label="Registrierter Aussteller">
          <input className={fieldClass} maxLength={100} value={issuer} onChange={event => setIssuer(event.target.value)} required />
        </Field>}
        <Field label={creatingService ? "Öffentlicher Ed25519-Schlüssel (PEM)" : "Neuer öffentlicher Ed25519-Schlüssel (PEM, optional)"}>
          <textarea className={fieldClass} rows={4} maxLength={240} value={publicKey} onChange={event => setPublicKey(event.target.value)} required={creatingService} />
        </Field>
        {editingService && publicKey && <p className="text-sm text-amber-300">Der bisherige Signaturschlüssel verliert mit dem Speichern seine Gültigkeit.</p>}
      </>}
      {!isService && !editingToken && (step === 1 || rotating) && <Field label="Gültigkeit in Tagen">
        <input className={fieldClass} type="number" min={1} max={90} required value={days} onChange={event => setDays(event.target.value)} />
      </Field>}
      {!isService && !rotating && (step === 1 || editingToken) && <Field label="Anfragen pro Minute">
        <input className={fieldClass} type="number" min={1} max={120} required value={limit} onChange={event => setLimit(event.target.value)} />
      </Field>}
      {rotating && <>
        <p className="text-sm">Das neue Token übernimmt Berechtigungen und Limit. Bei 0 Minuten wird das bisherige Token sofort widerrufen.</p>
        <Field label="Überlappung in Minuten">
          <input className={fieldClass} type="number" min={0} max={15} required value={overlap} onChange={event => setOverlap(event.target.value)} />
        </Field>
      </>}
      {(isService || editingToken || step === 2) && <>
        {!isService && !editingToken && <p className="text-sm">{name} · {days} Tage · {limit} Anfragen pro Minute</p>}
        <ScopePicker configuration={configuration} candidates={candidates} grants={grants} onChange={setGrants}
          original={editingService ? account.scopes : token?.scopes} />
        {editingService && account.scopes.some(scope => !grants.includes(scope)) &&
          <p className="text-sm text-amber-300">Entzogene Dienstrechte werden auch aus vorhandenen Tokens entfernt.</p>}
      </>}
      <div className="flex flex-wrap justify-end gap-2">
        {step === 2 && <button type="button" className="ui-button" onClick={() => setStep(1)} disabled={busy}>Zurück</button>}
        <button type="submit" className={primary} disabled={busy}>
          {!isService && !token && step === 1 ? "Weiter zu Berechtigungen" : rotating ? "Rotation bestätigen" : "Speichern"}
        </button>
      </div>
    </form>
  </WorkspaceDialog>;
}

function SecretDialog({ secret, onClose }) {
  const [status, setStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(secret);
      setStatus("Token kopiert.");
    } catch {
      setStatus("Markiere den Wert und kopiere ihn manuell.");
    }
  }
  return <WorkspaceDialog title="API-Token kopieren" onClose={onClose}>
    <div className="space-y-4">
      <p className="text-sm">Der Wert wird einmalig angezeigt. Hinterlege ihn im Geheimnisspeicher der Integration.</p>
      <Field label="Token">
        <input value={secret} className={fieldClass} readOnly autoComplete="off" spellCheck={false} onFocus={event => event.target.select()} />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primary} onClick={copy}>Kopieren</button>
        <button type="button" className="ui-button" onClick={onClose}>Schließen</button>
        <span role="status" className="text-sm">{status}</span>
      </div>
    </div>
  </WorkspaceDialog>;
}

function EffectiveDialog({ configuration, account, token, onClose }) {
  const [bindingId, setBindingId] = useState("");
  const base = `/accounts/${account.id}`;
  const delegated = account.mode === "delegated";
  const bindings = useIntegrationData(delegated ? `${base}/bindings` : null, 0);
  const rights = useIntegrationData(`${base}/tokens/${token.id}/effective`, 0, bindingId ? new URLSearchParams({ bindingId }).toString() : "");
  return <WorkspaceDialog title={`Effektive Rechte · ${token.name}`} onClose={onClose}>
    <div className="space-y-4">
      {delegated && <>
        <Field label="Verifizierte Benutzerbindung">
          <select className={fieldClass} value={bindingId} onChange={event => setBindingId(event.target.value)}>
            <option value="">Keine Bindung ausgewählt</option>
            {bindings.data?.items.filter(item => !item.revokedAt).map(item =>
              <option key={item.id} value={item.id}>{item.membership.name} · {item.subject}</option>)}
          </select>
        </Field>
        <LoadState resource={bindings} /><More resource={bindings} />
      </>}
      <LoadState resource={rights} />
      {rights.data && <ScopeCatalog configuration={configuration} permissions={rights.data.permissions} />}
    </div>
  </WorkspaceDialog>;
}

export default function IntegrationAccessPanel({ configuration }) {
  const [revision, setRevision] = useState(0);
  const [accountId, setAccountId] = useState("");
  const [dialog, setDialog] = useState(null);
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const accounts = useIntegrationData("/accounts", revision);
  const base = accountId ? `/accounts/${accountId}` : null;
  const accountInfo = useIntegrationData(base, revision);
  const tokens = useIntegrationData(base && `${base}/tokens`, revision);
  const account = accountInfo.data;

  function done(result, createdService = false) {
    if (createdService) setAccountId(result.id);
    if (result?.secret) setSecret(result.secret);
    setDialog(null);
    setError("");
    setRevision(value => value + 1);
  }

  async function changeStatus() {
    const revoke = dialog.type === "revoke";
    setBusy(true);
    setError("");
    try {
      await integrationRequest(revoke ? `${base}/tokens/${dialog.token.id}/revoke` : base, {
        method: revoke ? "POST" : "PATCH",
        data: revoke ? { version: dialog.token.grantVersion } : { version: account.grantVersion, active: !account.active }
      });
      done();
    } catch (requestError) {
      setError(errorLabel(requestError));
      setDialog(null);
    } finally {
      setBusy(false);
    }
  }

  const confirm = dialog?.type === "revoke" || dialog?.type === "status";
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm">{configuration.tenant.name} · {configuration.enabled ? "Dienstschnittstelle aktiviert" : "Dienstschnittstelle deaktiviert"}</p>
      <button type="button" className={primary} onClick={() => setDialog({ type: "create-service" })}>Service-Account anlegen</button>
    </div>
    {error && <p role="alert" className="ui-alert">{error}</p>}
    <Field label="Service-Account">
      <select value={accountId} className={fieldClass} onChange={event => setAccountId(event.target.value)}>
        <option value="">Dienst auswählen</option>
        {account && !accounts.data?.items.some(item => item.id === account.id) && <option value={account.id}>{account.name}</option>}
        {accounts.data?.items.map(item => <option key={item.id} value={item.id}>{item.name} · {item.active ? "Aktiv" : "Deaktiviert"}</option>)}
      </select>
    </Field>
    <LoadState resource={accounts} /><More resource={accounts} />
    <LoadState resource={accountInfo} />
    {account && <>
      <section className={cardClass} aria-label="Dienstprofil">
        <h3 className="font-semibold">{account.name}</h3>
        <p className="break-words text-sm">{account.purpose}</p>
        <p className="break-words text-sm text-gray-400">
          {account.mode === "delegated" ? "Benutzerdelegation" : "Maschine"} · {account.audience} · Rechteversion {account.grantVersion}
        </p>
        <p className="text-xs text-gray-400">Dienst-ID <code className="break-all">{account.id}</code></p>
        {account.issuer && <p className="break-all text-xs text-gray-400">Aussteller {account.issuer} · Key-ID {account.keyId}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="ui-button" onClick={() => setDialog({ type: "edit-service" })}>Dienstrechte bearbeiten</button>
          <button type="button" className="ui-button" onClick={() => setDialog({ type: "status" })}>{account.active ? "Dienst deaktivieren" : "Dienst aktivieren"}</button>
          <button type="button" className={primary} onClick={() => setDialog({ type: "create-token" })}>API-Token anlegen</button>
        </div>
      </section>
      <LoadState resource={tokens} />
      {tokens.data?.items.length === 0 && <p className="text-sm text-gray-400">Für diesen Dienst wurden noch keine Tokens angelegt.</p>}
      {tokens.data?.items.map(token => {
        const inactive = token.revokedAt || new Date(token.expiresAt) <= new Date();
        return <article key={token.id} className={cardClass}>
          <h4 className="font-medium">{token.name} <code className="text-xs text-gray-400">{token.prefix}…</code></h4>
          <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
            <div><dt className="text-gray-400">Status</dt><dd>{token.revokedAt ? "Widerrufen" : inactive ? "Abgelaufen" : token.rotatedAt ? "Wird ersetzt" : "Gültig"}</dd></div>
            <div><dt className="text-gray-400">Gültig bis</dt><dd>{dateLabel(token.expiresAt)}</dd></div>
            <div><dt className="text-gray-400">Zuletzt verwendet</dt><dd>{dateLabel(token.lastUsedAt)}</dd></div>
            <div><dt className="text-gray-400">Letzter erfolgreicher Verbindungstest</dt><dd>{dateLabel(token.lastVerifiedAt)}</dd></div>
          </dl>
          <p className="text-xs text-gray-400">Token-ID <code className="break-all">{token.id}</code> · Rechteversion {token.grantVersion} · {token.requestsPerMinute} Anfragen/Min.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="ui-button" onClick={() => setDialog({ type: "effective", token })}>Effektive Rechte</button>
            {!inactive && !token.rotatedAt && <>
              <button type="button" className="ui-button" onClick={() => setDialog({ type: "edit-token", token })}>Tokenrechte bearbeiten</button>
              <button type="button" className="ui-button" onClick={() => setDialog({ type: "rotate", token })}>Rotieren</button>
            </>}
            {!inactive && <button type="button" className="ui-button ui-button--danger" onClick={() => setDialog({ type: "revoke", token })}>Widerrufen</button>}
          </div>
        </article>;
      })}
      <More resource={tokens} />
    </>}
    {confirm && <ConfirmDialog title={dialog.type === "revoke" ? "Token widerrufen" : account.active ? "Dienst deaktivieren" : "Dienst aktivieren"}
      confirmLabel="Bestätigen" busy={busy} onCancel={() => setDialog(null)} onConfirm={changeStatus}>
      {dialog.type === "revoke" ? `„${dialog.token.name}“ wird sofort gesperrt.` : account.active
        ? `Alle Tokens von „${account.name}“ werden gesperrt, solange der Dienst deaktiviert ist.`
        : `Gültige Tokens von „${account.name}“ erhalten Zugriff im Rahmen ihrer Freigaben, sobald die Dienstschnittstelle aktiviert ist.`}
    </ConfirmDialog>}
    {dialog?.type === "effective" && <EffectiveDialog configuration={configuration} account={account} token={dialog.token} onClose={() => setDialog(null)} />}
    {dialog && !confirm && dialog.type !== "effective" && <AccessDialog key={dialog.type} configuration={configuration}
      account={dialog.type === "create-service" ? null : account} dialog={dialog} onClose={() => setDialog(null)} onDone={done} />}
    {secret && <SecretDialog secret={secret} onClose={() => setSecret("")} />}
  </div>;
}
