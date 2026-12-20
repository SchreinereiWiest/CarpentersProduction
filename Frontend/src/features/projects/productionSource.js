import axios from "axios";
import { normalizeEticketSettings } from "@Engine/eticket/index.js";
import { getProjectFile, uploadProjectFile } from "../../shared/cache/project-cache.js";
import { getGlobalFile } from "../../shared/cache/global-cache.js";
import { downloadFile, uploadJSONFile } from "../../shared/api/file-api.js";
import { getProjectRecord } from "../../shared/projects/project-records.js";
import { readProjectDocument } from "./part-list/projectPartList.js";

export function createProjectProductionSource(projectId) {
    const path = `/api/projects/generated/${projectId}/nesting`;
    const saveNesting = (data, { calculationSource, expectedData, rollbackOnError } = {}) => uploadProjectFile({
        projectId, file: "nesting.json", data, calculationSource, expectedData, rollbackOnError,
        uploadFunction: { upload: uploadJSONFile, path }
    });
    const saveStatus = ({ data, expectedData }) => saveNesting(data, { expectedData, rollbackOnError: true });

    return {
        kind: "project",
        id: projectId,
        loadParts: () => readProjectDocument(projectId, "list"),
        loadNesting: () => getProjectFile({
            projectId, file: "nesting.json", includeCalculationSource: true,
            loadFromServer: { download: downloadFile, path }
        }),
        saveNesting,
        saveCutStatus: saveStatus,
        saveNestingStatus: saveStatus,
        async loadMetadata() {
            const project = await getProjectRecord(projectId);
            const customer = project?.customer ?? (project?.customerId
                ? await axios.get(`/api/customers/get/${project.customerId}`).then(({ data }) => data.customer).catch(() => null) : null);
            return { projectId, project, customer };
        }
    };
}

export async function loadProductionCncSettings() {
    const [cncResult, eticketResult] = await Promise.allSettled([
        getGlobalFile({
            file: "settings-cnc.json",
            loadFromServer: { download: downloadFile, path: "/api/settings/cnc" }
        }),
        axios.get("/api/etickets/settings")
    ]);
    const data = cncResult.status === "fulfilled" ? cncResult.value : null;
    const publicEticket = eticketResult.status === "fulfilled" ? eticketResult.value.data : null;
    const configuredEticket = publicEticket ?? data?.eticket;
    return {
        ...(data ?? {}),
        eticket: {
            ...normalizeEticketSettings(configuredEticket),
            enabled: configuredEticket?.enabled === true,
            printerConfigured: publicEticket?.printerConfigured ?? Boolean(data?.eticket?.printer?.host)
        }
    };
}
