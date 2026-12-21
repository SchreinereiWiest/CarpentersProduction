import { getDocumentImageTransform } from "@EngineBrowser/project-pdf/exposeLayout.js";

const sliders = [
  ["zoom", "Vergrößerung", 1, 4, 0.05],
  ["cropX", "Ausschnitt horizontal", 0, 100, 1],
  ["cropY", "Ausschnitt vertikal", 0, 100, 1]
];

export default function ImagePlacementControls({ layout, readOnly, inputClass, onChange }) {
  const values = getDocumentImageTransform(layout);
  return (
    <div className="space-y-3 border-t border-[#2a3741] pt-3">
      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#9aabb7]">Bildausschnitt</p>
      <label className="block text-xs text-[#b8c7d0]">
        Bildmodus
        <select value={values.fit} disabled={readOnly} className={inputClass}
          onChange={event => onChange({ ...layout, fit: event.target.value })}>
          <option value="contain">Einpassen</option>
          <option value="cover">Formatfüllend mit Beschnitt</option>
        </select>
      </label>
      {sliders.map(([key, label, min, max, step]) => (
        <label key={key} className="block text-xs text-[#b8c7d0]">
          <span className="flex justify-between">
            {label}
            <span aria-hidden="true">{Math.round(values[key] * (key === "zoom" ? 100 : 1))} %</span>
          </span>
          <input type="range" min={min} max={max} step={step} value={values[key]} disabled={readOnly}
            aria-label={label} onChange={event => onChange({ ...layout, [key]: Number(event.target.value) })}
            className="mt-2 w-full accent-[#5f9cc4]" />
        </label>
      ))}
    </div>
  );
}
