import { awaitProjectSaves } from "../../../../shared/cache/project-save-status.js";
import { prepareProjectPartList } from "@Engine/cabinet/projectSave.js";
import { downloadFile, uploadJSONFile } from "../../../../shared/api/file-api.js";
import { getProjectFile, uploadProjectFile } from "../../../../shared/cache/project-cache.js";
import { compactCabinetVariantsForSave } from "../workspace/cabinetVariants.js";

export async function saveCabinetProject({
    cabinets,
    workspace,
    materials,
    projectId,
    defaultConfig,
    overwriteManual = false
}) {
    const existingData = overwriteManual
        ? []
        : await getProjectFile({
            projectId,
            file: "list.json",
            loadFromServer: {
                download: downloadFile,
                path: `/api/projects/generated/${projectId}/list`
            }
        });

    const listToSave = await prepareProjectPartList({
        cabinets,
        materials,
        defaultConfig,
        existingData,
        overwriteManual
    });

    if (!listToSave) {
        throw new Error("Die Teileliste konnte nicht erzeugt werden.");
    }

    return awaitProjectSaves([
        uploadProjectFile({
            projectId,
            file: "list.json",
            data: listToSave,
            uploadFunction: {
                upload: uploadJSONFile,
                path: `/api/projects/generated/${projectId}/list`
            }
        }),
        uploadCabinetDocuments({ projectId, cabinets: compactCabinetVariantsForSave(cabinets), workspace })
    ]);
}

export async function uploadCabinetDocuments({ projectId, cabinets, workspace }) {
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

    return awaitProjectSaves(uploads);
}
