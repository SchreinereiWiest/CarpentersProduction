import axios from "axios";
import { normalizePartIds } from "@Engine/shared/part-list.js";
import { getMetadata, setMetadata } from "../../../shared/cache/indexed-db.js";
import { storeLocalProjectAsset } from "../../../shared/cache/project-asset-cache.js";
import { getLocalProject, saveLocalProject } from "../../../shared/offline/local-projects.js";
import { getProjectRecord } from "../../../shared/projects/project-records.js";
import { createUuid } from "../../../shared/utils/uuid.js";
import { createProjectRecord } from "../services/projectCreation.js";
import { uploadCabinetDocuments } from "../cabinet/services/projectSave.js";
import { saveProjectPartList } from "./projectPartList.js";

const storageKey = id => `part-list-draft:${id}`;
export const partListDraftPath = "/Projects/List/Draft";
export const readPartListDraft = id => getMetadata(storageKey(id));
export const writePartListDraft = draft => setMetadata(storageKey(draft.id), draft);

export async function startPartListDraft(state = {}) {
    const id = createUuid();
    await writePartListDraft({
        id,
        projectId: null,
        title: "",
        description: "",
        customer: null,
        userId: state.userId ?? null,
        cabinets: state.cabinets ?? null,
        cabinetWorkspace: state.cabinetWorkspace ?? null,
        parts: normalizePartIds(state.partList ?? state.cadData ?? []),
        attachments: []
    });
    return `${partListDraftPath}/${id}`;
}

const mimeType = file => file.type || ({
    glb: "model/gltf-binary", gltf: "model/gltf+json", json: "application/json"
})[file.name.split(".").at(-1).toLowerCase()] || "application/octet-stream";

async function saveDraftAttachment(project, file) {
    if (project.localOnly) {
        const descriptor = await storeLocalProjectAsset(project.id, file);
        return saveLocalProject({ ...project, files: [...(project.files ?? []), descriptor] });
    }
    const form = new FormData();
    form.append("file", file);
    form.append("entityId", project.id);
    form.append("customerId", project.customerId);
    form.append("entity", "project");
    form.append("fileName", file.name);
    form.append("mimeType", mimeType(file));
    form.append("fileSize", file.size);
    const { data } = await axios.post("/api/files/upload", form);
    return { ...project, files: [...(project.files ?? []), data.fileEntry].filter(Boolean) };
}

async function ensureDraftProject(draft) {
    const customerId = draft.customer?.id;
    const metadata = { title: draft.title.trim(), description: draft.description.trim() };
    if (draft.projectId || !customerId) {
        const local = await getLocalProject(draft.id);
        if (local) return saveLocalProject({ ...local, ...metadata });
        if (draft.projectId) return getProjectRecord(draft.projectId);
    }

    try {
        const projectId = await createProjectRecord({ ...metadata, customerId, projectId: draft.id });
        if (projectId !== draft.id) throw new Error("Die Projekt-ID des Entwurfs wurde beim Anlegen nicht übernommen.");
    } catch (error) {
        // A retry can arrive after the server committed the project but its response was lost.
        if (!customerId) throw error;
        const existing = await getProjectRecord(draft.id).catch(() => null);
        if (!existing || String(existing.customerId) !== String(customerId)) throw error;
        return existing;
    }

    return (await getLocalProject(draft.id)) ?? { id: draft.id, customerId, files: [] };
}

export function savePartListDraft(draft, checkpoint) {
    const save = async () => {
        const previous = await readPartListDraft(draft.id);
        if (previous?.completedProjectId) return previous.completedProjectId;
        return persistPartListDraft({ ...draft, projectId: previous?.projectId ?? draft.projectId }, checkpoint);
    };
    return globalThis.navigator?.locks?.request(storageKey(draft.id), save) ?? save();
}

async function persistPartListDraft(draft, checkpoint) {
    let project = await ensureDraftProject(draft);
    let next = { ...draft, projectId: project.id };
    await checkpoint(next);
    for (const attachment of next.attachments.filter(item => !item.saved)) {
        const file = attachment.file;
        const alreadyUploaded = project.files?.some(saved => saved.fileName === file.name && Number(saved.fileSize) === file.size);
        if (!alreadyUploaded) project = await saveDraftAttachment(project, file);
        next = { ...next, attachments: next.attachments.map(item => item.id === attachment.id ? { ...item, saved: true } : item) };
        await checkpoint(next);
    }
    if (draft.cabinets) {
        await uploadCabinetDocuments({ projectId: project.id, cabinets: draft.cabinets, workspace: draft.cabinetWorkspace });
    }
    await saveProjectPartList(project.id, draft.parts);
    await writePartListDraft({ id: draft.id, completedProjectId: project.id });
    return project.id;
}
