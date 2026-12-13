import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import MobileCalendarViews from "../../src/features/calendar/components/MobileCalendarViews.jsx";
import { dateKey, visibleEvents, viewRange } from "../../src/features/calendar/engine/calendar.js";

const start = new Date(2026, 11, 12, 0, 0);
const end = new Date(2026, 11, 15, 0, 0);
const event = {
  id: "event", title: "Montage", allDay: true, isPrivate: true,
  scope: "personal", type: "appointment", startAt: start.toISOString(), endAt: end.toISOString()
};

describe("Mobiler Kalender", () => {
  it("erreicht das Wochenende und öffnet einen mehrtägigen Termin per Einzeltap", () => {
    const selectDate = vi.fn();
    const selectEvent = vi.fn();
    const view = render(<MobileCalendarViews date={start} view="week" events={[event]}
      onSelectDate={selectDate} onSelectEvent={selectEvent} />);
    fireEvent.click(screen.getByRole("button", { name: /Sonntag, 13. Dezember 2026, 1 Termin$/ }));
    expect(dateKey(selectDate.mock.lastCall[0])).toBe("2026-12-13");
    const agenda = within(screen.getByRole("region", { name: "Tagesagenda" }));
    fireEvent.click(agenda.getByRole("button", { name: "Montage, Ganztägig · Privat" }));
    expect(selectEvent).toHaveBeenCalledWith(event);
    expect(dateKey(viewRange("week", start, 7).to)).toBe("2026-12-14");
    expect(dateKey(viewRange("week", start).to)).toBe("2026-12-12");
    view.rerender(<MobileCalendarViews date={end} view="day" events={[event]} />);
    expect(screen.getByText("Keine Termine an diesem Tag.")).toBeInTheDocument();
  });

  it("wendet denselben Typfilter auf Monatszellen und Tagesagenda an", () => {
    const events = visibleEvents([event], { "personal-appointment": false });
    render(<MobileCalendarViews date={start} view="month" events={events} />);
    expect(screen.getByRole("button", { name: /Samstag, 12. Dezember 2026, 0 Termine$/ })).toBeInTheDocument();
    expect(screen.getByText("Keine Termine an diesem Tag.")).toBeInTheDocument();
  });
});
