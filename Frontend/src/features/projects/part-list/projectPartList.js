import axios from "axios";
import { buildPartList } from "@Engine/cabinet/partList/buildPartList.js";
import { DEFAULT_CNC } from "@Engine/cabinet/cnc/cncDefaults.js";
import { getProjectFile, uploadProjectFile } from "../../../shared/cache/project-cache.js";
import { getGlobalFile } from "../../../shared/cache/global-cache.js";
import { awaitProjectSaves } from "../../../shared/cache/project-save-status.js";
import { downloadFile, uploadJSONFile } from "../../../shared/api/file-api.js";
import { loadCadFile } from "../measurement/import/cadLoader.js";
import { processContent } from "./listProcess.js";
import { expandCabinetVariants } from "../cabinet/workspace/cabinetVariants.js";

const path = (projectId, document) => `/api/projects/generated/${projectId}/${document}`;

export const readProjectDocument = (projectId, document) => getProjectFile({
    projectId,
    file: `${document}.json`,
    loadFromServer: { download: downloadFile, path: path(projectId, document) }
});

export const queuePartListSave = (projectId, parts, expectedData) => uploadProjectFile({
    projectId, file: "list.json", data: parts, expectedData,
    uploadFunction: { upload: uploadJSONFile, path: path(projectId, "list") }
});

export const saveProjectPartList = (projectId, parts, expectedData) =>
    awaitProjectSaves([queuePartListSave(projectId, parts, expectedData)]);

export async function generateProjectParts(project, { materials, loadingMaterials, materialError }) {
    const cad = project.files?.find(file => /^Planung\.json(?:.*\.json)?$/i.test(file.fileName));
    const cabinets = await readProjectDocument(project.id, "cabinet").catch(error => {
        if (!cad || error.name !== "OfflineResourceUnavailableError") throw error;
        return null;
    });
    if (Array.isArray(cabinets) && cabinets.length) {
        if (loadingMaterials || materialError) {
            const { data } = await axios.get("/api/materials/get");
            materials = data.materials ?? [];
        }
        const cnc = await getGlobalFile({
            file: "settings-cnc.json",
            loadFromServer: { download: downloadFile, path: "/api/settings/cnc" }
        });
        const variants = cabinets.flatMap(cabinet => cabinet.linkedCabinetGroupId && cabinet.variantInstanceIds?.length > 1
            ? expandCabinetVariants([cabinet]) : [cabinet]);
        return buildPartList(variants, materials, cnc?.cncDefault ?? cnc ?? DEFAULT_CNC);
    }
    if (cad) return processContent(await loadCadFile(cad, { throwOnError: true }));
    return null;
}
