import { awaitProjectSaves } from "../../../../shared/cache/project-save-status.js";
import { reconcilePartList } from "@Engine/cabinet/projectSave.js";
import { buildPartList } from "@Engine/cabinet/partList/buildPartList.js";
import { queuePartListSave, readProjectDocument } from "../../part-list/projectPartList.js";
import { uploadJSONFile } from "../../../../shared/api/file-api.js";
import { uploadProjectFile } from "../../../../shared/cache/project-cache.js";
import { compactCabinetVariantsForSave } from "../workspace/cabinetVariants.js";

export async function saveCabinetProject({
    cabinets,
    workspace,
    materials,
    projectId,
    defaultConfig,
    overwriteManual = false
}) {
    const existingData = await readProjectDocument(projectId, "list").catch(error => {
        if (overwriteManual && error.code === "OFFLINE_RESOURCE_UNAVAILABLE") return undefined;
        throw error;
    });
    const generated = await buildPartList(cabinets, materials, defaultConfig);
    if (!generated) throw new Error("Die Teileliste konnte nicht erzeugt werden.");
    const { parts, conflicts } = overwriteManual ? { parts: generated, conflicts: [] }
        : reconcilePartList(generated, existingData);

    const list = await awaitProjectSaves([queuePartListSave(projectId, parts, existingData)]);
    const documents = await uploadCabinetDocuments({ projectId, cabinets: compactCabinetVariantsForSave(cabinets), workspace, includeResults: true });
    const [cabinet, cabinetWorkspace] = documents.responses;
    const fileVersion = result => ({ id: result?.fileId ?? result?.fileEntry?.id, version: result?.version ?? null });
    return {
        status: list.status === "local" || documents.status === "local" ? "local" : "saved", conflicts,
        documents: { "cabinet.json": fileVersion(cabinet), "cabinetWorkspace.json": fileVersion(cabinetWorkspace) }
    };
}

export async function uploadCabinetDocuments({ projectId, cabinets, workspace, includeResults = false }) {
    const uploads = [
        uploadProjectFile({
            projectId,
            file: "cabinet.json",
            data: cabinets,
            uploadFunction: {
                upload: uploadJSONFile,
                path: `/api/projects/generated/${projectId}/cabinet`
            }
        })
    ];

    if (workspace) {
        uploads.push(uploadProjectFile({
            projectId,
            file: "cabinetWorkspace.json",
            data: workspace,
            uploadFunction: {
                upload: uploadJSONFile,
                path: `/api/projects/generated/${projectId}/cabinetWorkspace`
            }
        }));
    }

    return awaitProjectSaves(uploads, { includeResults });
}
