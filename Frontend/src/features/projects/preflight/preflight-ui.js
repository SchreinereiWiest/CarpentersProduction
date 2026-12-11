import { getMaterialThickness } from "../../../shared/materials/material-utils.js";

export const panelClass = "rounded-xl border border-gray-700 bg-gray-800 p-5";
export const primaryClass = "rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50";
export const secondaryClass = "rounded-md border border-gray-600 px-3 py-2 text-sm text-gray-100 hover:bg-gray-700 disabled:opacity-50";
export const newProfile = () => ({
  innerGap: 3, jointGap: 3, outerGaps: { left: 3, right: 3, top: 3, bottom: 3 }, tolerance: 0.1,
  materials: {}, disabled: [], exceptions: []
});

export const severityLabels = { error: "Fehler", warning: "Warnungen", exception: "Erkannte Ausnahmen", information: "Information", notCheckable: "Nicht prüfbar", passed: "Maßvergleiche bestanden" };
export const formatDate = value => new Intl.DateTimeFormat("de-DE", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin"
}).format(new Date(value));


export const materialRoles = { corpus: "Korpus", front: "Front", back: "Rückwand", shelf: "Fachboden", drawer: "Schubkasten", free: "Freie Bauteile" };
export function materialLabel(material) {
  const thickness = getMaterialThickness(material);
  return [material.name, material.materialNumber, thickness > 0 && `${thickness.toLocaleString("de-DE")} mm`].filter(Boolean).join(" · ");
}


export const exceptionObjectLabel = { part: "PID", front: "Front-ID", cabinet: "Korpus-ID" };
export const formatFindingValue = value => value == null || value === "" ? "–" : typeof value === "number"
  ? value.toLocaleString("de-DE", { maximumFractionDigits: 8 })
  : typeof value === "object" ? JSON.stringify(value) : String(value);
