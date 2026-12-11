import { useMemo, useState } from "react";
import { calculateHourlyRates, resolveMachineAllocation } from "@Engine/management/calculation/hourlyRates.mjs";
import { useManagement } from "../hooks/useManagement.js";
import RateTimeImport from "./RateTimeImport.jsx";

const inputClass = "w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-right text-white outline-none focus:border-blue-500";
const money = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const decimal = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
const overheadDefaults = [
  ["space-energy", "Raumkosten und Energie"],
  ["administration", "Verwaltung und Vertrieb"],
  ["insurance", "Versicherungen und Beiträge"],
  ["vehicles", "Fahrzeuge und Logistik"],
  ["depreciation", "Abschreibungen"],
  ["financing", "Fremdkapitalzinsen"],
  ["imputed-owner", "Kalkulatorischer Unternehmerlohn"],
  ["imputed-interest", "Kalkulatorische Zinsen"],
  ["imputed-risk", "Kalkulatorisches Wagnis"],
  ["other", "Sonstige Unternehmenskosten"]
].map(([id, label]) => ({ id, label, amount: 0 }));

function createDraft(workTypes, saved) {
  const existing = saved?.activities || [];
  return {
    profitPercent: saved?.profitPercent ?? 10,
    timeAllocation: saved?.timeAllocation,
    overheadCosts: overheadDefaults.map(item => saved?.overheadCosts?.find(entry => entry.id === item.id) || item),
    activities: workTypes.map(type => {
      const value = existing.find(item => item.id === type.id) || {};
      return {
        id: type.id,
        name: type.label,
        productiveHours: value.productiveHours ?? 0,
        personnelCosts: value.personnelCosts ?? 0,
        otherDirectCosts: value.otherDirectCosts ?? 0,
        machineCosts: value.machineCosts ?? 0,
        machineHours: value.machineHours ?? 0,
        machineUsagePercent: value.machineUsagePercent ?? 0,
        machineAllocationMode: value.machineAllocationMode ?? (Number(value.machineHours) > 0 ? "hours" : "percent")
      };
    })
  };
}

