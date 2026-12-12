import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SideBar from "../../src/shared/components/sideBar.jsx";

const mocks = vi.hoisted(() => ({ user: null }));
vi.mock("../../src/app/providers/AuthContext.js", () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock("../../src/app/providers/AppContext.js", () => ({
  useApp: () => ({ SideBarCollapsed: true, setSideBarCollapsed: vi.fn() })
}));

function Screen({ onNavigate }) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return <>
    <SideBar onNavigate={onNavigate} />
    <output>{pathname}{search}</output>
    <button onClick={() => navigate(-1)}>Browser zurück</button>
  </>;
}

const open = (path, onNavigate) => render(
  <MemoryRouter initialEntries={[path]}><Screen onNavigate={onNavigate} /></MemoryRouter>
);
const link = name => screen.getByRole("link", { name, exact: true });

describe("Arbeitsbereichs-Sidebar", () => {
  beforeEach(() => {
    sessionStorage.clear();
    mocks.user = { id: "ada", role: "admin", features: ["work-preparation", "business-management", "crm", "shop"] };
  });

  it("zeigt Büro vor Arbeitsvorbereitung und Fertigung", () => {
    open("/");
    const nav = within(screen.getByRole("navigation", { name: "Sidebar" }));
    const areas = nav.getAllByRole("link").filter(item => item.hasAttribute("aria-expanded"));
    expect(areas).toEqual([link("Büro"), link("Arbeitsvorbereitung"), link("Fertigung")]);
    expect(link("Arbeitsvorbereitung")).toHaveAttribute("aria-expanded", "true");
  });

  it("öffnet nur einen Bereich und lässt ihn auf globalen Seiten aufgeklappt", () => {
    open("/Storage");
    expect(link("Arbeitsvorbereitung")).toHaveAttribute("aria-expanded", "true");
    expect(link("Lager")).toHaveAttribute("aria-current", "page");
    fireEvent.click(link("Büro"));
    expect(screen.getByText("/Buero")).toBeInTheDocument();
    expect(link("Büro")).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("link", { name: "Lager" })).not.toBeInTheDocument();
    fireEvent.click(link("Kalender"));
    expect(link("Kalender")).toHaveAttribute("aria-current", "page");
    expect(link("Büro")).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "Browser zurück" }));
    expect(link("Büro")).toHaveAttribute("aria-current", "page");
  });

  it("behält den Fertigungskontext beim Öffnen eines Projektwerkzeugs", () => {
    const view = open("/Projects?bereich=fertigung&phase=fertigung");
    expect(link("Fertigung")).toHaveAttribute("aria-expanded", "true");
    expect(link("Projekte")).toHaveAttribute("aria-current", "page");
    view.unmount();
    open("/Projects/Cnc/project");
    expect(link("Fertigung")).toHaveAttribute("aria-expanded", "true");
    expect(link("Projekte")).toHaveAttribute("href", "/Projects?bereich=fertigung&phase=fertigung");
  });

  it("markiert Praxis innerhalb der Fertigung bei einem direkten Zuschnittlink", () => {
    open("/Fertigung/Praxis/example?mode=cut");
    expect(link("Fertigung")).toHaveAttribute("aria-expanded", "true");
    expect(link("Praxis")).toHaveAttribute("aria-current", "page");
    expect(link("Praxis")).toHaveAttribute("href", "/Fertigung/Praxis");
  });

  it("leitet über die vorhandene Workspace-Schnittstelle weiter", () => {
    const navigatePane = vi.fn();
    open("/Arbeitsvorbereitung", navigatePane);
    fireEvent.click(link("Einkauf"));
    expect(navigatePane).toHaveBeenCalledWith("/Purchasing");
    expect(screen.getByText("/Arbeitsvorbereitung")).toBeInTheDocument();
  });

  it("respektiert Modul- und Rollengates", () => {
    mocks.user = { id: "ada", role: "user", features: ["shop"] };
    open("/Purchasing");
    const nav = within(screen.getByRole("navigation", { name: "Sidebar" }));
    expect(nav.getByRole("link", { name: "Einkauf" })).toHaveAttribute("aria-current", "page");
    for (const name of ["Fertigung", "Praxis", "Büro", "Lager", "Projekte", "Mitarbeiter"]) {
      expect(nav.queryByRole("link", { name })).not.toBeInTheDocument();
    }
    expect(nav.getByRole("link", { name: "Meine Aufträge" })).toHaveAttribute("href", "/Aufgaben");
  });
});
