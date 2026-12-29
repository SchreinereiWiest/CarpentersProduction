import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import SideBar from "../../shared/components/sideBar.jsx";
import { useAuth } from "../../app/providers/AuthContext.js";
import { EmptyState, StatusIndicator } from "../../shared/components/ui/WorkspaceUi.jsx";
import CompanySettingsPanel from "./panels/companySettingsPanel.jsx";
import CacheSettingsPanel from "./panels/cacheSettingsPanel.jsx";
import UserSettingsPanel from "./panels/userSettingsPanel.jsx";
import CabinetSettingsPanel from "./panels/cabinetSettingsPanel.jsx";
import CncSettingsPanel from "./panels/cncSettingsPanel.jsx";
import ShopSettingsPanel from "./panels/shopSettingsPanel.jsx";
import ProgramSettingsPanel from "./panels/programSettingsPanel.jsx";
import UserInterfaceSettingsPanel from "./panels/userInterfaceSettingsPanel.jsx";
import EstimationSettingsPanel from "./panels/estimationSettingsPanel.jsx";
import AiSettingsPanel from "./panels/aiSettingsPanel.jsx";
import StorageSettingsPanel from "./panels/storageSettingsPanel.jsx";
import HourlyRatesSettingsPanel from "./panels/hourlyRatesSettingsPanel.jsx";
import PaperlessSettingsPanel from "./panels/paperlessSettingsPanel.jsx";
import ContactHistorySettingsPanel from "./panels/contactHistorySettingsPanel.jsx";
import DocumentTemplateSettingsSection from "./panels/DocumentTemplateSettingsSection.jsx";
import ManagementSettingsPanel from "./panels/managementSettingsPanel.jsx";
import IntegrationSettingsPanel from "./panels/integrations/IntegrationSettingsPanel.jsx";
import ResetSettingsPanel from "./panels/resetSettingsPanel.jsx";
import { allowedSettings, resolveSettingsPage, searchSettings, settingsPath } from "./settingsRegistry.js";

const panels = {
  interface: UserInterfaceSettingsPanel, cache: CacheSettingsPanel, company: CompanySettingsPanel,
  users: UserSettingsPanel, cabinet: CabinetSettingsPanel, cnc: CncSettingsPanel, shop: ShopSettingsPanel,
  management: ManagementSettingsPanel, hourlyRates: HourlyRatesSettingsPanel, estimation: EstimationSettingsPanel,
  templates: DocumentTemplateSettingsSection, paperless: PaperlessSettingsPanel,
  contactHistory: ContactHistorySettingsPanel, ai: AiSettingsPanel, programSettings: ProgramSettingsPanel,
  storage: StorageSettingsPanel, reset: ResetSettingsPanel, integrationSecurity: IntegrationSettingsPanel
};

export default function CompanySettings() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const [query, setQuery] = useState("");
  const groups = allowedSettings(user);
  const selected = resolveSettingsPage(params, user, groups);
  const category = groups.find(group => group.pages.includes(selected));
  const Panel = panels[selected.panel];
  const searching = Boolean(query.trim());
  const results = searching ? searchSettings(groups, query) : [];

  function pageLink(page, categoryLabel) {
    return <Link key={page.id} className="ui-nav-link block rounded-lg px-3 py-2 text-sm"
      to={settingsPath(page.id)} aria-current={page.id === selected.id ? "page" : undefined}
      onClick={() => setQuery("")}>
      {page.label}
      {searching && categoryLabel && <small className="block text-xs text-gray-400">{categoryLabel}</small>}
    </Link>;
  }

  return <div className="flex h-dvh w-full overflow-hidden bg-gray-900 text-white">
    <SideBar />
    <main className="settings-center flex min-w-0 flex-1 flex-col overflow-hidden">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-gray-700 px-4 py-3 sm:pr-10">
        <h1 className="text-xl font-semibold">Einstellungen</h1>
        <label className="flex items-center gap-2 text-sm">
          <span className="sr-only">Einstellungen suchen</span>
          <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Einstellungen suchen"
            className="w-full min-w-0 rounded-lg border border-gray-600 bg-gray-800 px-3 py-2 focus-visible:outline-2 focus-visible:outline-[var(--ui-accent)]" />
        </label>
      </header>
      <div className="settings-center__layout min-h-0 flex-1">
        <nav className="settings-center__menu overflow-y-auto border-gray-700 bg-gray-800 p-2" aria-label="Einstellungsbereiche">
          {searching ? <>
            <p className="px-3 py-1 text-xs text-gray-400" role="status">{results.length} Treffer</p>
            {results.length ? results.map(page => pageLink(page, page.category)) : <EmptyState>Keine passenden Einstellungen.</EmptyState>}
          </> : groups.map(group => (
            <div key={group.id} role="group" aria-label={group.label}>
              {group === category ? <>
                <p className="px-3 py-2 text-sm font-semibold ui-accent-text">{group.label}</p>
                <div className="mb-2 ml-3 border-l border-gray-600 pl-1">{group.pages.map(page => pageLink(page))}</div>
              </> : <Link to={settingsPath(group.pages[0].id)} className="ui-nav-link block rounded-lg px-3 py-2 text-sm font-semibold">{group.label}</Link>}
            </div>
          ))}
        </nav>
        <section className="flex min-h-0 min-w-0 flex-col overflow-hidden" aria-label={selected.label}>
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-gray-700 px-4 py-2">
            <h2 className="text-sm font-semibold">{category.label} <span aria-hidden="true">›</span> {selected.label}</h2>
            <StatusIndicator>{user?.role === "admin" && selected.adminScope ? selected.adminScope : selected.scope}</StatusIndicator>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto" key={selected.id}>
            {selected.to ? <div className="space-y-3 p-5">
              <p>Stundensätze und ihre Kalkulationsgrundlagen werden im Management gepflegt.</p>
              <Link className="ui-button ui-button--primary" to={selected.to}>Stundensätze öffnen</Link>
            </div> : selected.panel === "templates" ? <div className="p-4 sm:p-6"><Panel /></div> : <Panel section={selected.view} />}
          </div>
        </section>
      </div>
    </main>
  </div>;
}
