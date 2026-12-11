import { mockNativeDialog } from "../helpers/native-dialog.js";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_COMPANY_SETTINGS } from "../../src/shared/settings/company-settings.js";

const mocks = vi.hoisted(() => ({ request: vi.fn(), get: vi.fn(), post: vi.fn() }));
vi.mock("axios", () => ({ default: Object.assign(mocks.request, { get: mocks.get, post: mocks.post }) }));
vi.mock("../../src/shared/components/sideBar.jsx", () => ({ default: ({ selected }) => <div data-testid="sidebar">{selected}</div> }));
vi.mock("../../src/shared/settings/company-settings.js", async importOriginal => {
  const original = await importOriginal();
  return { ...original, loadCompanySettings: vi.fn(async () => original.DEFAULT_COMPANY_SETTINGS) };
});

import ManagementLayout from "../../src/features/management/layout/managementLayout.jsx";
import ManagementOverview from "../../src/features/management/operating/overview.jsx";
import ManagementBoard from "../../src/features/management/operating/projectBoard.jsx";
import AnnualGoals from "../../src/features/management/operating/annualGoals.jsx";
import HourlyRates from "../../src/features/management/operating/hourlyRates.jsx";
import ProjectTimeline from "../../src/features/management/operating/projectTimeline.jsx";

const year = new Date().getFullYear();
let workspace;
let previousTimeSummary;

function open(path) {
  return render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/Management" element={<ManagementLayout />}>
      <Route index element={<ManagementOverview />} />
      <Route path="Board" element={<ManagementBoard />} />
      <Route path="Timeline" element={<ProjectTimeline />} />
      <Route path="Goals" element={<AnnualGoals />} />
      <Route path="Rates" element={<HourlyRates />} />
    </Route>
  </Routes></MemoryRouter>);
}

beforeEach(() => {
  previousTimeSummary = [];
  workspace = {
    year,
    employees: [
      { id: "employee-1", name: "Anna Holz", role: "user", isActive: true },
      { id: "employee-2", name: "Max Bank", role: "user", isActive: false }
    ],
    projects: [{
      id: "project-1", title: "Einbauschrank", projectNumber: "P-100", status: "active", priority: "normal",
      customer: { companyName: "Muster GmbH" }
    }],
    assignments: [],
    projectStages: [],
    projectSchedules: [],
    employeeProfiles: [],
    timeSummary: [],
    vacationEvents: [],
    goals: [],
    goalYears: [year - 1],
    rateCalculation: null
  };
  mocks.get.mockImplementation(async url => {
    if (url === "/api/management/rates/time-summary") return { data: { timeSummary: previousTimeSummary } };
    if (url === "/api/work-assignments/options") return { data: { assignees: workspace.employees.filter(item => item.isActive), projects: workspace.projects } };
    if (url === "/api/work-assignments") return { data: { assignments: [] } };
    return { data: structuredClone(workspace) };
  });
  mocks.post.mockResolvedValue({ data: { assignment: { id: "task-1" } } });
  mocks.request.mockImplementation(async () => ({ data: { success: true } }));
});

