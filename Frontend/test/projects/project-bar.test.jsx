import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProjectBar from "../../src/shared/components/projectBar.jsx";
import { focusNavigation } from "../../src/shared/workspace/keybindings.js";

const auth = vi.hoisted(() => ({ user: null, loading: false }));
vi.mock("../../src/app/providers/AuthContext.js", () => ({ useAuth: () => auth }));

function ProjectScreen() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const selection = { Aufmas: 1, Cabinet: 2, Nesting: 4, Preflight: 12, Cnc: 6 };
  return <>
    <ProjectBar projectId="p1" selected={selection[pathname.split("/")[2]]} />
    <output>{pathname}</output>
    <button type="button" onClick={() => navigate(-1)}>Browser zurück</button>
  </>;
}

describe("Projektnavigation", () => {
  beforeEach(() => {
    auth.user = { role: "user", features: ["shop", "calculation", "work-preparation"] };
  });

  it("wechselt mit je einem Linkklick von Aufmaß über Cabinet und Nesting zum Prüfprotokoll", () => {
    render(<MemoryRouter initialEntries={["/Projects/Aufmas/p1"]}><ProjectScreen /></MemoryRouter>);
    const nav = within(screen.getByRole("navigation", { name: "Projektnavigation" }));
    expect(nav.getAllByRole("link")).toHaveLength(13);
    expect(nav.getAllByRole("group").map(group => group.getAttribute("aria-label"))).toEqual([
      "Projekt", "Planung", "Fertigung", "Organisation"
    ]);
    const production = within(nav.getByRole("group", { name: "Fertigung" }));
    expect(production.getByRole("link", { name: "Prüfprotokoll" })).toHaveAttribute("href", "/Projects/Preflight/p1");
    for (const [label, path] of [["Schrankkonfigurator", "Cabinet"], ["Nesting", "Nesting"], ["Prüfprotokoll", "Preflight"], ["CNC", "Cnc"]]) {
      const link = nav.getByRole("link", { name: label });
      fireEvent.click(link);
      expect(screen.getByText(`/Projects/${path}/p1`)).toBeInTheDocument();
      expect(link).toHaveAttribute("aria-current", "page");
      expect(link).toHaveAttribute("title", label);
    }
    fireEvent.click(screen.getByRole("button", { name: "Browser zurück" }));
    expect(screen.getByText("/Projects/Preflight/p1")).toBeInTheDocument();
    focusNavigation("project-bar");
    expect(nav.getByRole("link", { name: "Prüfprotokoll" })).toHaveFocus();
  });

  it("übergibt einen Direktlink ans Arbeitsfeld und behält die beiden Feature-Gates bei", () => {
    auth.user.features = ["work-preparation"];
    const onNavigate = vi.fn();
    render(<MemoryRouter><ProjectBar projectId="p1" onNavigate={onNavigate} /></MemoryRouter>);
    const nav = within(screen.getByRole("navigation", { name: "Projektnavigation" }));
    expect(nav.getAllByRole("link")).toHaveLength(11);
    fireEvent.click(nav.getByRole("link", { name: "Stückliste" }));
    expect(onNavigate).toHaveBeenCalledWith("/Projects/List/p1");
  });
});
