import { cardClass } from "./integrationSettingsData.js";

export function Field({ label, children }) {
  return <label className="block min-w-0 space-y-1">
    <span className="block text-sm text-gray-300">{label}</span>
    {children}
  </label>;
}

export function LoadState({ resource }) {
  return <>
    {resource.loading && <p role="status" className="text-sm text-gray-400">Wird geladen …</p>}
    {resource.error && <p role="alert" className="ui-alert">{resource.error}</p>}
  </>;
}

export function More({ resource }) {
  return resource.more && <button type="button" className="ui-button" onClick={resource.more} disabled={resource.loading}>Weitere laden</button>;
}

const decisionLabels = {
  API_DISABLED: "API deaktiviert", SERVICE_INACTIVE: "Dienst gesperrt oder Ziel geändert",
  TOKEN_INACTIVE: "Token abgelaufen oder widerrufen", LICENSE_REQUIRED: "Lizenz fehlt",
  MODE_NOT_ALLOWED: "Betriebsmodus ungeeignet", ROLE_REQUIRED: "Fachrolle fehlt", DELEGATION_REQUIRED: "Aktive Benutzerbindung erforderlich",
  SERVICE_SCOPE_REQUIRED: "Dienstfreigabe fehlt", TOKEN_SCOPE_REQUIRED: "Tokenfreigabe fehlt",
  OPERATION_UNAVAILABLE: "Adapter ausstehend", DATA_POLICY_DENIED: "Durch Datenschutz gesperrt"
};

export function ScopeCatalog({ configuration, permissions }) {
  const modules = Map.groupBy(configuration.scopes, scope => scope.module);
  const reasons = new Map(permissions?.map(({ id, reasons: denials }) => [id, denials.map(code => decisionLabels[code] || code)]));
  return <div className="space-y-2">
    {[...modules].map(([name, scopes]) => <details key={name} open={name === "API-Betrieb" || undefined} className={cardClass}>
      <summary className="cursor-pointer font-medium">{name}</summary>
      <ul className="divide-y divide-gray-700">
        {scopes.map(scope => <li key={scope.id} className="grid gap-1 py-2 text-sm sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <code className="break-all">{scope.id}</code>
            <p className="text-xs text-gray-400">{configuration.dataClasses[scope.dataClass].label} · {scope.resource}</p>
          </div>
          <div>
            <p>{permissions ? (reasons.get(scope.id)?.join(" · ") || "Erlaubt") : (scope.available ? "Verfügbar" : "Adapter ausstehend")}</p>
            {scope.fields.length > 0 && <p className="break-words text-xs text-gray-400">{scope.fields.join(", ")}</p>}
          </div>
        </li>)}
      </ul>
    </details>)}
  </div>;
}
