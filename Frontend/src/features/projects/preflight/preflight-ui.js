import axios from "axios";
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

export const findingReference = (object = {}) => [object.cabinetName, object.cabinetId, object.frontName, object.frontId,
  object.sectionId != null && `Section ${object.sectionId}`, object.functionId != null && `Funktion ${object.functionId}`,
  object.partName, object.pid && `PID ${object.pid}`, object.side, object.pageId && `Seite ${object.pageId}`,
  object.relatedCabinetId != null && `Zweiter Korpus ${object.relatedCabinetId}`,
  object.relatedFrontId != null && `Zweite Front ${object.relatedFrontId}`].filter(value => value || value === 0).join(" · ");

export const preflightIsCurrent = status => ["failed", "review", "released"].includes(status);
export const preflightErrorMessage = error => error.response?.data?.message ?? error.message ?? "Das Prüfprotokoll konnte nicht geladen werden.";
export const partListFindingUrl = (projectId, pid) => `/Projects/List/${projectId}${pid ? `?pid=${encodeURIComponent(pid)}` : ""}`;

export async function saveFindingConfirmation(base, run, index, decision) {
  const { data } = await axios.post(`${base}/runs/${run.id}/findings/${index}/confirmation`, { ...decision, revision: run.revision });
  return data;
}

export const findingStyles = {
  error: { label: "Fehler", symbol: "×", color: "#fda4af" },
  warning: { label: "Warnung", symbol: "!", color: "#fcd34d" },
  exception: { label: "Akzeptiert", symbol: "✓", color: "#c4b5fd" },
  notCheckable: { label: "Nicht prüfbar", symbol: "?", color: "#fdba74" },
  information: { label: "Information", symbol: "i", color: "#bfdbfe" }
};