export default function HourlyRates() {
  const { workspace, companySettings, year, busy, request } = useManagement();
  const sourceKey = `${year}:${workspace.rateCalculation?.savedAt || "new"}`;
  const [draftState, setDraftState] = useState(() => ({
    key: sourceKey,
    value: createDraft(companySettings.workTypes, workspace.rateCalculation)
  }));
  const draft = draftState.key === sourceKey
    ? draftState.value
    : createDraft(companySettings.workTypes, workspace.rateCalculation);
  const setDraft = updater => setDraftState(current => ({
    key: sourceKey,
    value: updater(current.key === sourceKey ? current.value : draft)
  }));
  const result = useMemo(() => calculateHourlyRates(draft), [draft]);
  const [importOpen, setImportOpen] = useState(false);
  const invalidMachines = result.activities.some(item => item.machineHours > item.productiveHours);
  const complete = result.activities.length > 0 && !invalidMachines
    && result.activities.every(item => item.productiveHours > 0 && (item.machineCosts <= 0 || item.machineHours > 0))
    && result.rates.every(rate => rate.hourlyRate > 0);

  const updateOverhead = (id, amount) => setDraft(current => ({
    ...current,
    overheadCosts: current.overheadCosts.map(item => item.id === id ? { ...item, amount } : item)
  }));
  const updateActivity = (id, field, value, machineAllocationMode) => setDraft(current => ({
    ...current,
    activities: current.activities.map(item => item.id === id
      ? { ...item, [field]: value, ...(machineAllocationMode ? { machineAllocationMode } : {}) }
      : item)
  }));
  const save = () => {
    const { timeAllocation, timeAllocationChanged, ...data } = draft;
    return request("put", "/rates", { ...data, ...(timeAllocationChanged ? { timeAllocation } : {}) },
      `Stundensätze für ${year} gespeichert und mit der Projektkalkulation verbunden.`);
  };
  const applyTimeImport = (rows, timeAllocation) => {
    const byId = new Map(rows.map(row => [row.id, row]));
    setDraft(current => ({
      ...current,
      timeAllocation,
      timeAllocationChanged: true,
      activities: current.activities.map(activity => {
        const row = byId.get(activity.id);
        return row ? { ...activity, productiveHours: row.hours, personnelCosts: row.personnel } : activity;
      })
    }));
    setImportOpen(false);
  };

  return <div data-tour="management-rates" className="space-y-6">
    <div>
      <h1 className="text-2xl font-semibold">Stunden- und Maschinenstundensätze {year}</h1>
      <p className="mt-1 max-w-4xl text-sm text-gray-400">Lineare Vollkostenkalkulation für alle Tätigkeiten aus den Unternehmenseinstellungen. Beträge werden netto und als Jahreswerte erfasst; die fertigen Selbstkostensätze stehen danach automatisch in jeder Projektkalkulation bereit.</p>
    </div>

    <section className="rounded-2xl border border-gray-700 bg-gray-800 p-5">
      <Step number="1" title="Allgemeine Unternehmenskosten" description="Kosten, die nicht direkt einer Tätigkeit zugerechnet werden können. Sie werden transparent nach produktiven Stunden verteilt." />
      <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {draft.overheadCosts.map(item => <label key={item.id} className="rounded-xl bg-gray-900 p-3 text-sm text-gray-400">
          <span className="mb-2 block min-h-5">{item.label}</span>
          <div className="flex items-center gap-2"><input type="number" min="0" step="0.01" value={item.amount} onChange={event => updateOverhead(item.id, event.target.value)} className={inputClass} /><span>€/Jahr</span></div>
        </label>)}
      </div>
      <div className="mt-4 rounded-xl border border-blue-950 bg-blue-950/30 p-4 text-sm text-blue-200">Gemeinkosten gesamt: <strong>{money.format(result.totalOverheadCosts)}</strong>. Kalkulatorischer Unternehmerlohn, kalkulatorische Zinsen und Wagnis sind bewusst einzeln enthalten.</div>
    </section>

    <section className="rounded-2xl border border-gray-700 bg-gray-800 p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <Step number="2" title="Leistungsbereiche und produktive Kapazität" description="Produktive Stunden, Personalkosten und sonstige direkte Kosten bilden die Basis. Die jährlichen Maschinenkosten kommen über die Nutzung je Leistungsbereich hinzu." />
        <button type="button" onClick={() => setImportOpen(true)} className="rounded-lg border border-blue-800 px-4 py-2 text-sm font-medium text-blue-300 hover:bg-blue-950">Daten abgreifen</button>
      </div>
      <div className="mt-5 overflow-x-auto rounded-xl border border-gray-700">
        <table className="w-full min-w-[970px] text-sm">
          <colgroup span={1} /><colgroup span={3} /><colgroup span={3} />
          <thead className="bg-gray-900 text-left text-xs text-gray-300">
            <tr>
              <th scope="col" rowSpan={2} className="px-4 py-3">Leistungsbereich</th>
              <th scope="colgroup" colSpan={3} className="px-3 py-2 text-blue-300">Produktive Kapazität & direkte Kosten</th>
              <th scope="colgroup" colSpan={3} className="border-l border-gray-600 px-3 py-2 text-blue-300">Maschine</th>
            </tr>
            <tr className="border-t border-gray-800">
              <th scope="col" className="px-3 py-2">Produktive h/Jahr</th>
              <th scope="col" className="px-3 py-2">Personalkosten/Jahr</th>
              <th scope="col" className="px-3 py-2">Sonstige direkte Kosten/Jahr</th>
              <th scope="col" className="border-l border-gray-600 px-3 py-2">Maschinenstunden/Jahr</th>
              <th scope="col" className="px-3 py-2">Maschinenkosten/Jahr</th>
              <th scope="col" className="px-3 py-2">Maschinenanteil</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-700">
            {draft.activities.map(item => {
              const { machineHours, machineUsagePercent } = resolveMachineAllocation(item);
              const editPercent = item.machineAllocationMode === "percent";
              return <tr key={item.id}>
                <th scope="row" className="px-4 py-3 text-left font-semibold">{item.name}</th>
                <NumberCell label={`Produktive Stunden · ${item.name}`} value={item.productiveHours} suffix="h" onChange={value => updateActivity(item.id, "productiveHours", value)} />
                <NumberCell label={`Personalkosten · ${item.name}`} value={item.personnelCosts} suffix="€" onChange={value => updateActivity(item.id, "personnelCosts", value)} />
                <NumberCell label={`Sonstige direkte Kosten · ${item.name}`} value={item.otherDirectCosts} suffix="€" onChange={value => updateActivity(item.id, "otherDirectCosts", value)} />
                <NumberCell label={`Maschinenstunden · ${item.name}`} className="border-l border-gray-600" value={editPercent ? roundForInput(machineHours) : item.machineHours} suffix="h"
                  invalid={machineHours > Number(item.productiveHours)} onChange={value => updateActivity(item.id, "machineHours", value, "hours")} />
                <NumberCell label={`Maschinenkosten · ${item.name}`} value={item.machineCosts} suffix="€" onChange={value => updateActivity(item.id, "machineCosts", value)} />
                <NumberCell label={`Maschinenanteil · ${item.name}`} value={editPercent ? item.machineUsagePercent : roundForInput(machineUsagePercent)} suffix="%" max={100}
                  invalid={machineUsagePercent > 100} onChange={value => updateActivity(item.id, "machineUsagePercent", value, "percent")} />
              </tr>;
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-sm text-gray-400">Maschinenstunden und Maschinenanteil berechnen sich gegenseitig. Wenn sich die produktiven Stunden ändern, bleibt die zuletzt bearbeitete Maschineneingabe maßgeblich.</p>
      {invalidMachines && <p role="status" className="mt-2 text-sm text-amber-300">Maschinenstunden dürfen die produktiven Stunden des Leistungsbereichs nicht überschreiten.</p>}
    </section>

    <section className="rounded-2xl border border-gray-700 bg-gray-800 p-5">
      <Step number="3" title="Ergebnis und Projektübernahme" description="Selbstkosten decken direkte Kosten, Gemeinkosten und den typischen Maschinenanteil. Der Verkaufssatz ergänzt den Gewinn-/Sicherheitsaufschlag." />
      <div className="mt-5 flex max-w-sm items-end gap-3">
        <label className="text-sm text-gray-400"><span className="mb-1.5 block">Gewinn-/Sicherheitsaufschlag</span><div className="flex items-center gap-2"><input type="number" min="0" step="0.1" value={draft.profitPercent} onChange={event => setDraft(current => ({ ...current, profitPercent: event.target.value }))} className={inputClass} /><span>%</span></div></label>
      </div>
      <div className="mt-5 overflow-x-auto rounded-xl border border-gray-700">
        <table className="min-w-[900px] w-full text-sm">
          <thead className="bg-gray-900 text-left text-xs uppercase tracking-wider text-gray-500"><tr><th className="px-4 py-3">Tätigkeit</th><th className="px-4 py-3 text-right">Gemeinkostenanteil</th><th className="px-4 py-3 text-right">Basis / h</th><th className="px-4 py-3 text-right">Maschine / produktive h</th><th className="px-4 py-3 text-right">Selbstkosten / h</th><th className="px-4 py-3 text-right">Verkauf / h</th></tr></thead>
          <tbody className="divide-y divide-gray-700">
            {result.rates.map(rate => <tr key={rate.id}><td className="px-4 py-3 font-medium">{rate.name}</td><td className="px-4 py-3 text-right text-gray-400">{money.format(rate.allocatedOverhead)} ({decimal.format(rate.allocationPercent)} %)</td><td className="px-4 py-3 text-right">{money.format(rate.baseHourlyRate)}</td><td className="px-4 py-3 text-right">{money.format(rate.machineCostPerProductiveHour)}<span className="block text-xs text-gray-400">{money.format(rate.machineHourlyRate)} / Maschinen-h</span></td><td className="px-4 py-3 text-right font-semibold text-blue-300">{money.format(rate.hourlyRate)}</td><td className="px-4 py-3 text-right font-semibold text-green-300">{money.format(rate.sellingRate)}</td></tr>)}
          </tbody>
        </table>
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-xl bg-gray-900 p-4">
        <div><p className="text-sm text-gray-500">Gewichteter Vollstundensatz</p><p className="mt-1 text-2xl font-semibold text-blue-300">{money.format(result.fullHourlyRate)} / h</p></div>
        <button type="button" disabled={busy || !complete} onClick={save} className="rounded-lg bg-blue-600 px-5 py-3 font-semibold hover:bg-blue-500 disabled:opacity-50">Sätze speichern und in Projekte übernehmen</button>
      </div>
      {!complete && <p className="mt-3 text-right text-xs text-amber-300">Zum Speichern benötigt jede Tätigkeit produktive Stunden und einen positiven Selbstkostensatz; Maschinenkosten benötigen Maschinenstunden.</p>}
      {workspace.rateCalculation?.savedAt && <p className="mt-3 text-right text-xs text-gray-500">Zuletzt gespeichert: {new Date(workspace.rateCalculation.savedAt).toLocaleString("de-DE")}</p>}
    </section>

    {importOpen && <RateTimeImport year={year} workspace={workspace} activities={draft.activities} allocation={draft.timeAllocation}
      onClose={() => setImportOpen(false)} onApply={applyTimeImport} />}
  </div>;
}

function Step({ number, title, description }) { return <div className="flex gap-4"><span className="grid size-9 shrink-0 place-items-center rounded-full bg-blue-600 font-semibold">{number}</span><div><h2 className="text-lg font-semibold">{title}</h2><p className="mt-1 max-w-5xl text-sm text-gray-400">{description}</p></div></div>; }
const roundForInput = value => Math.round(value * 100) / 100;

function NumberCell({ label, value, onChange, suffix, max, invalid, className = "" }) {
  return <td className={`px-3 py-3 ${className}`}><div className="flex items-center gap-2">
    <input aria-label={label} aria-invalid={invalid || undefined} type="number" min="0" max={max} step="0.01"
      value={value} onChange={event => onChange(event.target.value)} className={inputClass} />
    <span className="text-gray-400">{suffix}</span>
  </div></td>;
}
