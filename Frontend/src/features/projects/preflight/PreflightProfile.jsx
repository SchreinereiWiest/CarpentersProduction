import { panelClass, primaryClass, secondaryClass } from "./preflight-ui.js";

const inputClass = "w-full rounded-md border border-gray-600 bg-gray-900 px-3 py-2 text-sm text-gray-100";
const sides = { left: "links", right: "rechts", top: "oben", bottom: "unten" };
const edges = { ELID: "links", ERID: "rechts", ETID: "oben", EBID: "unten" };
const roles = { corpus: "Korpus", front: "Front", back: "Rückwand", drawer: "Schubkasten", free: "Freie Bauteile" };
const optional = { frontGaps: "Außen- und Zwischenfugen", workspace: "Frontlinien in gemeinsamer Ansicht", edges: "Kanten" };


function Field({ label, children }) {
  return <label className="block space-y-1 text-sm text-gray-300"><span>{label}</span>{children}</label>;
}

function Millimeters({ label, value, onChange, required = false, min = 0, max = 5000 }) {
  return <Field label={label}>
    <input className={inputClass} type="number" step="any" min={min} max={max} required={required}
      value={value ?? ""} onChange={event => onChange(event.target.value)} />
  </Field>;
}

function MaterialSelect({ label, value, onChange, materials, required, isEdge = false }) {
  return <Field label={label}>
    <select className={inputClass} required={required} value={value ?? (isEdge && value === null ? "none" : "")}
      onChange={event => onChange(event.target.value)}>
      <option value="">{required ? "Material wählen" : "Aus Konstruktion übernehmen"}</option>
      {isEdge && <option value="none">Ohne Kante</option>}
      {value && value !== "none" && !materials.some(material => material.id === value) && <option value={value}>Gelöschtes Material ({value})</option>}
      {materials.map(material => <option key={material.id} value={material.id}>{material.name}{material.materialNumber && ` · ${material.materialNumber}`}</option>)}
    </select>
  </Field>;
}

function MaterialSettings({ value, onChange, materials, required = false }) {
  return <>
    <div className="grid gap-3 sm:grid-cols-2">
      <MaterialSelect label="Sollmaterial" materials={materials} required={required} value={value.materialId}
        onChange={materialId => onChange({ ...value, materialId })} />
      <Millimeters label="Sollstärke (mm)" min={0.001} value={value.thickness} onChange={thickness => onChange({ ...value, thickness })} />
    </div>
    <details className="mt-2 text-sm text-gray-300">
      <summary className="cursor-pointer">Kantenvorgaben</summary>
      <div className="mt-2 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Object.entries(edges).map(([field, label]) => <MaterialSelect key={field} label={`Kante ${label}`} isEdge
          materials={materials} value={value.edges?.[field]} onChange={edge => onChange({ ...value, edges: { ...value.edges, [field]: edge } })} />)}
      </div>
    </details>
  </>;
}

export default function PreflightProfile({ draft, onChange, materials, onSave, onCancel, busy, saved }) {
  const updateException = (index, value) => onChange({
    ...draft, exceptions: draft.exceptions.map((item, current) => current === index ? value : item)
  });
  return <form className={panelClass} onSubmit={onSave}>
    <h2 className="text-lg font-semibold">1. Soll-Profil</h2>
    <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <Millimeters label="Zwischenfuge (mm)" value={draft.innerGap} required onChange={innerGap => onChange({ ...draft, innerGap })} />
      <Millimeters label="Maßtoleranz (mm)" max={10} value={draft.tolerance} required onChange={tolerance => onChange({ ...draft, tolerance })} />
      {Object.entries(sides).map(([side, label]) => <Millimeters key={side} label={`Außenfuge ${label} (mm)`} min={-100}
        value={draft.outerGaps[side]} required onChange={gap => onChange({ ...draft, outerGaps: { ...draft.outerGaps, [side]: gap } })} />)}
    </div>
    <p className="mt-2 text-sm text-gray-400">Negative Außenfugen geben einen Überstand an.</p>
    <div className="mt-5 grid gap-3 lg:grid-cols-2">
      {Object.entries(roles).map(([role, label]) => <fieldset key={role} className="min-w-0 rounded-lg border border-gray-700 px-3 pb-3">
        <legend className="px-1 text-sm font-medium">{label}</legend>
        <MaterialSettings required={role === "corpus" || role === "front"} materials={materials}
          value={draft.materials[role] ?? {}} onChange={value => onChange({ ...draft, materials: { ...draft.materials, [role]: value } })} />
      </fieldset>)}
    </div>
    <fieldset className="mt-5">
      <legend className="text-sm font-medium">Optionale Prüfgruppen</legend>
      <div className="mt-2 flex flex-wrap gap-4 text-sm">
        {Object.entries(optional).map(([rule, label]) => <label key={rule} className="flex items-center gap-2">
          <input type="checkbox" checked={!draft.disabled.includes(rule)} onChange={event => onChange({
            ...draft, disabled: event.target.checked ? draft.disabled.filter(item => item !== rule) : [...draft.disabled, rule]
          })} />{label}
        </label>)}
      </div>
    </fieldset>
    <div className="mt-5 space-y-3">
      <h3 className="text-sm font-medium">Begründete Ausnahmen</h3>
      {draft.exceptions.map((exception, index) => <fieldset key={index} className="space-y-3 rounded-lg border border-gray-700 p-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Objekt">
            <select className={inputClass} value={exception.scope} onChange={event => updateException(index, { ...exception, scope: event.target.value })}>
              <option value="cabinet">Korpus</option><option value="front">Front</option><option value="part">Bauteil</option>
            </select>
          </Field>
          <Field label={exception.scope === "part" ? "PID" : exception.scope === "front" ? "Front-ID" : "Korpus-ID"}>
            <input className={inputClass} required maxLength={200} value={exception.id} onChange={event => updateException(index, { ...exception, id: event.target.value })} />
          </Field>
        </div>
        <Field label="Begründung"><input className={inputClass} required maxLength={500}
          value={exception.reason} onChange={event => updateException(index, { ...exception, reason: event.target.value })} /></Field>
        <MaterialSettings value={exception} materials={materials} onChange={value => updateException(index, value)} />
        {exception.scope !== "part" && <div className="grid gap-3 sm:grid-cols-3">
          <Millimeters label="Zwischenfuge (mm)" value={exception.innerGap} onChange={innerGap => updateException(index, { ...exception, innerGap })} />
          {Object.entries(sides).map(([side, label]) => <Millimeters key={side} label={`Außenfuge ${label} (mm)`} min={-100}
            value={exception.outerGaps?.[side]} onChange={gap => updateException(index, { ...exception, outerGaps: { ...exception.outerGaps, [side]: gap } })} />)}
        </div>}
        <button type="button" className={secondaryClass}
          onClick={() => onChange({ ...draft, exceptions: draft.exceptions.filter((_, current) => index !== current) })}>Ausnahme entfernen</button>
      </fieldset>)}
      <button type="button" className={secondaryClass} onClick={() => onChange({
        ...draft, exceptions: [...draft.exceptions, { scope: "cabinet", id: "", reason: "" }]
      })}>Ausnahme hinzufügen</button>
    </div>
    <div className="mt-5 flex flex-wrap gap-2">
      <button type="submit" className={primaryClass} disabled={busy}>Soll-Profil speichern</button>
      {saved && <button type="button" className={secondaryClass} onClick={onCancel}>Abbrechen</button>}
    </div>
  </form>;
}
