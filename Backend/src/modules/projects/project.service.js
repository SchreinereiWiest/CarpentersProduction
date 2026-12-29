import { initializeProjectStartDate, projectUpdateData } from "./project.logic.js";
import { lockProjectFiles } from "./project-file-versions.js";
import { keepLatestPreflightRun, requirePreflightConfirmation } from "./preflight/service.js";

export async function updateProjectRecord(transaction, id, body, { expectedVersion, installationDate } = {}) {
    await lockProjectFiles(transaction, id);
    const current = await transaction.project.findFirst({
        where: { id, deletedAt: null },
        select: { id: true, status: true, startDate: true, title: true, description: true, internalNotes: true, customerId: true, installationDate: true, updatedAt: true }
    });
    if (!current) {
        const error = new Error("Project not found");
        error.statusCode = 404;
        throw error;
    }

    if (expectedVersion && +current.updatedAt !== +expectedVersion) {
        throw Object.assign(new Error("Project version changed"), { statusCode: 409 });
    }
    const data = projectUpdateData(current, body);
    if (installationDate !== undefined) data.installationDate = installationDate;
    const { startDate, ...projectData } = data;
    const changed = ["title", "description", "internalNotes", "customerId"]
        .some(field => data[field] !== undefined && data[field] !== current[field]);
    const updated = await transaction.project.update({
        where: { id: current.id, updatedAt: expectedVersion },
        data: { ...projectData, ...(changed && { preflightEpoch: { increment: 1 } }) }
    });
    if (current.status !== "active" && updated.status === "active" && body.confirmWithoutPreflight !== true) {
        await requirePreflightConfirmation(transaction, current.id);
    }
    if (body.status === "archive") {
        await keepLatestPreflightRun(transaction, current.id);
    }
    if (startDate) {
        await initializeProjectStartDate(transaction, current.id, startDate);
        updated.startDate = startDate;
    }
    return updated;
}
