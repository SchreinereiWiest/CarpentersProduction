import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ post: vi.fn(), patch: vi.fn() }));
vi.mock("axios", () => ({ default: mocks }));

import EditTimeModal from "../../src/features/employees/editTimeModal.jsx";
import { saveEditedSlot } from "../../src/features/employees/calendar/saveCalendar.js";
import { CUSTOM_WORK_TYPE_ID } from "../../src/shared/settings/company-settings.js";

const block = { id: 0, start: "07:00", end: "12:00", duration: 300 };
const slot = {
  id: "free-slot",
  position: { day: 0, block: 0 },
  free: true,
  date: "2026-03-02",
  start: 0,
  duration: 300
};

describe("Projektfreie Arbeitszeit", () => {
  it("verbucht eine eigene Tätigkeit bei leerem Projektfeld", async () => {
    mocks.post.mockResolvedValue({ data: { id: "time-1" } });
    const calendar = {
      user: { id: "employee-1" },
      weekData: [{ day: 0, date: slot.date, blocks: [{ ...block, id: "block-0-0", slots: [slot] }] }],
      setWeekData: vi.fn(),
      setEditModalOpen: vi.fn(),
      setEditingSlot: vi.fn(),
      saveWeek: vi.fn()
    };

    render(<EditTimeModal
      open
      slot={slot}
      blocks={[block]}
      workTypes={[]}
      projects={[]}
      onSave={saveEditedSlot}
      onClose={vi.fn()}
      onDelete={vi.fn()}
      mode="new"
      Cal={calendar}
    />);

    expect(screen.getByLabelText("Projekt")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Tätigkeit"), { target: { value: CUSTOM_WORK_TYPE_ID } });
    fireEvent.change(screen.getByLabelText("Eigene Bezeichnung"), { target: { value: "Werkstattpflege" } });
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));

    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith("/api/time/new", expect.objectContaining({
      projectId: null, userId: "employee-1", workType: CUSTOM_WORK_TYPE_ID, customWorkType: "Werkstattpflege", duration: 300
    })));
    const savedSlot = calendar.saveWeek.mock.calls[0][0][0].blocks[0].slots[0];
    expect(savedSlot).toMatchObject({ projectId: null, customWorkType: "Werkstattpflege", timeEntryId: "time-1" });
  });
});
