import {
    addDays, calendarDays, dateKey, dayEventShares, eventOverlapsDay,
    monthGridStart, startOfWorkWeek, timeKey, typeDefinition
} from "../engine/calendar.js";

const longDate = new Intl.DateTimeFormat("de-DE", { dateStyle: "full" });
const weekdays = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

function eventTime(event, day) {
    if (event.allDay) return "Ganztägig";
    const start = dateKey(event.startAt) === dateKey(day) ? timeKey(event.startAt) : "00:00";
    const end = dateKey(event.endAt) === dateKey(day) ? timeKey(event.endAt) : "24:00";
    return `${start}–${end}`;
}

export default function MobileCalendarViews({
    date, view, events, onSelectDate, onSelectEvent, periodSelection, onSelectPeriodDay
}) {
    const month = view === "month";
    const days = month ? calendarDays(monthGridStart(date), 42) : calendarDays(startOfWorkWeek(date), 7);
    const selected = dateKey(date);
    const today = dateKey(new Date());
    const agenda = events.filter(event => eventOverlapsDay(event, date))
        .sort((a, b) => Number(Boolean(b.allDay)) - Number(Boolean(a.allDay)) || a.startAt.localeCompare(b.startAt));

    return <div className="space-y-3">
        {view !== "day" && <div className="rounded-xl border border-gray-700 bg-gray-800">
            <div className="grid grid-cols-7 border-b border-gray-700" aria-hidden="true">
                {weekdays.map(label => <span className="py-1 text-center text-xs text-gray-400" key={label}>{label}</span>)}
            </div>
            <div className="grid grid-cols-7">
                {days.map(day => {
                    const key = dateKey(day);
                    const dayEvents = events.filter(event => eventOverlapsDay(event, day));
                    const count = dayEvents.length;
                    const singleEvent = month && count === 1 ? dayEvents[0] : null;
                    const color = singleEvent ? typeDefinition(singleEvent).color : null;
                    const bands = month && count > 1 ? dayEventShares(dayEvents, day) : [];
                    const inPeriod = periodSelection?.start && key >= dateKey(periodSelection.start) &&
                        key < dateKey(addDays(periodSelection.end ?? periodSelection.start, 1));
                    const marked = onSelectPeriodDay ? Boolean(inPeriod) : key === selected;
                    const selectedStyle = marked
                        ? "bg-[var(--theme-accent-soft)] text-[var(--theme-accent-ink)]"
                        : "hover:bg-[var(--theme-surface-muted)]";
                    return <button key={key} type="button" aria-pressed={marked}
                        aria-current={key === today ? "date" : undefined}
                        aria-label={`${longDate.format(day)}, ${count} ${count === 1 ? "Termin" : "Termine"}${singleEvent ? `, ${singleEvent.title}` : ""}`}
                        title={singleEvent?.title}
                        onClick={() => onSelectPeriodDay ? onSelectPeriodDay(day) : onSelectDate(day)}
                        className={`relative flex min-h-11 min-w-0 flex-col items-center justify-center rounded-md px-0.5 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ui-accent)] ${selectedStyle} ${marked && month && count > 0 ? "ring-1 ring-inset ring-[var(--ui-accent)]" : ""}`}>
                        {month && count > 0 && (
                            <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]">
                                {singleEvent ? <span className="block h-full" style={{ backgroundColor: `${color}33` }} />
                                    : bands.map(({ event, percent }) => <span key={event.id} className="block"
                                        style={{ height: `${percent}%`, backgroundColor: `${typeDefinition(event).color}66` }} />)}
                            </span>
                        )}
                        <span className={`relative ${month && day.getMonth() !== date.getMonth() && !marked ? "text-gray-400" : ""}`}>{day.getDate()}</span>
                        {singleEvent
                            ? <span aria-hidden="true" className="mobile-calendar-event-title relative line-clamp-2 max-w-full text-[10px] font-medium leading-[11px] [overflow-wrap:anywhere]"
                                style={{ "--calendar-event-color": color }}>{singleEvent.title}</span>
                            : count > 0 && <span className="relative text-[10px] leading-none ui-accent-text" aria-hidden="true">{count}</span>}
                    </button>;
                })}
            </div>
        </div>}
        {!onSelectPeriodDay && <section aria-label="Tagesagenda">
            <h2 className="mb-2 px-2 text-sm font-semibold">{longDate.format(date)}</h2>
            {agenda.length ? <ul className="divide-y divide-gray-700 rounded-xl border border-gray-700 bg-gray-800">
                {agenda.map(event => {
                    const details = [eventTime(event, date), event.project?.title, event.isPrivate && "Privat"].filter(Boolean).join(" · ");
                    return <li key={event.id}>
                    <button type="button" onClick={() => onSelectEvent(event)} aria-label={`${event.title}, ${details}`}
                        className="flex min-h-12 w-full items-start gap-3 px-3 py-2 text-left hover:bg-[var(--theme-surface-muted)]">
                        <span aria-hidden="true" className="mt-1.5 size-2 shrink-0 rounded-full" style={{ backgroundColor: typeDefinition(event).color }} />
                        <span className="min-w-0">
                            <span className="block break-words font-medium">{event.title}</span>
                            <span className="block break-words text-sm text-gray-400">
                                {details}
                            </span>
                        </span>
                    </button>
                </li>;
                })}
            </ul> : <p className="rounded-xl border border-dashed border-gray-700 p-3 text-sm text-gray-400">Keine Termine an diesem Tag.</p>}
        </section>}
    </div>;
}
