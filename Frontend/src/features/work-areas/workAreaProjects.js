import { useEffect, useState } from "react";
import useCompanySettings from "../../shared/hooks/useCompanySettings.js";
import { getProjectRecords } from "../../shared/projects/project-records.js";

export const planningStageIds = ["inbox", "planning", "approval"];

const productionStageIds = ["production", "installation"];

export const isProductionProject = project => project.status !== "archive" &&
  (project.status === "active" || productionStageIds.includes(project.managementStage?.stageId));

export function useWorkAreaProjects(user) {
  const { settings } = useCompanySettings();
  const canOpenProjects = user?.features?.includes("work-preparation");
  const [result, setResult] = useState(null);
  const endpoint = user?.role === "user" ? "/api/projects/getActive" : "/api/projects/getAll";

  useEffect(() => {
    if (!canOpenProjects) return;
    let active = true;
    getProjectRecords(endpoint).then(projects => {
      if (active) setResult({ projects: projects.filter(project => !project.temporaryPurpose) });
    }).catch(() => {
      if (active) setResult({ error: "Projekte konnten nicht geladen werden." });
    });
    return () => { active = false; };
  }, [canOpenProjects, endpoint]);

  return { canOpenProjects, result, stages: settings.management.workflowStates };
}

export const projectCustomerName = customer => customer?.companyName ||
  [customer?.firstName, customer?.lastName].filter(Boolean).join(" ");
