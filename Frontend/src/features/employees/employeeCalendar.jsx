import { useState } from "react";
import DayColumn from "./calenderCell.jsx";
import { useDeviceLayout } from "../../shared/workspace/device-layout.js";

function MobileTimeWeek({ data }) {
    const [dayIndex, setDayIndex] = useState(null);
    const selected = data.weekData.find(day => day.day === dayIndex) ??
        data.weekData.find(day => day.date === data.today) ?? data.weekData[0];
    const day = data.days.find(item => item.id === selected?.day);

    return <section className="space-y-3 rounded-xl bg-gray-800 p-3" aria-label="Arbeitszeiten nach Tag">
        <div className="flex items-center justify-between gap-2">
            <button type="button" className="ui-button" onClick={data.previousWeek} aria-label="Vorherige Woche">‹</button>
            <span className="font-semibold">KW {data.getCalendarWeek(data.weekOffset, data.today)}</span>
            <button type="button" className="ui-button" onClick={data.nextWeek} aria-label="Nächste Woche">›</button>
        </div>
        {selected ? <>
            <label className="flex items-center gap-2 text-sm">Arbeitstag
                <select value={selected.day} onChange={event => setDayIndex(Number(event.target.value))}
                    className="min-w-0 flex-1 rounded-lg border border-gray-700 bg-gray-900 p-2">
                    {data.weekData.map(entry => <option key={entry.day} value={entry.day}>
                        {data.days.find(item => item.id === entry.day)?.label} · {entry.date}
                    </option>)}
                </select>
            </label>
            {day && <DayColumn day={day} dayData={selected} data={{ ...data, phone: true }} />}
        </> : <p role="status">Arbeitszeiten werden geladen …</p>}
    </section>;
}



export default function EmployeeCalendar({

    data

}) {
    const phone = useDeviceLayout() === "phone";
    if (phone) return <MobileTimeWeek data={data} />;
    // console.log(data);
    return (

        <div className="
            flex
            flex-col
            rounded-xl
            bg-gray-800
            p-4
            h-full
            overflow-hidden
        ">

            <div data-tour="employee-week-controls" className="flex items-center justify-center gap-4 mb-4">

    {/* Vorherige Woche */}
    <button
        type="button"
        onClick={data.previousWeek}
        className="p-2 rounded-lg hover:bg-gray-700 transition"
    >
        <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="currentColor"
            className="size-6"
        >
            <path
                fillRule="evenodd"
                d="M7.28 7.72a.75.75 0 0 1 0 1.06l-2.47 2.47H21a.75.75 0 0 1 0 1.5H4.81l2.47 2.47a.75.75 0 1 1-1.06 1.06l-3.75-3.75a.75.75 0 0 1 0-1.06l3.75-3.75a.75.75 0 0 1 1.06 0Z"
                clipRule="evenodd"
            />
        </svg>
    </button>

    {/* Kalenderwoche */}
    <div className="min-w-20 text-center text-lg font-semibold">
        KW {data.getCalendarWeek(data.weekOffset, data.today)}
    </div>

    {/* Nächste Woche */}
    <button
        type="button"
        onClick={data.nextWeek}
        className="p-2 rounded-lg hover:bg-gray-700 transition"
    >
        <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="currentColor"
            className="size-6"
        >
            <path
                fillRule="evenodd"
                d="M16.72 7.72a.75.75 0 0 1 1.06 0l3.75 3.75a.75.75 0 0 1 0 1.06l-3.75 3.75a.75.75 0 1 1-1.06-1.06l2.47-2.47H3a.75.75 0 0 1 0-1.5h16.19l-2.47-2.47a.75.75 0 0 1 0-1.06Z"
                clipRule="evenodd"
            />
        </svg>
    </button>

</div>

            <div data-tour="employee-calendar-grid" className="flex-1 overflow-x-auto overflow-y-hidden">
            <div className="grid h-full min-w-[700px] gap-4" style={{ gridTemplateColumns: `repeat(${Math.max(1, data.weekData.length)}, minmax(130px, 1fr))` }}>

                {

                    data.weekData.map(day => (

                        <DayColumn

                            key={day.day}

                            day={data.days?.find(
                                    d => d.id === day.day
                                )}

                            dayData={day}

                            data={data}

                        />

                    ))

                }

            </div>
            </div>

        </div>

    );

}
