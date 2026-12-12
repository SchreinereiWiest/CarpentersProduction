import { canAccessRequiredRole } from "../../app/routing/roleAuthorization.js";

const projectAccess = { feature: "work-preparation" };
const managementAccess = { role: "admin", feature: "business-management" };

export const WORK_AREAS = [
  {
    id: "office", label: "Büro", icon: "office", to: "/Buero",
    items: [
      { id: "management", label: "Management", icon: "management", to: "/Management", ...managementAccess },
      { id: "delegation", label: "Aufgaben & Zuweisungen", icon: "assignments", to: "/Buero/Auftraege", role: "admin" },
      { id: "documents", label: "Dokumente", icon: "documents", to: "/Documents", aliases: ["/Belege"], ...managementAccess },
      { id: "contacts", label: "Kontakte", icon: "contacts", to: "/Kontakte", aliases: ["/Kommissionen"], role: "admin", feature: "crm" }
    ]
  },
  {
    id: "preparation", label: "Arbeitsvorbereitung", icon: "preparation", to: "/Arbeitsvorbereitung",
    items: [
      { id: "projects", label: "Projekte", icon: "projects", to: "/Projects?bereich=av", ...projectAccess },
      { id: "storage", label: "Lager", icon: "storage", to: "/Storage", ...projectAccess },
      { id: "purchasing", label: "Einkauf", icon: "purchasing", to: "/Purchasing", feature: "shop" }
    ]
  },
  {
    id: "production", label: "Fertigung", icon: "production", to: "/Fertigung",
    items: [
      { id: "projects", label: "Projekte", icon: "projects", to: "/Projects?bereich=fertigung&phase=fertigung", ...projectAccess },
      { id: "praxis", label: "Praxis", icon: "praxis", to: "/Fertigung/Praxis", ...projectAccess }
    ]
  }
];

export const GLOBAL_LINKS = [
  { id: "home", label: "Home", icon: "home", to: "/" },
  { id: "calendar", label: "Kalender", icon: "calendar", to: "/Calendar", ...projectAccess },
  { id: "employees", label: "Mitarbeiter", icon: "employees", to: "/Mitarbeiter", ...projectAccess },
  { id: "mine", label: "Meine Aufträge", icon: "assignments", to: "/Aufgaben" }
];

export const SETTINGS_LINKS = [
  { id: "settings", label: "Einstellungen", icon: "settings", to: "/CompanySettings" },
  { id: "profile", label: "Benutzer", icon: "user", to: "/User" }
];

export const canOpenItem = (user, { role = "user", feature }) => Boolean(
  user && canAccessRequiredRole(user.role, role) && (!feature || user.features?.includes(feature))
);

export const getWorkAreas = user => WORK_AREAS.map(area => ({
  ...area, items: area.items.filter(item => canOpenItem(user, item))
})).filter(area => area.items.length > 0);

const basePath = route => route.split(/[?#]/, 1)[0].replace(/\/+$/, "").toLowerCase() || "/";
export const matchesSidebarRoute = (route, target) => {
  const path = basePath(route);
  const base = basePath(target);
  return path === base || (base !== "/" && path.startsWith(`${base}/`));
};

export const matchesSidebarItem = (route, item) =>
  matchesSidebarRoute(route, item.to) || item.aliases?.some(path => matchesSidebarRoute(route, path));

export function resolveWorkArea(areas, route, previous) {
  const projectContext = new URLSearchParams(route.split("?")[1]?.split("#")[0]).get("bereich");
  const home = areas.find(area => matchesSidebarRoute(route, area.to));
  if (home) return home.id;

  const candidates = areas.filter(area => area.items.some(item => matchesSidebarItem(route, item)));
  const preferred = projectContext === "fertigung" ? "production" : projectContext === "av" ? "preparation" : previous;
  return candidates.find(area => area.id === preferred)?.id ?? candidates[0]?.id ??
    areas.find(area => area.id === previous)?.id ?? areas.find(area => area.id === "preparation")?.id ?? areas[0]?.id;
}

