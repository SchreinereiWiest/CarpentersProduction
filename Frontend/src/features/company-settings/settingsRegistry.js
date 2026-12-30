const personal = "Gilt nur für dich";
const company = "Gilt für das Unternehmen";
const local = "Gilt für diesen Browser";
const technical = "Unternehmensweite Integration";
const system = "Systemverwaltung für dieses Unternehmen";

export const SETTINGS_SECTIONS = [
  { id: "personal", label: "Persönlich & Oberfläche", pages: [
    { id: "dashboard", label: "Startseite", panel: "interface", view: "home", scope: personal, adminScope: "Persönliche Startseite und unternehmensweite Dokument-Tags", keywords: "Dashboard Module" },
    { id: "appearance", label: "Darstellung & Theme", panel: "interface", view: "general", scope: local, keywords: "Dark Light Design" },
    { id: "workspace", label: "Fensterlayout & Skalierung", panel: "interface", view: "workspace", scope: personal, adminScope: company, keywords: "Workspace Split Grid Arbeitsfelder" },
    { id: "keyboard", label: "Tastenkürzel", panel: "interface", view: "keybindings", scope: personal, adminScope: company, keywords: "Tastatur Undo Redo Strg Speichern" },
    { id: "measurement", label: "Aufmaßdarstellung", panel: "interface", view: "measurement", scope: personal, adminScope: company, keywords: "Tipps Line-Lock Beschriftung Formularfelder" },
    { id: "offline", label: "Lokaler Cache & Offline", panel: "cache", scope: "Persönliche Vorgaben und lokaler Speicher", adminScope: "Unternehmensweite Vorgaben und lokaler Speicher", keywords: "Offline-Projekte lokaler Speicher synchronisieren leeren" }
  ] },
  { id: "company", label: "Unternehmen & Benutzer", pages: [
    { id: "branding", label: "Unternehmenslogo", panel: "company", view: "branding", scope: company, keywords: "Branding Exposé" },
    { id: "working-time", label: "Arbeitszeiten & Pausen", panel: "company", view: "work", scope: company, keywords: "Arbeitswoche Sonderregeln Kalender betriebsfreie Tage" },
    { id: "activities", label: "Tätigkeitsarten", panel: "company", view: "activities", scope: company, keywords: "Zeiterfassung Tätigkeiten" },
    { id: "users", label: "Benutzer & Rollen", panel: "users", scope: company, keywords: "Konten Berechtigungen Passwort" }
  ] },
  { id: "production", label: "AV & Fertigung", pages: [
    { id: "cabinet", label: "Standardkorpus & Stückliste", panel: "cabinet", view: "standard", feature: "work-preparation", scope: company, keywords: "Projekt Cabinet Korpus Funktionsvorgaben Bauteile" },
    { id: "cabinet-presets", label: "Cabinet-Presets", panel: "cabinet", view: "presets", feature: "work-preparation", scope: company },
    { id: "function-presets", label: "Function-Presets", panel: "cabinet", view: "functions", feature: "work-preparation", scope: company },
    { id: "machining", label: "CNC-Bearbeitungsparameter", panel: "cnc", view: "machining", feature: "work-preparation", scope: company, keywords: "Werkzeuge Bohrung Maschinen Bearbeitung" },
    { id: "labels", label: "Etiketten", panel: "cnc", view: "eticket", feature: "work-preparation", scope: company, keywords: "eTicket Drucker PID" },
    { id: "shop", label: "Einkaufsstammdaten", panel: "shop", view: "master", feature: "shop", scope: company, keywords: "Shop Lieferanten Herstellerwebsites Kanteneinkauf Legrabox" }
  ] },
  { id: "office", label: "Büro & Kalkulation", pages: [
    { id: "management", label: "Arbeitsphasen & Jahreszieltypen", panel: "management", feature: "business-management", scope: company, keywords: "Management Workflow Projektstatus" },
    { id: "hourly-rates", label: "Stundensätze", panel: "hourlyRates", feature: "calculation", excludedFeature: "business-management", scope: company, keywords: "Kalkulationssätze Kostenstellen" },
    { id: "management-rates", label: "Stundensätze im Management", to: "/Management/Rates", feature: "business-management", scope: company, keywords: "Kalkulation Kalkulationssätze Kostenstellen" },
    { id: "estimation", label: "Stundenschätzung & Nachkalkulation", panel: "estimation", feature: "calculation", scope: company, keywords: "Gewichte Treffer Snapshots manuelle Nachkalkulation" },
    { id: "document-templates", label: "Dokumentvorlagen", panel: "templates", scope: company, keywords: "Rechnung Angebot Beleg Layout Vorlagen" }
  ] },
  { id: "integrations", label: "Integrationen", pages: [
    { id: "paperless", label: "Paperless & Dokumentordner", panel: "paperless", scope: technical, keywords: "Verbindung Token Webhook Ordner" },
    { id: "mail", label: "E-Mail-Kontaktverlauf (IMAP)", panel: "contactHistory", view: "mail", feature: "crm", scope: technical, keywords: "Import E-Mail Mailbox Abruf" },
    { id: "telephony", label: "FreePBX / Asterisk", panel: "contactHistory", view: "telephony", feature: "crm", scope: technical, keywords: "Telefonie Anrufe Webhook" },
    { id: "ai", label: "KI & Anbieter", panel: "ai", feature: "work-preparation", scope: technical, keywords: "AI Ollama Modell Zugangsdaten API-Key" },
    { id: "shop-imports", label: "Shop-Importe & Anbindungen", panel: "shop", view: "imports", feature: "shop", scope: technical, keywords: "DATANORM Firefox Plugin Lieferanten" },
    { id: "postprocessors", label: "CNC-Postprozessoren", panel: "cnc", view: "postprocessors", feature: "work-preparation", scope: technical, keywords: "Maschinenadapter CNC-Schnittstellen Plugins" }
  ] },
  { id: "security", label: "Sicherheit & API-Zugänge", pages: [
    { id: "api-pairings", label: "Online-Kopplungen", panel: "integrationSecurity", view: "pairings", scope: technical, keywords: "Pairing Harness Design Suite Zertifikat Erneuerung" },
    { id: "api-access", label: "Service-Accounts & API-Tokens", panel: "integrationSecurity", view: "access", feature: "service-api", scope: technical, keywords: "Hermes Harness Dienstkonto Schlüssel Rotation" },
    { id: "api-profiles", label: "Berechtigungsprofile", panel: "integrationSecurity", view: "profiles", feature: "service-api", scope: technical, keywords: "Rollen Scopes effektive Rechte" },
    { id: "api-delegations", label: "Benutzerdelegationen", panel: "integrationSecurity", view: "delegations", feature: "service-api", scope: technical, keywords: "Identität Aussteller Benutzerbindung" },
    { id: "api-privacy", label: "Datenschutz & Datenklassen", panel: "integrationSecurity", view: "privacy", feature: "service-api", scope: technical, keywords: "Local Only Export personenbezogen" },
    { id: "api-approvals", label: "Aktionsfreigaben", panel: "integrationSecurity", view: "approvals", feature: "service-api", scope: technical, keywords: "Entwurf Antrag Bestätigung Chef" },
    { id: "api-audit", label: "Zugriffsprotokoll", panel: "integrationSecurity", view: "audit", feature: "service-api", scope: technical, keywords: "Audit Lauf Run Zugriff" }
  ] },
  { id: "system", label: "System & Erweitert", pages: [
    { id: "license", label: "Lizenz & Module", panel: "programSettings", scope: system, keywords: "Programmstatus Lizenz aktivieren Features" },
    { id: "files-backups", label: "Dateiverwaltung & Backups", panel: "storage", feature: "work-preparation", scope: system, keywords: "Garage Dateien Storage Datenbank Vollbackup Restore wiederherstellen löschen" },
    { id: "reset", label: "Neueinrichtung & Reset", panel: "reset", scope: system, keywords: "Onboarding zurücksetzen" }
  ] }
];

