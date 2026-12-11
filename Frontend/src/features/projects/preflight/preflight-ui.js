export const panelClass = "rounded-xl border border-gray-700 bg-gray-800 p-5";
export const primaryClass = "rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50";
export const secondaryClass = "rounded-md border border-gray-600 px-3 py-2 text-sm text-gray-100 hover:bg-gray-700 disabled:opacity-50";
export const newProfile = () => ({
  innerGap: 4, outerGaps: { left: 0, right: 0, top: 0, bottom: 0 }, tolerance: 0.1,
  materials: {}, disabled: [], exceptions: []
});

export const severityLabels = { error: "Fehler", warning: "Warnungen", information: "Information", notCheckable: "Nicht prüfbar", passed: "Maßvergleiche bestanden" };
export const formatDate = value => new Intl.DateTimeFormat("de-DE", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin"
}).format(new Date(value));
