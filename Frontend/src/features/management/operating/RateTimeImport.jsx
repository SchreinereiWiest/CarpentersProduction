import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { calculateRateAllocation, prepareRateAllocation } from "./rateTimeAllocation.js";

const inputClass = "rounded-lg border border-gray-700 bg-gray-950 px-2 py-1.5 text-right text-white outline-none focus:border-blue-500";
const money = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const decimal = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });

export default function RateTimeImport({ year, workspace, activities, allocation, onClose, onApply }) {
  const dialog = useRef(null);
  const [history, setHistory] = useState(null);

  useEffect(() => {
    const element = dialog.current;
    if (element.showModal) element.showModal();
    else element.open = true;
    return () => {
      if (element.close) element.close();
      else element.open = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    axios.get("/api/management/rates/time-summary", {
      params: { year: year - 1 }, signal: controller.signal
    }).then(({ data }) => {
      if (!controller.signal.aborted) setHistory({ timeSummary: data.timeSummary });
    }).catch(() => {
      if (!controller.signal.aborted) setHistory({ failed: true });
    });
    return () => controller.abort();
  }, [year]);

  return <dialog ref={dialog} aria-labelledby="rate-import-heading" onCancel={event => {
    event.preventDefault();
    onClose();
  }} className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-7xl overflow-auto rounded-2xl border border-gray-700 bg-gray-800 p-4 text-white shadow-2xl backdrop:bg-black/75 sm:p-6">
    <header className="flex items-start justify-between gap-4">
      <div>
        <h2 id="rate-import-heading" className="text-xl font-semibold">Jahresdaten aus Zeiterfassung und Löhnen übernehmen</h2>
        <p className="mt-1 text-sm text-gray-400">Planungsjahr {year} · Verteilungsvorschlag aus {year - 1}</p>
      </div>
      <button type="button" aria-label="Dialog schließen" onClick={onClose} className="rounded-lg border border-gray-700 px-3 py-2">✕</button>
    </header>
    {history ? <AllocationForm workspace={workspace} activities={activities} history={history} allocation={allocation} year={year} onClose={onClose} onApply={onApply} />
      : <p className="mt-5 text-sm text-gray-400" role="status">Vorjahresstunden werden geladen …</p>}
  </dialog>;
}

function AllocationForm({ workspace, activities, history, allocation, year, onClose, onApply }) {
  const suggestedEmployees = () => prepareRateAllocation(workspace, activities, history.timeSummary);
  const [employees, setEmployees] = useState(() => {
    const saved = new Map((allocation?.employees || []).map(employee => [employee.userId, employee]));
    return suggestedEmployees().map(employee => {
      const match = saved.get(employee.id);
      if (!match) return employee;
      return {
        ...employee, annualHours: match.annualHours, hoursSource: "saved", saved: true,
        keys: Object.fromEntries(activities.map(({ id }) => [id, match.keys[id] || ""]))
      };
    });
  });
  const [selection, setSelection] = useState(() => allocation
    ? Object.fromEntries(activities.map(({ id }) => [id, allocation.selectedIds.includes(id)]))
    : {});
  const { rows, keyTotals, valid, unallocatedSalary, missingSalary, allocatedEmployees } = calculateRateAllocation(employees, activities, selection);
  const chosen = rows.filter(row => row.selected);
  const changeEmployee = (id, update) =>
    setEmployees(current => current.map(employee => employee.id === id ? update(employee) : employee));

  return <form onSubmit={event => {
    event.preventDefault();
    if (valid && chosen.length) onApply(chosen, {
      employees: allocatedEmployees,
      selectedIds: chosen.map(row => row.id)
    });
  }}>
    <p className="mt-3 text-sm text-gray-300">Verteile die produktiven Jahresstunden und den Jahreslohn jedes Mitarbeiters über seine Kostenstellenschlüssel. Die Mitarbeiterauslastung liefert den Vorschlag für die Jahresstunden. Die Schlüssel eines Mitarbeiters müssen zusammen 100 % ergeben.</p>
    {allocation && <button type="button" className="mt-2 text-sm text-blue-300 underline" onClick={() => {
      setEmployees(suggestedEmployees());
      setSelection({});
    }}>Vorgeschlagene Schlüssel laden</button>}
    {history.failed && <p role="alert" className="mt-3 text-sm text-amber-300">Die Vorjahresstunden konnten nicht geladen werden. Die Schlüssel lassen sich aus den erfassten Stunden des Planungsjahres übernehmen oder manuell eingeben.</p>}
    <div className="mt-4 overflow-x-auto rounded-xl border border-gray-700">
      <table className="w-full min-w-max text-sm">
        <thead className="bg-gray-900 text-left text-xs text-gray-300">
          <tr>
            <th scope="col" className="p-3">Übernehmen</th>
            <th scope="col" className="p-3">Kostenstelle</th>
            {employees.map(employee => <th key={employee.id} scope="col" className="min-w-40 p-3 align-top">
              <span className="block text-sm font-semibold text-white">{employee.name}</span>
              <span className="my-1 block font-normal text-gray-400">Jahreslohn {money.format(employee.annualSalary)}</span>
              <label className="block font-normal">Produktive Jahresstunden
                <input aria-label={`Produktive Jahresstunden · ${employee.name}`} className={`${inputClass} mt-1 block w-28`} type="number" min="0" max="1000000" step="0.01"
                  value={employee.annualHours} onChange={event => {
                    const annualHours = event.target.value;
                    changeEmployee(employee.id, item => ({ ...item, annualHours, hoursSource: "manual" }));
                  }} />
              </label>
              <span className="mt-1 block font-normal text-gray-400">{{
                workforce: "Aus Mitarbeiterauslastung", previous: "Produktive Stunden aus dem Vorjahr",
                saved: "Zuletzt übernommene Stunden", manual: "Manuelle Stunden"
              }[employee.hoursSource]}</span>
              <span className="mt-1 block font-normal text-gray-400">{employee.saved ? "Zuletzt übernommen" : `Schlüsselbasis ${employee.hasPrevious ? year - 1 : employee.hasCurrent ? year : "manuell"}`}</span>
            </th>)}
            <th scope="col" className="p-3 text-right text-blue-300">Produktive h</th>
            <th scope="col" className="p-3 text-right text-blue-300">Personalkosten</th>
            <th scope="col" className="p-3 text-right text-blue-300">Gemeinkostenschlüssel</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-700">{rows.map((row, rowIndex) => <tr key={row.id}>
          <td className="p-3"><input aria-label={`${row.name} übernehmen`} type="checkbox" checked={row.selected}
            onChange={event => {
              const selected = event.target.checked;
              setSelection(current => ({ ...current, [row.id]: selected }));
            }} /></td>
          <th scope="row" className="p-3 text-left font-medium">{row.name}</th>
          {employees.map((employee, employeeIndex) => {
            const recorded = (employee.hasPrevious ? employee.previousMinutes : employee.currentMinutes)[rowIndex];
            const amounts = row.employees[employeeIndex];
            return <td key={employee.id} className="p-3">
              <div className="flex items-center gap-1">
                <input aria-label={`Verteilungsschlüssel · ${row.name} · ${employee.name}`} type="number" min="0" max="100" step="0.01"
                  className={`${inputClass} w-20`} value={employee.keys[row.id]}
                  onChange={event => {
                    const value = event.target.value;
                    changeEmployee(employee.id, item => ({ ...item, keys: { ...item.keys, [row.id]: value } }));
                  }} />
                <span>%</span>
              </div>
              <span className="mt-1 block text-xs text-gray-300">{decimal.format(amounts.hours)} h · {money.format(amounts.personnel)}</span>
              {recorded > 0 && <span className="text-xs text-gray-400">Erfasst {decimal.format(recorded / 60)} h</span>}
            </td>;
          })}
          <td className="p-3 text-right font-semibold text-blue-300">{decimal.format(row.hours)} h</td>
          <td className="p-3 text-right font-semibold text-blue-300">{money.format(row.personnel)}</td>
          <td className="p-3 text-right font-semibold text-blue-300">{decimal.format(row.overheadShare)} %</td>
        </tr>)}</tbody>
        <tfoot className="bg-gray-900">
          <tr>
            <th scope="row" colSpan={2} className="p-3 text-left">Schlüsselsumme</th>
            {employees.map((employee, index) => <td key={employee.id} className={`p-3 ${keyTotals[index] === 100 ? "text-green-300" : "text-gray-300"}`}>{decimal.format(keyTotals[index])} %</td>)}
            <td colSpan={3} />
          </tr>
        </tfoot>
      </table>
    </div>
    <p className="mt-3 text-sm text-gray-400">Der Gemeinkostenschlüssel zeigt den Anteil an allen produktiven Stunden nach der Übernahme. Abgewählte Kostenstellen behalten ihre eingetragenen Stunden und Kosten.</p>
    {!valid && <p className="mt-2 text-sm text-amber-300" role="status">Gib für jede aktive Verteilung produktive Jahresstunden ein und ergänze die Schlüssel auf insgesamt 100 %.</p>}
    {unallocatedSalary > 0 && <p className="mt-2 text-sm text-amber-300">{money.format(unallocatedSalary)} Jahreslohn sind noch ohne gültigen Verteilungsschlüssel.</p>}
    {!!missingSalary.length && <p className="mt-2 text-sm text-amber-300">Für {missingSalary.join(", ")} fehlt der Jahreslohn im Planungsjahr.</p>}
    <footer className="mt-5 flex flex-wrap justify-end gap-3">
      <button type="button" onClick={onClose} className="rounded-lg border border-gray-700 px-4 py-2">Abbrechen</button>
      <button type="submit" disabled={!valid || !chosen.length} className="rounded-lg bg-blue-600 px-4 py-2 font-medium hover:bg-blue-500 disabled:opacity-50">Jahressummen übernehmen</button>
    </footer>
  </form>;
}
