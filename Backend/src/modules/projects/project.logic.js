import { getTenantId } from "../../infrastructure/database/tenant-context.js";

const PROJECT_STATUSES = new Set(["active", "inactive", "archive"]);
export const PRODUCTION_STAGE = "production";
export const COMPLETED_STAGE = "done";
export const PROJECT_START_STAGES = new Set(["approval", PRODUCTION_STAGE, "installation"]);

export function initializeProjectStartDate(db, projectId, startDate) {
  return db.project.updateMany({
    where: { id: projectId, startDate: null },
    data: { startDate }
  });
}

export async function activateProject(db, projectId, startDate) {
  await db.project.update({ where: { id: projectId }, data: { status: "active" } });
  await initializeProjectStartDate(db, projectId, startDate);
}

export function updateProjectStage(db, projectId, stageId, position = 0) {
  return db.managementProjectStage.upsert({
    where: { tenantId_projectId: { tenantId: getTenantId(), projectId } },
    create: { projectId, stageId, position },
    update: { stageId, position }
  });
}

export function newProjectData(body, userId) {
  return {
    id: body.id || undefined,
    customerId: body.customerId,
    title: body.title,
    description: body.description,
    status: "inactive",
    createdById: userId
  };
}

export function projectUpdateData(current, body, activatedAt = new Date()) {
  const requestedStatus = body.status ?? current.status;
  if (!PROJECT_STATUSES.has(requestedStatus)) {
    const error = new Error("Ungültiger Projektstatus.");
    error.statusCode = 400;
    throw error;
  }

  return {
    customerId: body.customerId,
    title: body.title,
    description: body.description,
    status: requestedStatus,
    internalNotes: body.internalNotes,
    ...(body.status === "active" && !current.startDate
      ? { startDate: activatedAt }
      : {})
  };
}
