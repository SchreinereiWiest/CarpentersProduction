import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ensureDemoProject: vi.fn(),
  getProjects: vi.fn(),
  get: vi.fn(),
  user: { role: "admin", features: ["work-preparation"] },
  isDemoProject: vi.fn(project => project?.temporaryPurpose === "guided-tour")
}));

vi.mock("../../src/shared/projects/project-records.js", () => ({ getProjectRecords: mocks.getProjects }));
vi.mock("axios", () => ({ default: { get: mocks.get } }));
vi.mock("../../src/features/guided-help/guidedTourDemoProject.js", () => ({
  ensureGuidedTourDemoProject: mocks.ensureDemoProject,
  isGuidedTourDemoProject: mocks.isDemoProject
}));
vi.mock("../../src/app/providers/AuthContext.js", () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock("../../src/shared/components/sideBar.jsx", () => ({ default: () => <div data-testid="sidebar" /> }));
vi.mock("../../src/features/projects/import/ProjectImportDialog.jsx", () => ({ default: () => null }));

import ProjectOverviewPage from "../../src/features/projects/ProjectOverviewPage.jsx";
import { AssignmentManagementPage, PersonalAssignmentsPage } from "../../src/features/assignments/AssignmentPages.jsx";

describe("Projektübersicht", () => {
  beforeEach(() => {
    mocks.user = { role: "admin", features: ["work-preparation"] };
    mocks.getProjects.mockClear();
    mocks.ensureDemoProject.mockReset();
    mocks.ensureDemoProject.mockResolvedValue({
      id: "tour-project",
      title: "Temporäres Rundgangsprojekt",
      status: "active",
      priority: "normal",
      localOnly: true,
      temporaryPurpose: "guided-tour"
    });
    mocks.isDemoProject.mockClear();
    mocks.get.mockReset();
    mocks.get.mockResolvedValue({ data: { assignments: [], hasMore: false } });
    mocks.getProjects.mockResolvedValue([
      {
        id: "project-1",
        title: "Küche Erdgeschoss",
        customer: { id: "customer-1", firstName: "Anna", lastName: "Muster" },
        commission: { id: "commission-1", title: "Hausausbau Muster", commissionNumber: "K-2026-1" },
        startDate: "2026-11-01T00:00:00.000Z",
        priority: "high",
        status: "active",
        managementStage: { stageId: "production" }
      }
    ]);
  });

  it("bündelt kommissionierte Projekte und öffnet den Kunden ohne das Projekt zu öffnen", async () => {
    render(
      <MemoryRouter initialEntries={["/Projects"]}>
        <Routes>
          <Route path="/Projects" element={<ProjectOverviewPage />} />
          <Route path="/Kontakte/:userid" element={<div>Kundenseite</div>} />
          <Route path="/Projects/:projectId" element={<div>Projektseite</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText("Kommission · Hausausbau Muster")).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader").map(header => header.textContent)).toEqual([
      "Projekt", "Kunde", "Projektstart", "Arbeitsphase", "Projektzustand"
    ]);
    const projectRow = screen.getByRole("row", { name: /Küche Erdgeschoss/ });
    expect(within(projectRow).getAllByRole("cell").slice(-2).map(cell => cell.textContent)).toEqual([
      "Fertigung", "Aktiv"
    ]);
    expect(screen.queryByRole("heading", { name: "Aufträge" })).not.toBeInTheDocument();
    expect(mocks.get.mock.calls.some(([url]) => url.startsWith("/api/work-assignments"))).toBe(false);
    const search = screen.getByRole("searchbox", { name: "Projekte suchen" });
    fireEvent.change(search, { target: { value: "Schreibtisch" } });
    expect(screen.getByText("Keine passenden Projekte gefunden.")).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "K-2026-1" } });
    fireEvent.click(screen.getByRole("link", { name: "Anna Muster" }));
    expect(await screen.findByText("Kundenseite")).toBeInTheDocument();
    expect(screen.queryByText("Projektseite")).not.toBeInTheDocument();
  });

  it("zeigt Backendfehler anstatt einer scheinbar leeren Projektliste", async () => {
    mocks.getProjects.mockRejectedValueOnce(new Error("Backend unavailable"));
    render(
      <MemoryRouter initialEntries={["/Projects"]}>
        <Routes><Route path="/Projects" element={<ProjectOverviewPage />} /></Routes>
      </MemoryRouter>
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Projekte konnten nicht geladen werden");
  });

  it("legt im Einrichtungsrundgang bei leerer Projektliste ein lokales Testprojekt an", async () => {
    mocks.getProjects.mockResolvedValueOnce([]);
    render(
      <MemoryRouter initialEntries={["/Projects?guidedTour=onboarding"]}>
        <Routes>
          <Route path="/Projects" element={<ProjectOverviewPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText("Temporäres Rundgangsprojekt")).toBeInTheDocument();
    expect(screen.getByText("Ohne Kunde (lokal)")).toBeInTheDocument();
    expect(mocks.ensureDemoProject).toHaveBeenCalledTimes(1);
  });

  it("öffnet alte Projekt-Auftragslinks in der Auftragsverwaltung und zeigt den Verlauf", async () => {
    mocks.get.mockImplementation(async url => {
      if (url === "/api/work-assignments/options") return { data: { assignees: [], projects: [] } };
      if (url === "/api/work-assignments/task-1") return { data: { assignment: {
        id: "task-1", title: "Montage vorbereiten", status: "in_progress", assignees: [],
        activities: [
          { id: "event-1", kind: "status", details: { from: "open", to: "in_progress" }, createdAt: "2026-12-05T12:00:00Z" },
          { id: "event-2", kind: "comment", body: "Zufahrt über den Hinterhof.", createdAt: "2026-12-05T12:01:00Z" },
          { id: "event-3", kind: "assignment", details: { addedNames: ["Mara"], removedNames: ["Anna"] }, body: "Schlüssel liegt im Büro.", createdAt: "2026-12-05T12:02:00Z" }
        ]
      } } };
      return { data: { assignments: [], hasMore: false } };
    });

    render(<MemoryRouter initialEntries={["/Projects?auftrag=task-1#auftraege"]}>
      <Routes>
        <Route path="/Projects" element={<ProjectOverviewPage />} />
        <Route path="/Buero/Auftraege" element={<AssignmentManagementPage />} />
      </Routes>
    </MemoryRouter>);

    const dialog = within(await screen.findByRole("dialog", { name: "Montage vorbereiten" }));
    expect(screen.getByRole("heading", { name: "Aufgaben & Zuweisungen" })).toBeInTheDocument();
    expect(mocks.getProjects).not.toHaveBeenCalled();
    const comment = dialog.getByText("Zufahrt über den Hinterhof.").closest("article");
    const handoff = dialog.getByText("Schlüssel liegt im Büro.").closest("article");
    const status = dialog.getByText("Offen → In Arbeit").closest("article");
    expect(within(comment).getByText("Kommentar")).toBeInTheDocument();
    expect(comment).toHaveClass("border-sky-400", "bg-sky-950/75");
    expect(within(handoff).getByText("Zugewiesen an Mara · Übergeben von Anna")).toBeInTheDocument();
    expect(handoff).toHaveClass("border-amber-400", "bg-amber-950/75");
    expect(status).toHaveClass("bg-slate-800/65");
    fireEvent.click(dialog.getByRole("button", { name: "Schließen" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each(["/Projects#auftraege", "/Projects"])("öffnet %s ohne Projektlizenz unter Meine Aufträge", async path => {
    mocks.user = { role: "user", features: [] };
    render(<MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/Projects" element={<ProjectOverviewPage />} />
        <Route path="/Aufgaben" element={<PersonalAssignmentsPage />} />
      </Routes>
    </MemoryRouter>);

    expect(await screen.findByRole("heading", { name: "Meine Aufträge" })).toBeInTheDocument();
    expect(await screen.findByText("Keine passenden Aufträge.")).toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledWith("/api/work-assignments", expect.objectContaining({
      params: expect.objectContaining({ view: "mine" })
    }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(mocks.getProjects).not.toHaveBeenCalled();
  });
});
