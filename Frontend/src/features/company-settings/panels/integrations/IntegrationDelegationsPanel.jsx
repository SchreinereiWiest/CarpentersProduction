import { useState } from "react";
import { WorkspaceDialog } from "../../../../shared/components/ui/WorkspaceDialog.jsx";
import { Field, LoadState, More } from "./integrationSettingsUi.jsx";
import { cardClass, dateLabel, errorLabel, fieldClass, integrationRequest, primary, useIntegrationData } from "./integrationSettingsData.js";

function BindingDialog({ account, existing, onClose, onDone }) {
  const members = useIntegrationData(existing ? null : "/memberships", 0);
  const [subject, setSubject] = useState("");
  const [memberId, setMemberId] = useState("");
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await integrationRequest(`/accounts/${account.id}/bindings${existing ? `/${existing.id}/revoke` : ""}`, {
        method: "POST",
        data: { version: account.grantVersion, ...(existing ? {} : { subject, membershipId: memberId, verified }) }
      });
      onDone();
    } catch (requestError) {
      setError(errorLabel(requestError));
      setBusy(false);
    }
  }

  return <WorkspaceDialog title={existing ? "Benutzerbindung widerrufen" : "Benutzerbindung verifizieren"}
    onClose={onClose} busy={busy}>
    <form className="space-y-4" onSubmit={submit}>
      {error && <p role="alert" className="ui-alert">{error}</p>}
      {existing ? <p className="text-sm">Der externe Benutzer {existing.subject} kann nicht mehr im Namen von {existing.membership.name} zugreifen.</p> : <>
        <p className="break-all text-sm">Registrierter Aussteller · {account.issuer}</p>
        <Field label="Stabile Benutzerkennung beim Aussteller">
          <input value={subject} onChange={event => setSubject(event.target.value)} className={fieldClass} maxLength={100} required />
        </Field>
        <Field label="Aktive Carpenters-Mitgliedschaft">
          <select className={fieldClass} value={memberId} onChange={event => setMemberId(event.target.value)} required>
            <option value="">Mitglied auswählen</option>
            {members.data?.items.map(member => <option key={member.id} value={member.id}>{member.name} · {member.role} · {member.userId}</option>)}
          </select>
        </Field>
        <LoadState resource={members} /><More resource={members} />
        <label className="flex items-start gap-2 text-sm">
          <input className="mt-1" type="checkbox" checked={verified} onChange={event => setVerified(event.target.checked)} required />
          <span>Ich habe die Kennung beim registrierten Aussteller geprüft und diesem Mitglied zugeordnet.</span>
        </label>
      </>}
      <div className="flex justify-end">
        <button type="submit" className={existing ? "ui-button ui-button--danger" : primary} disabled={busy}>
          {existing ? "Widerruf bestätigen" : "Bindung speichern"}
        </button>
      </div>
    </form>
  </WorkspaceDialog>;
}

export default function IntegrationDelegationsPanel() {
  const [revision, setRevision] = useState(0);
  const [accountId, setAccountId] = useState("");
  const [dialog, setDialog] = useState(null);
  const accounts = useIntegrationData("/accounts", revision);
  const accountInfo = useIntegrationData(accountId ? `/accounts/${accountId}` : null, revision);
  const rows = useIntegrationData(accountId ? `/accounts/${accountId}/bindings` : null, revision);
  const account = accountInfo.data;

  return <div className="space-y-4">
    <Field label="Dienst mit Benutzerdelegation">
      <select value={accountId} className={fieldClass} onChange={event => setAccountId(event.target.value)}>
        <option value="">Dienst auswählen</option>
        {account && !accounts.data?.items.some(item => item.id === account.id) && <option value={account.id}>{account.name}</option>}
        {accounts.data?.items.filter(item => item.mode === "delegated").map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </Field>
    <LoadState resource={accounts} /><More resource={accounts} />
    <LoadState resource={accountInfo} />
    {account && <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="break-all text-sm">Aussteller · {account.issuer}</p>
        <button type="button" className={primary} onClick={() => setDialog({})}>Benutzerbindung hinzufügen</button>
      </div>
      <LoadState resource={rows} />
      {rows.data?.items.length === 0 && <p className="text-sm text-gray-400">Für diesen Dienst sind keine Benutzerbindungen hinterlegt.</p>}
      {rows.data?.items.map(binding => <article key={binding.id} className={cardClass}>
        <h3 className="font-medium">{binding.membership.name} · {binding.membership.role}</h3>
        <p className="break-all text-sm">{binding.subject}</p>
        <p className="text-sm text-gray-400">
          {binding.revokedAt ? `Widerrufen am ${dateLabel(binding.revokedAt)}` : `Verifiziert am ${dateLabel(binding.verifiedAt)}`}
          {!binding.membership.active && " · Mitgliedschaft inaktiv"}
        </p>
        {!binding.revokedAt && <button type="button" className="ui-button ui-button--danger" onClick={() => setDialog(binding)}>Bindung widerrufen</button>}
      </article>)}
      <More resource={rows} />
    </>}
    {dialog && <BindingDialog account={account} existing={dialog.id ? dialog : null}
      onClose={() => setDialog(null)} onDone={() => { setDialog(null); setRevision(value => value + 1); }} />}
  </div>;
}
