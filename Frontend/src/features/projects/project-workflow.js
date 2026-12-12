import { preflightStatuses } from "./preflight/preflight-status.js";

export const projectStateLabels = { active: "Aktiv", inactive: "Inaktiv", archive: "Archiviert" };

export const projectWorkflowStage = (project, stages) =>
  stages.find(stage => stage.id === project?.managementStage?.stageId);

const tools = {
  measurement: ["Aufmaß", "Aufmas"],
  cabinet: ["Konstruktion", "Cabinet"],
  parts: ["Stückliste", "List"],
  inspection: ["Prüfprotokoll", "Preflight"],
  production: ["Nesting", "Nesting"]
};

export function describeProjectWorkflow(project, documents, preflight) {
  const available = key => documents[key] !== undefined;
  const hasData = key => Array.isArray(documents[key]) && documents[key].length > 0;
  const measurement = documents.measurement;
  const hasMeasurement = Boolean(measurement?.completed || measurement?.objects?.length ||
    measurement?.views?.some(view => view.planFileId || view.dxfFileId || view.imageFileId));
  const inspection = preflightStatuses[preflight];

  const dataStatus = (key, present) => {
    if (!available(key)) return ["Nicht verfügbar", "neutral"];
    return present ? ["Daten vorhanden", "neutral"] : ["Keine Daten", "neutral"];
  };

  const statuses = {
    measurement: measurement?.completed ? ["Abgeschlossen", "success"]
      : hasMeasurement ? ["In Bearbeitung", "neutral"] : dataStatus("measurement", false),
    cabinet: dataStatus("cabinet", hasData("cabinet")),
    parts: dataStatus("parts", hasData("parts")),
    inspection: inspection ? [inspection[0], inspection[2]]
      : [project.localOnly ? "Nur für Serverprojekte" : "Nicht verfügbar", "neutral"],
    production: dataStatus("production", hasData("production"))
  };

  let next;
  if (project.status !== "archive") {
    if (preflight === "released" && available("production")) {
      next = ["production", "Nesting öffnen"];
    } else if (["stale", "failed", "review"].includes(preflight)) {
      next = ["inspection", "Prüfprotokoll ansehen"];
    } else if (hasData("parts")) {
      next = preflight ? ["inspection", "Prüfprotokoll öffnen"] : ["parts", "Stückliste ansehen"];
    } else if (hasData("cabinet") && available("parts")) {
      next = ["parts", "Stückliste öffnen"];
    } else if (available("cabinet") && hasMeasurement) {
      next = ["cabinet", "Cabinet öffnen"];
    } else if (available("measurement")) {
      next = ["measurement", hasMeasurement ? "Aufmaß ansehen" : "Aufmaß öffnen"];
    }
  }

  return {
    steps: Object.entries(tools).map(([key, [title, path]]) => ({
      title, path, status: statuses[key][0], tone: statuses[key][1]
    })),
    next: next && { path: tools[next[0]][1], label: next[1] }
  };
}
