import IntegrationApprovalsPanel from "./IntegrationApprovalsPanel.jsx";
import IntegrationAccessPanel from "./IntegrationAccessPanel.jsx";
import IntegrationPairingsPanel from "./IntegrationPairingsPanel.jsx";
import IntegrationAuditPanel from "./IntegrationAuditPanel.jsx";
import IntegrationDelegationsPanel from "./IntegrationDelegationsPanel.jsx";
import { LoadState, ScopeCatalog } from "./integrationSettingsUi.jsx";
import { cardClass, useIntegrationData } from "./integrationSettingsData.js";

function Profiles({ configuration }) {
  return <div className="space-y-4">
    <p className="text-sm">Profile zeigen empfohlene Einzelrechte. Die Zuweisung erfolgt am Dienst und je Token.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      {configuration.profiles.map(profile => <section key={profile.id} className={cardClass}>
        <h3 className="font-semibold">{profile.name}</h3>
        <ul className="space-y-1">
          {profile.scopes.map(id => <li key={id} className="break-all text-xs">
            <code>{id}</code>{!configuration.scopes.find(scope => scope.id === id)?.available && <span className="text-gray-400"> · Adapter ausstehend</span>}
          </li>)}
        </ul>
      </section>)}
    </div>
    <ScopeCatalog configuration={configuration} />
  </div>;
}

function Privacy({ configuration }) {
  return <div className="space-y-4">
    <p className="text-sm">Zulässige Antworten bleiben lokal und tragen eine serverseitige Angabe zu Datenklasse und Quelle.</p>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {Object.entries(configuration.dataClasses).map(([id, item]) =>
        <section key={id} className={cardClass}>
          <h3 className="font-semibold">{item.label}</h3>
          <p className="text-sm text-gray-400">{id} · {item.handling === "DENIED" ? "Gesperrt" : "Nur lokal"}</p>
        </section>)}
    </div>
    <p className="text-sm text-gray-400">Unbekannte Quellen und Gesundheitsdaten sind gesperrt. Exporte und die Weitergabe an externe Modelle sind gesperrt.</p>
  </div>;
}

export default function IntegrationSettingsPanel({ section }) {
  const resource = useIntegrationData(section === "pairings" ? null : "/configuration", 0);
  const configuration = resource.data;
  return <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
    {section === "pairings" && <IntegrationPairingsPanel />}
    <LoadState resource={resource} />
    {configuration && <>
      {section === "profiles" && <Profiles configuration={configuration} />}
      {section === "access" && <IntegrationAccessPanel configuration={configuration} />}
      {section === "delegations" && <IntegrationDelegationsPanel />}
      {section === "privacy" && <Privacy configuration={configuration} />}
      {section === "audit" && <IntegrationAuditPanel configuration={configuration} />}
      {section === "approvals" && <IntegrationApprovalsPanel configuration={configuration} />}
    </>}
  </div>;
}