const legacyPages = {
  users: "users", cache: "offline", storage: "files-backups", project: "cabinet", cnc: "machining",
  programSettings: "license", estimation: "estimation", hourlyRates: "hourly-rates", ai: "ai",
  company: "branding", management: "management", documents: "paperless", contactHistory: "mail",
  shop: "shop", reset: "reset"
};

const legacyViews = {
  userInterface: { home: "dashboard", general: "appearance", measurement: "measurement", keybindings: "keyboard", workspace: "workspace" },
  project: { standard: "cabinet", presets: "cabinet-presets", functions: "function-presets" },
  cnc: { machining: "machining", postprocessors: "postprocessors", eticket: "labels" },
  documents: { paperless: "paperless", templates: "document-templates" },
  contactHistory: { mail: "mail", telephony: "telephony", freepbx: "telephony" },
  shop: { imports: "shop-imports" }
};

export function allowedSettings(user) {
  return SETTINGS_SECTIONS.map(group => ({
    ...group,
    pages: group.pages.filter(page => (group.id === "personal" || user?.role === "admin")
      && (!page.feature || user?.features?.includes(page.feature))
      && (!page.excludedFeature || !user?.features?.includes(page.excludedFeature)))
  })).filter(group => group.pages.length);
}

export function resolveSettingsPage(params, user, groups = allowedSettings(user)) {
  const section = params.get("section") ?? "userInterface";
  const tab = params.get("tab");
  const key = section === "advanced" ? tab ?? "estimation" : section;
  const inner = section === "userInterface" ? params.get("uitab") : section === "advanced" ? params.get("uitab") : tab;
  const fallback = user?.role === "admin" ? "appearance" : "dashboard";
  let requested = params.get("setting") ?? (legacyViews[key]?.[inner] || legacyPages[key] || fallback);
  if (requested === "hourly-rates" && user?.features?.includes("business-management")) requested = "management-rates";
  const pages = groups.flatMap(group => group.pages);
  return pages.find(page => page.id === requested) ?? pages.find(page => page.id === fallback);
}

export const settingsPath = id => `/CompanySettings?setting=${encodeURIComponent(id)}`;

const normalize = value => value.toLocaleLowerCase("de").normalize("NFD").replace(/\p{Diacritic}/gu, "");
export function searchSettings(groups, query) {
  const words = normalize(query).trim().split(/\s+/).filter(Boolean);
  return groups.flatMap(group => group.pages.filter(page => {
    const searchable = normalize(`${group.label} ${page.label} ${page.keywords ?? ""}`);
    return words.every(word => searchable.includes(word));
  }).map(page => ({ ...page, category: group.label })));
}
