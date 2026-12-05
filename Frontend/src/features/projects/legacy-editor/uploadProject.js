import axios from 'axios';
import {uploadProjectFile} from "../../../shared/cache/project-cache.js";
import {storeLocalProjectAsset} from "../../../shared/cache/project-asset-cache.js";
import {uploadJSONFile} from "../../../shared/api/file-api.js";
import { uploadCabinetDocuments } from "../cabinet/services/projectSave.js";
import { readPlateEdges } from "../plateEdges.js";
import {
    createLocalProject,
    getLocalProject,
    saveLocalProject
} from "../../../shared/offline/local-projects.js";

export async function createProjectRecord({
    customerId,
    title = "Neues Projekt",
    description = "",
    projectId
}) {
    if (!customerId) {
        const project = await createLocalProject({
            id: projectId,
            title,
            description
        });
        return project.id;
    }

    const project = await axios.post("/api/projects/new", {
        ...(projectId ? { id: projectId } : {}),
        customerId,
        title,
        description
    }, {
        withCredentials: true
    });

    return project.data.id;
}


export async function ProjectSave(corpuses, materials, selectedCustomer, files, projectDescription, projectName, mode, id, incomingCabinets, incomingWorkspace) {
    console.log(corpuses);

    let pid = 0;

    const usedPIDs = new Set(
        corpuses.flatMap(corpus => [
            corpus._source?.PID,
            ...(corpus.Children ?? []).map(child => child._source?.PID)
        ]).filter(Boolean).map(String)
    );

    const nextPID = () => {
        let candidate;

        do {
            pid++;
            candidate = pid.toString().padStart(6, "0");
        } while (usedPIDs.has(candidate));

        usedPIDs.add(candidate);
        return candidate;
    };

    const getMaterial = (id) =>
        id == null || id === "" ? undefined : materials.find(m => String(m.id) === String(id));

    const getMaterialNumber = (id, originalNumber = "") => {
        const material = getMaterial(id);
        if (material) return material.materialNumber;

        const originalMaterialExists = materials.some(
            item => item.materialNumber === originalNumber
        );

        if (id === "" && originalMaterialExists) return "";
        return originalNumber ?? "";
    };

    const getManualOrigin = (source) => source?._manualOrigin ?? {
        _generatedId: source?._generatedId,
        _cabinetId: source?._cabinetId,
        PID: source?.PID,
        Plattentyp: source?.Plattentyp,
        Objektname: source?.Objektname
    };

    const exportEdges = (part, source) => {
        const materialNumber = value => getMaterial(value)?.materialNumber ?? value;
        const fields = Object.fromEntries(Object.entries(readPlateEdges(source)).map(([key, original]) => [
            key, part[key] == null ? original : materialNumber(part[key])
        ]));
        return {
            ...fields,
            Kante: Object.values(fields).join(":"),
            ...(Object.hasOwn(part, "EdgeMaterialId") && { EdgeMaterialId: materialNumber(part.EdgeMaterialId) }),
            ...(Object.hasOwn(part, "EdgeMaterialId2") && { EdgeMaterialId2: materialNumber(part.EdgeMaterialId2) }),
            ...(part.EdgeMaterialSlots && { EdgeMaterialSlots: part.EdgeMaterialSlots })
        };
    };

    console.log(corpuses);
    const cadData = corpuses.map(corpus => {

        const corpusMaterial = getMaterial(corpus.MID);
        const source = corpus._source ?? {};

        const color = 
                        "#" +
                        Math.floor(Math.random() * 16777215)
                            .toString(16)
                            .padStart(6, "0");

        return {

            ...source,

            PID: source.PID ?? nextPID(),

            BPID: source.BPID ?? "",

            Objektname: corpus.name,

            Plattentyp: corpus.type,

            Anzahl: Number(corpus.quantity),

            L: Number(corpus.height),

            B: Number(corpus.width),

            T: Number(corpus.depth),

            MID: getMaterialNumber(corpus.MID, source.MID),

            Maserung: corpusMaterial?.maser ? "Ja" : source.Maserung ?? "",

            ...exportEdges(corpus, source),

            Notiz: source.Notiz ?? "",

            color: source.color ?? color,

            ...(corpus.manual || source.manual ? {
                manual: true,
                _manualOrigin: getManualOrigin(source)
            } : {}),

            Children: (corpus.Children ?? []).map(child => {

                const material = getMaterial(child.MID);
                const childSource = child._source ?? {};

                const plate = {

                    ...childSource,

                    PID: childSource.PID ?? nextPID(),

                    BPID: childSource.BPID ?? "Nein",

                    Objektname: child.name,

                    Plattentyp: child.type,

                    Anzahl: Number(child.quantity),

                    L: Number(child.height),

                    B: Number(child.width),

                    T: Number(child.depth),

                    MID: getMaterialNumber(child.MID, childSource.MID),

                    Maserung: material?.maser ? "Ja" : childSource.Maserung ?? "",

                    ...exportEdges(child, childSource),

                    Notiz: childSource.Notiz ?? "",

                    color: childSource.color ?? color,

                    ...(child.manual || childSource.manual ? {
                        manual: true,
                        _manualOrigin: getManualOrigin(childSource)
                    } : {})

                };

                return plate;

            })

        };

    });

    console.log("CADDaten", cadData);

    //Upload Project

    let projectId = id;
    if (mode != "edit") {
        projectId = await createProjectRecord({
            customerId: selectedCustomer?.id,
            title: projectName,
            description: projectDescription
        });

        const localProject = await getLocalProject(projectId);

        if (localProject) {
            const localFiles = [];
            for (const file of files) {
                localFiles.push(await storeLocalProjectAsset(projectId, file));
            }
            if (localFiles.length) {
                await saveLocalProject({
                    ...localProject,
                    files: [...(localProject.files ?? []), ...localFiles]
                });
            }
        } else {
            for (const file of files) {
            let mimeType = file.type;

            if (mimeType == "" | !mimeType) {

                const extension = file.name.split(".").pop().toLowerCase();

                switch (extension) {

                    case "glb":
                        mimeType = "model/gltf-binary";
                        break;

                    case "gltf":
                        mimeType = "model/gltf+json";
                        break;
                }
            }


            const formData = new FormData();

            formData.append("file", file);
            formData.append("entityId", projectId);
            formData.append("customerId", selectedCustomer.id);
            formData.append("entity", "project");
            formData.append("fileName", file.name);
            formData.append("mimeType", mimeType);
            formData.append("fileSize", file.size);

            await axios.post(
                "/api/files/upload",
                formData
            );
            }
        }
    }
    const generatedData = cadData;

    if (!generatedData) return;

    // Datei beim Backend erstellen
        
    try {

        await uploadProjectFile({

            projectId,

            file: "list.json",

            data: generatedData,
            
            uploadFunction: {upload: uploadJSONFile, path:`/api/projects/generated/${projectId}/list`}
        });

    } catch (error) {

        console.error(
            "Error uploading list.json:",
            error
        );

        console.error(
            "Response:",
            error.response?.data
        );

        error.projectId = projectId;
        throw error;

    }

    if (incomingCabinets) {
        try {
            await uploadCabinetDocuments({ projectId, cabinets: incomingCabinets, workspace: incomingWorkspace });
        } catch (error) {
            error.projectId = projectId;
            throw error;
        }
    }


    const localOnly = Boolean(await getLocalProject(projectId));
    return {
        projectId,
        ...(localOnly ? { localOnly: true } : {})
    };

}
