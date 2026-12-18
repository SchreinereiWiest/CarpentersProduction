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

  it("zeigt einen farbigen Titel oder eine Zahl mit chronologischen Farbstreifen im Verhältnis der Terminlängen", () => {
    const later = { id: "later", title: "Fertigung", scope: "production", type: "manufacturing",
      startAt: new Date(2026, 11, 16, 12).toISOString(), endAt: new Date(2026, 11, 16, 15).toISOString() };
    const earlier = { id: "earlier", title: "Aufmaß", scope: "production", type: "measurement",
      startAt: new Date(2026, 11, 16, 8).toISOString(), endAt: new Date(2026, 11, 16, 9).toISOString() };

    render(<MobileCalendarViews date={start} view="month" events={[later, event, earlier]} />);
    const single = screen.getByRole("button", { name: /Samstag, 12. Dezember 2026, 1 Termin, Montage/ });
    expect(within(single).getByText("Montage").style.getPropertyValue("--calendar-event-color")).toBe("#ec4899");
    expect(single.firstElementChild.firstElementChild).toHaveStyle({ backgroundColor: "rgba(236, 72, 153, 0.2)" });

    const multiple = screen.getByRole("button", { name: /Mittwoch, 16. Dezember 2026, 2 Termine$/ });
    expect(within(multiple).getByText("2")).toBeInTheDocument();
    expect(within(multiple).queryByText("Aufmaß")).not.toBeInTheDocument();
    const [first, second] = multiple.firstElementChild.children;
    expect(first).toHaveStyle({ height: "25%", backgroundColor: "rgba(56, 189, 248, 0.4)" });
    expect(second).toHaveStyle({ height: "75%", backgroundColor: "rgba(245, 158, 11, 0.4)" });
  });
});