describe("neuer Management-Arbeitsbereich", () => {
  it("zeigt alle registrierten Mitarbeiter und weist einen Auftrag mit Info zu", async () => {
    open("/Management");
    expect(await screen.findByRole("heading", { name: "Aufträge zuweisen" })).toBeInTheDocument();
    expect(screen.getAllByText("Anna Holz").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Max Bank").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "+ Auftrag" }));
    const dialog = within(screen.getByRole("dialog", { name: "Neuer Auftrag" }));
    fireEvent.click(await dialog.findByLabelText("Anna Holz"));
    fireEvent.change(dialog.getByLabelText("Titel"), { target: { value: "Zuschnitt prüfen" } });
    fireEvent.change(dialog.getByLabelText("Projekt (optional)"), { target: { value: "project-1" } });
    fireEvent.change(dialog.getByLabelText("Beschreibung"), { target: { value: "Zuschnitt erledigt" } });
    fireEvent.click(dialog.getByRole("button", { name: "Auftrag erstellen" }));
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith("/api/work-assignments", expect.objectContaining({
      assigneeIds: ["employee-1"], projectId: "project-1", title: "Zuschnitt prüfen", info: "Zuschnitt erledigt", isPrivate: false
    })));
  });

  it("verschiebt Projekte unabhängig vom allgemeinen Projektstatus nach rechts", async () => {
    open("/Management/Board");
    expect(await screen.findByRole("heading", { name: "Projektstatus" })).toBeInTheDocument();
    expect(screen.getByText("Einbauschrank")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Eine Spalte nach rechts" }));
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({
      method: "put",
      url: "/api/management/projects/project-1/stage",
      data: expect.objectContaining({ stageId: DEFAULT_COMPANY_SETTINGS.management.workflowStates[1].id })
    })));
  });

  it("warnt beim Ziehen in Fertigung und erlaubt die Bewegung nach Bestätigung", async () => {
    mockNativeDialog();
    workspace.projects[0].status = "inactive";
    mocks.request.mockImplementation(async ({ data }) => {
      if (!data.confirmWithoutPreflight) {
        throw { response: { data: {
          code: "PREFLIGHT_CONFIRMATION_REQUIRED",
          message: "Für diesen Projektstand wurde noch keine Prüfung abgeschlossen."
        } } };
      }
      workspace.projects[0].status = "active";
      workspace.projectStages = [{ projectId: "project-1", stageId: "production" }];
      return { data: {} };
    });

    open("/Management/Board");
    const project = await screen.findByRole("article");
    const production = screen.getByRole("heading", { name: "Fertigung" }).closest("section");
    fireEvent.dragStart(project);
    fireEvent.drop(production);

    const warning = await screen.findByRole("alertdialog", { name: "Hinweis zur Projektprüfung" });
    expect(within(warning).getByText("Für diesen Projektstand wurde noch keine Prüfung abgeschlossen.")).toBeInTheDocument();
    expect(within(warning).getByRole("link", { name: "Prüfprotokoll öffnen" })).toHaveAttribute("href", "/Projects/Preflight/project-1");
    expect(mocks.request).toHaveBeenCalledTimes(1);
    fireEvent.click(within(warning).getByRole("button", { name: "Trotzdem in Fertigung setzen" }));

    expect(await within(production).findByRole("link", { name: "Einbauschrank" })).toBeInTheDocument();
    expect(mocks.request).toHaveBeenLastCalledWith(expect.objectContaining({
      data: { stageId: "production", position: 0, confirmWithoutPreflight: true }
    }));
  });

  it("legt ein Jahresziel mit konfiguriertem Datentyp an", async () => {
    open("/Management/Goals");
    expect(await screen.findByRole("heading", { name: `Jahreszielplanung ${year}` })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Sollwert"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Ziel anlegen" }));
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({
      method: "post",
      url: "/api/management/goals",
      data: expect.objectContaining({ targetValue: "12", typeId: "employees", unit: "Personen" })
    })));
  });

  it("zeigt standardmäßig alle Projekt-Gantts chronologisch in einer Auslastungsübersicht", async () => {
    workspace.projects.push({
      id: "project-2", title: "Empfangstheke", projectNumber: "P-200", status: "active", priority: "normal",
      customer: { companyName: "Beispiel AG" }
    });
    workspace.projectSchedules = [
      {
        projectId: "project-1", plannedStart: "2026-03-10", plannedEnd: "2026-03-20",
        plan: [
          { id: "late", label: "Montage", bars: [{ id: "late-bar", start: "2026-03-18", end: "2026-03-20" }] },
          { id: "early", label: "Aufmaß", bars: [
            { id: "early-bar", start: "2026-03-10", end: "2026-03-11" },
            { id: "overlap-bar", start: "2026-03-11", end: "2026-03-12" }
          ] }
        ]
      },
      {
        projectId: "project-2", plannedStart: "2026-03-01", plannedEnd: "2026-03-08",
        plan: [{ id: "planning", label: "Planung", bars: [{ id: "planning-bar", start: "2026-03-01", end: "2026-03-08" }] }]
      }
    ];
    open("/Management/Timeline");
    expect(await screen.findByRole("heading", { name: "Gesamtübersicht der Projektzeiträume" })).toBeInTheDocument();
    expect(screen.getByText("Planungsdichte")).toBeInTheDocument();
    const earlierProject = screen.getByRole("link", { name: "P-200 · Empfangstheke" });
    const laterProject = screen.getByRole("link", { name: "P-100 · Einbauschrank" });
    expect(earlierProject.compareDocumentPosition(laterProject) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const earlyStep = screen.getByText("Aufmaß");
    const lateStep = screen.getByText("Montage");
    expect(earlyStep.compareDocumentPosition(lateStep) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("Aufmaß · Spur 2")).toBeInTheDocument();
    expect(screen.queryByLabelText("Neue Planzeile")).not.toBeInTheDocument();
  });

  it("plant einen vorläufigen Projektzeitraum in der Roadmap", async () => {
    open("/Management/Timeline");
    expect(await screen.findByRole("heading", { name: "Interaktive Projektzeitplanung" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Einzelprojekt bearbeiten" }));
    fireEvent.change(screen.getByLabelText("Neue Planzeile"), { target: { value: "Aufmaß" } });
    fireEvent.click(screen.getByRole("button", { name: "Zeile hinzufügen" }));
    const start = new Date();
    const end = new Date(start);
    end.setDate(end.getDate() + 4);
    const format = value => value.toLocaleDateString("en-CA");
    fireEvent.click(screen.getByLabelText(`Aufmaß ${format(start)}`));
    fireEvent.click(screen.getByLabelText(`Aufmaß ${format(end)}`));
    fireEvent.click(screen.getByRole("button", { name: "Projektplanung speichern" }));
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({
      method: "put",
      url: "/api/management/projects/project-1/schedule",
      data: { rows: [expect.objectContaining({ label: "Aufmaß", bars: [expect.objectContaining({ start: format(start), end: format(end) })] })] }
    })));
    fireEvent.change(screen.getByLabelText("Kalendertyp"), { target: { value: "planning" } });
    fireEvent.click(screen.getByRole("button", { name: "In Kalender übertragen" }));
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({
      method: "post",
      url: "/api/management/projects/project-1/schedule/calendar",
      data: expect.objectContaining({
        calendarType: "planning",
        rows: [expect.objectContaining({ label: "Aufmaß" })]
      })
    })));
  });

  it("berechnet alle Unternehmenstätigkeiten und speichert die Sätze für Projekte", async () => {
    workspace.rateCalculation = {
      savedAt: "2026-01-01T00:00:00.000Z",
      profitPercent: 10,
      overheadCosts: [],
      activities: DEFAULT_COMPANY_SETTINGS.workTypes.map(item => ({
        id: item.id, name: item.label, productiveHours: 100,
        personnelCosts: 1000, otherDirectCosts: 0,
        machineCosts: 0, machineHours: 0, machineUsagePercent: 0
      }))
    };
    open("/Management/Rates");
    expect(await screen.findByRole("heading", { name: new RegExp(`Stunden- und Maschinenstundensätze ${year}`) })).toBeInTheDocument();
    expect(screen.getAllByText("Zuschnitt").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Montage").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Sätze speichern und in Projekte übernehmen" }));
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({
      method: "put",
      url: "/api/management/rates",
      data: expect.objectContaining({ activities: expect.arrayContaining([expect.objectContaining({ id: "cutting" })]) })
    })));
  });

  it("übernimmt produktive Jahresstunden und anteilige Lohnkosten je Kostenstelle", async () => {
    workspace.timeSummary = [{ userId: "employee-1", workType: "cutting", customWorkType: null, minutes: 750 }];
    workspace.employeeProfiles = [{ userId: "employee-1", year, annualSalary: 60000, vacationDays: 30 }];
    open("/Management/Rates");
    expect(await screen.findByRole("heading", { name: new RegExp("Stunden- und Maschinenstundensätze") })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Daten abgreifen" }));
    const dialog = within(screen.getByRole("dialog", { name: "Jahresdaten aus Zeiterfassung und Löhnen übernehmen" }));
    expect(dialog.getByText(`Planungsjahr ${year} · Verteilungsvorschlag aus ${year - 1}`)).toBeInTheDocument();
    const header = await dialog.findByRole("rowheader", { name: "Zuschnitt" });
    const row = within(header.closest("tr"));
    expect(row.getByLabelText("Verteilungsschlüssel · Zuschnitt · Anna Holz")).toHaveValue(100);
    expect(row.getByText("12,5 h")).toBeInTheDocument();
    expect(row.getByText("60.000,00 €")).toBeInTheDocument();
    expect(row.getByText("100 %")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Jahressummen übernehmen" }));
    expect(screen.getByLabelText("Produktive Stunden · Zuschnitt")).toHaveValue(12.5);
    expect(screen.getByLabelText("Personalkosten · Zuschnitt")).toHaveValue(60000);
  });

  it("verteilt Jahresstunden und Lohn mit korrigierten Vorjahresschlüsseln und ergänzt fehlende Stunden manuell", async () => {
    previousTimeSummary = [
      { userId: "employee-1", workType: "cutting", minutes: 180 },
      { userId: "employee-1", workType: "assembly", minutes: 60 },
      { userId: "employee-1", workType: "assembly", customWorkType: "Privat", minutes: 600 },
      { userId: "employee-1", workType: "assembly", hasProject: false, minutes: 60 }
    ];
    workspace.timeSummary = [
      { userId: "employee-1", workType: "assembly", hasProject: true, minutes: 480 },
      { userId: "employee-1", workType: "custom", customWorkType: "Projektplanung", hasProject: true, minutes: 60 },
      { userId: "employee-1", workType: "cutting", hasProject: false, minutes: 180 }
    ];
    workspace.employeeProfiles = [
      { userId: "employee-1", annualSalary: 800, year },
      { userId: "employee-2", annualSalary: 400, year }
    ];
    open("/Management/Rates");
    fireEvent.click(await screen.findByRole("button", { name: "Daten abgreifen" }));
    const annaCutting = await screen.findByLabelText("Verteilungsschlüssel · Zuschnitt · Anna Holz");
    const annaAssembly = screen.getByLabelText("Verteilungsschlüssel · Zusammenbau · Anna Holz");
    const maxAssembly = screen.getByLabelText("Verteilungsschlüssel · Zusammenbau · Max Bank");
    expect(mocks.get).toHaveBeenCalledWith("/api/management/rates/time-summary", expect.objectContaining({ params: { year: year - 1 } }));
    expect(annaCutting).toHaveValue(75);
    expect(annaAssembly).toHaveValue(25);
    const annaHours = screen.getByLabelText("Produktive Jahresstunden · Anna Holz");
    expect(annaHours).toHaveValue(9);
    expect(screen.getByText("Aus Mitarbeiterauslastung")).toBeInTheDocument();
    fireEvent.change(annaHours, { target: { value: "8" } });
    expect(maxAssembly).toHaveValue(null);

    fireEvent.change(annaCutting, { target: { value: "50" } });
    expect(screen.getByRole("button", { name: "Jahressummen übernehmen" })).toBeDisabled();
    fireEvent.change(annaAssembly, { target: { value: "50" } });
    fireEvent.change(maxAssembly, { target: { value: "100" } });
    expect(screen.getByRole("button", { name: "Jahressummen übernehmen" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Produktive Jahresstunden · Max Bank"), { target: { value: "2" } });
    const cutting = within(annaCutting.closest("tr"));
    const assembly = within(annaAssembly.closest("tr"));
    expect(cutting.getByText("40 %")).toBeInTheDocument();
    expect(assembly.getByText("60 %")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Jahressummen übernehmen" }));
    expect(screen.getByLabelText("Produktive Stunden · Zuschnitt")).toHaveValue(4);
    expect(screen.getByLabelText("Produktive Stunden · Zusammenbau")).toHaveValue(6);
    expect(screen.getByLabelText("Personalkosten · Zusammenbau")).toHaveValue(800);

    fireEvent.click(screen.getByRole("button", { name: "Daten abgreifen" }));
    expect(await screen.findByLabelText("Verteilungsschlüssel · Zuschnitt · Anna Holz")).toHaveValue(50);
    expect(screen.getByLabelText("Verteilungsschlüssel · Zusammenbau · Max Bank")).toHaveValue(100);
    expect(screen.getByLabelText("Produktive Jahresstunden · Anna Holz")).toHaveValue(8);
  });

  it("synchronisiert Maschinenstunden und Anteil in beide Richtungen und kalkuliert den Zuschlag", async () => {
    workspace.rateCalculation = {
      activities: DEFAULT_COMPANY_SETTINGS.workTypes.map(item => ({
        id: item.id, name: item.label, productiveHours: 100, personnelCosts: 1000, otherDirectCosts: 500,
        machineCosts: item.id === "cutting" ? 1500 : 0, machineHours: 0, machineUsagePercent: 0
      }))
    };
    open("/Management/Rates");
    const machineHours = await screen.findByLabelText("Maschinenstunden · Zuschnitt");
    const machineShare = screen.getByLabelText("Maschinenanteil · Zuschnitt");
    const productive = screen.getByLabelText("Produktive Stunden · Zuschnitt");
    fireEvent.change(machineHours, { target: { value: "25" } });
    expect(machineShare).toHaveValue(25);
    fireEvent.change(productive, { target: { value: "150" } });
    expect(machineHours).toHaveValue(25);
    expect(machineShare).toHaveValue(16.67);
    fireEvent.change(machineHours, { target: { value: "" } });
    expect(machineShare).toHaveValue(0);
    fireEvent.change(machineShare, { target: { value: "50" } });
    expect(machineHours).toHaveValue(75);
    fireEvent.change(productive, { target: { value: "200" } });
    expect(machineHours).toHaveValue(100);
    expect(machineShare).toHaveValue(50);
    const rateRow = within(screen.getByText("15,00 € / Maschinen-h").closest("tr"));
    expect(rateRow.getAllByText("7,50 €")).toHaveLength(2);
    expect(rateRow.getByText("15,00 €")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sätze speichern und in Projekte übernehmen" }));
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({
      method: "put", url: "/api/management/rates",
      data: expect.objectContaining({ activities: expect.arrayContaining([expect.objectContaining({
        id: "cutting", machineAllocationMode: "percent", machineUsagePercent: "50"
      })]) })
    })));
  });
});
