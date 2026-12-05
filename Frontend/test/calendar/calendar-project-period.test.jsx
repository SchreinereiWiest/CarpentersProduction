import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  loadCalendarEvents: vi.fn(),
  loadCalendarProjects: vi.fn(),
  saveAssignmentCalendarPeriod: vi.fn(),
  saveCalendarEvent: vi.fn(),
  removeCalendarEvent: vi.fn()
}));

vi.mock("../../src/features/calendar/engine/calendarApi.js", () => api);
vi.mock("../../src/shared/components/sideBar.jsx", () => ({ default: () => <div /> }));
vi.mock("../../src/app/providers/AuthContext.js", () => ({ useAuth: () => ({ user: { role: "admin" } }) }));

import CalendarPage from "../../src/features/calendar/CalendarPage.jsx";

describe("Projektzeitraum im Kalender", () => {
  beforeEach(() => {
    api.loadCalendarEvents.mockResolvedValue([]);
    api.loadCalendarProjects.mockResolvedValue([]);
    api.saveAssignmentCalendarPeriod.mockResolvedValue({ id: "event-1" });
  });

  it("marks the first click with the provisional range and saves the second click as the end day", async () => {
    render(<MemoryRouter initialEntries={[{
      pathname: "/Calendar",
      search: "?view=month&date=2026-03-01",
      state: { projectPeriod: {
        assignmentId: "assignment-1",
        projectTitle: "Einbauschrank",
        assigneeName: "Anna Holz",
        preliminaryStart: "2026-03-02",
        preliminaryEnd: "2026-03-10"
      } }
    }]}><Routes><Route path="/Calendar" element={<CalendarPage />} /></Routes></MemoryRouter>);

    expect(await screen.findByText(/Projektzeitraum planen: Einbauschrank/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/02\.03.*Projektzeitraum auswählen/));
    expect(screen.getByText("Start")).toBeInTheDocument();
    expect(screen.getByText("vorl. Ende")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/05\.03.*Projektzeitraum auswählen/));
    await waitFor(() => expect(api.saveAssignmentCalendarPeriod).toHaveBeenCalledWith("assignment-1", {
      startAt: new Date(2026, 2, 2, 0, 0).toISOString(),
      endAt: new Date(2026, 2, 6, 0, 0).toISOString(),
      allDay: true
    }));
  });

  it("übernimmt beim Klick in der Wochenansicht die Stunde in einen Einzeltermin", async () => {
    render(<MemoryRouter initialEntries={["/Calendar?view=week&date=2026-03-02"]}><CalendarPage /></MemoryRouter>);

    fireEvent.click(await screen.findByRole("button", { name: /05\.03.*um 14:00/ }));
    expect(screen.getByLabelText("Startdatum")).toHaveValue("2026-03-05");
    expect(screen.getByLabelText("Startzeit")).toHaveValue("14:00");
    expect(screen.getByLabelText("Endzeit")).toHaveValue("15:00");
    expect(screen.getByRole("checkbox", { name: /Ganztägig/ })).not.toBeChecked();
  });

  it("übernimmt in der Monatsansicht den Tag per Einzelklick und öffnet ihn per Doppelklick", async () => {
    render(<MemoryRouter initialEntries={["/Calendar?view=month&date=2026-03-01"]}><CalendarPage /></MemoryRouter>);

    const firstDay = await screen.findByRole("button", { name: /05\.03.*für neuen Termin/ });
    fireEvent.click(firstDay, { detail: 1 });
    expect(await screen.findByLabelText("Startdatum")).toHaveValue("2026-03-05");

    const nextDay = screen.getByRole("button", { name: /07\.03.*für neuen Termin/ });
    fireEvent.click(nextDay, { detail: 1 });
    fireEvent.click(nextDay, { detail: 2 });
    fireEvent.doubleClick(nextDay, { detail: 2 });
    expect(await screen.findByRole("button", { name: /07\.03.*um 23:00/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /07\.03.*um 23:00/ }));
    expect(screen.getByLabelText("Startdatum")).toHaveValue("2026-03-07");
    expect(screen.getByLabelText("Startzeit")).toHaveValue("23:00");
    expect(screen.getByLabelText("Enddatum")).toHaveValue("2026-03-08");
  });
});
