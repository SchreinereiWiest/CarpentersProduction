import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import WorkTimeEditor from "../../src/features/employees/WorkTimeEditor.jsx";
import { lastBookedEnd } from "../../src/features/employees/work-time-ui.js";

const day = {
    date: "2026-03-19", plan: { enabled: true, start: "07:00", end: "16:00", breaks: [{ start: "09:00", end: "09:15" }] },
    intervals: [{ kind: "break", endAt: "2026-03-19T10:20:00+01:00" }],
    projects: [{ endedAt: "2026-03-19T11:37:28+01:00" }, { endedAt: null }],
    absences: [{ status: "confirmed", allDay: true, endAt: "2026-03-20T00:00:00+01:00" }]
};

function openEditor(editor, onClose = vi.fn()) {
    render(<WorkTimeEditor editor={editor} day={day} userId="employee" projects={[]}
        workTypes={[{ id: "assembly", label: "Montage" }]} onClose={onClose} onSaved={vi.fn()} />);
    return screen.getByRole("dialog");
}

describe("Zeiteintrag erfassen", () => {
    it("bietet Projektzeit zuerst an und übernimmt für jede Art dasselbe zuletzt gebuchte Ende", () => {
        const dialog = openEditor({});
        const kind = within(dialog).getByLabelText("Eintragsart");
        expect(kind).toHaveValue("project");
        expect(within(kind).getAllByRole("option")[0]).toHaveTextContent("Projektzeit");
        expect(within(dialog).getByLabelText("Beginn")).toHaveValue("2026-03-19T11:37");
        fireEvent.change(kind, { target: { value: "work" } });
        expect(within(dialog).getByLabelText("Beginn")).toHaveValue("2026-03-19T11:37");
        fireEvent.change(kind, { target: { value: "absence" } });
        fireEvent.click(within(dialog).getByLabelText("Ganztägig"));
        expect(within(dialog).getByLabelText("Beginn")).toHaveValue("2026-03-19T11:37");
    });

    it("setzt den Pausenbeginn auf das letzte Ende und bricht beim Klick auf den Hintergrund ab", () => {
        const close = vi.fn();
        const dialog = openEditor({ kind: "break" }, close);
        expect(within(dialog).getByLabelText("Beginn")).toHaveValue("2026-03-19T11:37");
        vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({ left: 100, right: 500, top: 50, bottom: 450 });
        fireEvent.pointerDown(dialog, { clientX: 10, clientY: 10 });
        fireEvent.click(dialog, { clientX: 10, clientY: 10 });
        expect(close).toHaveBeenCalledOnce();
    });

    it("verwendet vorhandene Pausen und stundenweise bestätigte Abwesenheiten als Zeitanker", () => {
        const appointment = "2026-03-19T13:12:00+01:00";
        expect(lastBookedEnd({ ...day, projects: [] })).toBe(day.intervals[0].endAt);
        expect(lastBookedEnd({ ...day, absences: [{ status: "confirmed", allDay: false, endAt: appointment }] })).toBe(appointment);
    });
});
