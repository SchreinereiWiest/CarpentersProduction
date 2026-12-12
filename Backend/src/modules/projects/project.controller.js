import { randomUUID } from "node:crypto";
import { readMaterialCatalog } from "../inventory/material-catalog.js";
import prisma from "../../infrastructure/database/prisma.js";
import {s3Upload} from "../../infrastructure/storage/s3.js"
import {
    PutObjectCommand,
} from "@aws-sdk/client-s3";
import { publishFileChange } from "../files/file-change-events.service.js";
import { processStorageDeletions } from "../../infrastructure/storage/storage-deletion.service.js";
import { getTenantId } from "../../infrastructure/database/tenant-context.js";
import {
    assertProjectDocument,
    projectDocumentDefinition
} from "../../../../Engine/src/contracts/project/project-documents.js";
import {
    CALCULATION_SOURCES,
    CALCULATION_SOURCE_HEADER,
    getProjectDocumentCalculationSource,
    isCalculationSource
} from "../../../../Engine/src/contracts/project/calculation-source.js";
import { initializeProjectStartDate, newProjectData, projectUpdateData } from "./project.logic.js";

import { PREFLIGHT_CONFIRMATION_REQUIRED } from "../../../../Engine/src/contracts/project/preflight-workflow.js";
import { keepLatestPreflightRun, requirePreflightConfirmation } from "./preflight/service.js";
import { collectUnusedProjectObjects, lockProjectFiles } from "./project-file-versions.js";

const managementStage = { select: { stageId: true } };

export const newProject = async (req, res) => {

    try {

        const project = await prisma.project.create({
            data: newProjectData(req.body, req.user.id),
        });

        return res.status(201).json(project);

    } catch (error) {
        console.error(error);
        res.status(error.statusCode || 500).json({
            error: error.statusCode ? error.message : "Internal server error"
        });
    }

}


export const updateProject = async (req, res) => {

    try {

        const project = await prisma.$transaction(async transaction => {
            await lockProjectFiles(transaction, req.params.id);
            const current = await transaction.project.findFirst({
                where: { id: req.params.id, deletedAt: null },
                select: { id: true, status: true, startDate: true, title: true, description: true, internalNotes: true, customerId: true }
            });
            if (!current) {
                const error = new Error("Project not found");
                error.statusCode = 404;
                throw error;
            }

            const data = projectUpdateData(current, req.body);
            const { startDate, ...projectData } = data;
            const changed = ["title", "description", "internalNotes", "customerId"]
                .some(field => data[field] !== undefined && data[field] !== current[field]);
            const updated = await transaction.project.update({
                where: { id: current.id },
                data: { ...projectData, ...(changed && { preflightEpoch: { increment: 1 } }) }
            });
            if (current.status !== "active" && updated.status === "active" && req.body.confirmWithoutPreflight !== true) {
                await requirePreflightConfirmation(transaction, current.id);
            }
            if (req.body.status === "archive") {
                await keepLatestPreflightRun(transaction, current.id);
            }
            if (startDate) {
                await initializeProjectStartDate(transaction, current.id, startDate);
                updated.startDate = startDate;
            }
            return updated;
        }, { timeout: 60_000 });

        return res.status(200).json(project);

    } catch (error) {
        if (error.code === PREFLIGHT_CONFIRMATION_REQUIRED) {
            return res.status(409).json({ code: error.code, error: error.code, message: error.message });
        }
        console.error(error);
        return res.status(error.statusCode || 500).json({
            error: error.statusCode ? error.message : "Internal server error"
        });
    }
}


export const deleteProject = async (req, res) => {

    try {

        const { projectId } = req.params;

        /*
         * --------------------------------------------------
         * 1. Projekt laden
         * --------------------------------------------------
         */

        const project = await prisma.project.findUnique({

            where: {
                id: projectId
            },
            include: {
                files: {
                    include: { storageObject: true }
                },
                storage: {
                    include: { storageObject: true }
                }
            }

        });


        if (!project) {

            return res.status(404).json({
                error: "Project not found"
            });

        }


        /*
         * --------------------------------------------------
         * 2. Alle Dateien des Projekts laden
         * --------------------------------------------------
         */

        const objectsToDelete = await prisma.$transaction(async transaction => {
            await lockProjectFiles(transaction, projectId);
            const [files, storage, snapshots] = await Promise.all([
                transaction.file.findMany({ where: { projectId }, select: { storageObjectId: true } }),
                transaction.projectStorage.findMany({ where: { projectId }, select: { storageObjectId: true } }),
                transaction.projectPreflightFile.findMany({ where: { run: { projectId } }, select: { storageObjectId: true } })
            ]);
            await transaction.project.delete({ where: { id: projectId } });
            const orphanedObjects = await collectUnusedProjectObjects(transaction,
                [...files, ...storage, ...snapshots].map(item => item.storageObjectId));

            await transaction.auditLog.create({
                data: {
                    actorUserId: req.user.id,
                    action: "project.delete",
                    entityType: "Project",
                    entityId: projectId,
                    metadata: {
                        projectTitle: project.title,
                        deletedFiles: project.files.length,
                        deletedStorageObjects: orphanedObjects.length
                    },
                    ipAddress: req.ip || null,
                    userAgent: req.get("user-agent") || null
                }
            });

            return orphanedObjects;

        });

        void processStorageDeletions(objectsToDelete).catch(error => {
            console.error("Immediate storage deletion failed:", error);
        });


        /*
         * --------------------------------------------------
         * 5. Antwort
         * --------------------------------------------------
         */

        return res.json({

            success: true,

            message: "Project deleted successfully",

            projectId: projectId,

            deletedFiles: project.files.length,
            storageDeletionJobs: objectsToDelete.length

        });

    }
    catch (error) {

        console.error(
            "Project deletion failed:",
            error
        );


        return res.status(500).json({
            error: "Project deletion failed"
        });

    }

};


export const getAllProjectsID = async (req, res) => {
    const id = req.params.id;

    
  try {

    const projects = await prisma.project.findMany({
        where: {
          customerId: id,
          deletedAt: null
        },
        orderBy: [
          {
            title: "asc",
          },
        ],

        include: {
          managementStage,
          commission: { select: { id: true, title: true, commissionNumber: true } }
        }
      });

    res.status(200).json({
      projects
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      error: "Internal server error",
    });
  }
};


export const getAllProjects = async (req, res) => {
    
  try {

    const isPrivileged = ["admin", "manager"].includes(req.user?.role);
    const projects = await prisma.project.findMany({
        where: {
          deletedAt: null,
          ...(isPrivileged
            ? { status: { in: ["active", "inactive"] } }
            : {
                OR: [
                  { status: "active" },
                  { status: "inactive", createdById: req.user.id }
                ]
              })
        },
        orderBy: [
          {
            title: "asc",
          },
        ],
        include : {
            managementStage,
            customer: { select: { id: true, firstName: true, lastName: true, companyName: true } },
            commission: { select: { id: true, title: true, commissionNumber: true } }
        }

      });

    res.status(200).json({
      projects
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      error: "Internal server error",
    });
  }
};

// Kept as an alias for existing API consumers.
export const getAllActive = getAllProjects;


export const getProject = async (req, res) => {
  try {

   const project = await prisma.project.findUnique({
  where: {
    id: req.params.id,
  },
  include: {
    managementStage,
    customer: { select: { firstName: true, lastName: true, companyName: true } },
    files: true,
    paperlessDocuments: {
      orderBy: { linkedAt: "desc" }
    },
  },
});

    const { customer, ...record } = project ?? {};
    res.status(200).json({ project: project ? { ...record, customerSummary: customer } : null });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      error: "Internal server error",
    });
  }
};


export const getGeneratedProjectData = async (req, res) => {

    const { id } = req.params;
    const {name} = req.params;
    const definition = projectDocumentDefinition(name);
    if (!definition) return res.status(400).json({ error: "Invalid project document" });
    const { fileName } = definition;

    try {

        const file = await prisma.file.findFirst({

            where: {
                projectId: id,
                fileName: fileName,
                deletedAt: null
            },
            include: {
                storageObject: true
            }
        });


        // Datei existiert bereits
        if (file) {

            const downloadUrl = `/api/files/content/${file.id}?v=${file.serverVersion}`;

            res.set("ETag", `"${file.serverVersion}"`);
            return res.json({
                exists: true,
                downloadUrl,
                fileId: file.id,
                serverVersion: file.serverVersion,
                updatedAt: file.updatedAt,
                calculationSource: getProjectDocumentCalculationSource(name, true)
            });
        }

        // Datei existiert noch nicht
        return res.json({
            exists: false,
            calculationSource: getProjectDocumentCalculationSource(name, false)
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            message: "Generated project data could not be loaded"
        });

    }

};


export async function createGeneratedProjectData(req,res){

    const { id, name } = req.params;
    let definition;
    try {
        definition = assertProjectDocument(name, req.body);
    } catch (error) {
        return res.status(error.statusCode || 400).json({
            error: error.code || "INVALID_PROJECT_DOCUMENT",
            message: error.message
        });
    }
    const { fileName } = definition;
    const requestedCalculationSource = req.get(CALCULATION_SOURCE_HEADER);

    if (requestedCalculationSource != null && !isCalculationSource(requestedCalculationSource)) {
        return res.status(400).json({
            error: "INVALID_CALCULATION_SOURCE",
            message: `${CALCULATION_SOURCE_HEADER} must be \"server\" or \"client\"`
        });
    }


    const prefix = `tenants/${getTenantId()}/projects/${id}`;
    const idempotencyKey = req.get("idempotency-key") || null;
    const ifMatch = req.get("if-match");
    const expectedVersion = ifMatch == null
        ? null
        : Number(String(ifMatch).replace(/^W\//, "").replaceAll('"', ""));
    const conflictCalculationSource = requestedCalculationSource === CALCULATION_SOURCES.CLIENT
        && expectedVersion === 0
        ? CALCULATION_SOURCES.SERVER
        : null;

    if (ifMatch != null && !Number.isInteger(expectedVersion)) {
        return res.status(400).json({
            error: "INVALID_IF_MATCH",
            message: "If-Match must contain a numeric server version"
        });
    }

    if (idempotencyKey) {
        const completedMutation = await prisma.syncMutation.findFirst({
            where: { idempotencyKey }
        });

        if (completedMutation) {
            if (completedMutation.response?.version != null) {
                res.set("ETag", `"${completedMutation.response.version}"`);
            }
            return res.status(200).json(completedMutation.response);
        }
    }


    /*
     * JSON-Daten aus dem Request
     */
    const jsonContent = JSON.stringify(req.body);

    const body = Buffer.from(jsonContent, "utf-8");


    /*
     * --------------------------------------------------
     * 2. Prüfen, ob bereits ein File-Eintrag existiert
     * --------------------------------------------------
     */

    const existingFile = await prisma.file.findFirst({

        where: {
            projectId: id,
            fileName: fileName,
            deletedAt: null
        },

        include: {
            storageObject: true
        }

    });


    /*
     * --------------------------------------------------
     * 3. Noch kein File vorhanden
     * --------------------------------------------------
     */

    if (!existingFile) {
        if (expectedVersion != null && expectedVersion !== 0) {
            return res.status(412).json({
                error: "VERSION_CONFLICT",
                fileId: null,
                expectedVersion,
                currentVersion: 0
            });
        }

        const version = 1;
        const objectKey = `${prefix}/versions/${version}-${randomUUID()}-${fileName}`;
        try {
            const response = await prisma.$transaction(async transaction => {
                // Auch die erstmalige Erstellung wird pro Projekt/Dateiname
                // serialisiert. Der Verlierer erkennt den inzwischen
                // vorhandenen Datensatz, bevor er S3 berührt.
                await lockProjectFiles(transaction, id);

                if (idempotencyKey) {
                    const duplicate = await transaction.syncMutation.findFirst({
                        where: { idempotencyKey }
                    });
                    if (duplicate) return duplicate.response;
                }

                const createdByOtherClient = await transaction.file.findFirst({
                    where: { projectId: id, fileName, deletedAt: null }
                });
                if (createdByOtherClient) {
                    const conflict = new Error("VERSION_CONFLICT");
                    conflict.code = "VERSION_CONFLICT";
                    conflict.currentVersion = createdByOtherClient.serverVersion;
                    conflict.fileId = createdByOtherClient.id;
                    throw conflict;
                }

                await s3Upload.send(new PutObjectCommand({
                    Bucket: process.env.S3_BUCKET,
                    Key: objectKey,
                    Body: body,
                    ContentType: "application/json"
                }));

                const storageObject = await transaction.s3Object.create({
                    data: {
                        provider: "garage",
                        bucketName: process.env.S3_BUCKET,
                        objectKey,
                        endpoint: process.env.S3_PUBLIC_ENDPOINT
                    }
                });

                const fileEntry = await transaction.file.create({
                    data: {
                        project: { connect: { id } },
                        storageObject: { connect: { id: storageObject.id } },
                        uploadedBy: { connect: { id: req.user.id } },
                        fileName,
                        mimeType: "application/json",
                        fileSize: body.length,
                        status: "complete",
                        serverVersion: version
                    }
                });

                const result = {
                    fileId: fileEntry.id,
                    version,
                    status: "synced",
                    objectKey,
                    fileEntry
                };

                if (idempotencyKey) {
                    await transaction.syncMutation.create({
                        data: {
                            idempotencyKey,
                            fileId: fileEntry.id,
                            response: JSON.parse(JSON.stringify(result))
                        }
                    });
                }

                return result;
            }, { timeout: 30_000 });

            res.set("ETag", `"${response.version}"`);
            publishFileChange({
                tenantId: req.tenant.id,
                action: "updated",
                resourceType: "project-json",
                fileId: response.fileId,
                projectId: id,
                fileName,
                serverVersion: response.version
            });
            return res.json(response);
        } catch (error) {
            if (error?.code === "VERSION_CONFLICT") {
                return res.status(412).json({
                    error: "VERSION_CONFLICT",
                    fileId: error.fileId ?? null,
                    expectedVersion: expectedVersion ?? 0,
                    currentVersion: error.currentVersion ?? 1,
                    calculationSource: conflictCalculationSource
                });
            }
            throw error;
        }
    }


    /*
     * --------------------------------------------------
     * 4. File existiert bereits
     * --------------------------------------------------
     */

    const versionToMatch = expectedVersion ?? existingFile.serverVersion;

    if (existingFile.serverVersion !== versionToMatch) {
        return res.status(412).json({
            error: "VERSION_CONFLICT",
            fileId: existingFile.id,
            expectedVersion: versionToMatch,
            currentVersion: existingFile.serverVersion,
            calculationSource: conflictCalculationSource
        });
    }

    const nextVersion = versionToMatch + 1;
    const objectKey = `${prefix}/versions/${nextVersion}-${randomUUID()}-${fileName}`;

    try {
        const response = await prisma.$transaction(async transaction => {
            await lockProjectFiles(transaction, id);
            // Das bedingte Update sperrt die Dateizeile. Ein zweiter Client mit
            // derselben Basisversion erhaelt count=0 und laedt keinen Inhalt hoch.
            const claim = await transaction.file.updateMany({
                where: { id: existingFile.id, serverVersion: versionToMatch },
                data: { serverVersion: { increment: 1 } }
            });

            if (claim.count !== 1) {
                const conflict = new Error("VERSION_CONFLICT");
                conflict.code = "VERSION_CONFLICT";
                throw conflict;
            }

            await s3Upload.send(new PutObjectCommand({
                Bucket: process.env.S3_BUCKET,
                Key: objectKey,
                Body: body,
                ContentType: "application/json"
            }));

            const storageObject = await transaction.s3Object.create({
                data: {
                    provider: "garage",
                    bucketName: process.env.S3_BUCKET,
                    objectKey,
                    endpoint: process.env.S3_PUBLIC_ENDPOINT
                }
            });

            const fileEntry = await transaction.file.update({
                where: { id: existingFile.id },
                data: {
                    fileName,
                    storageObjectId: storageObject.id,
                    mimeType: "application/json",
                    fileSize: body.length,
                    status: "complete"
                }
            });

            await collectUnusedProjectObjects(transaction, [existingFile.storageObject.id]);

            const result = {
                fileId: fileEntry.id,
                version: nextVersion,
                status: "synced",
                objectKey,
                fileEntry
            };

            if (idempotencyKey) {
                await transaction.syncMutation.create({
                    data: {
                        idempotencyKey,
                        fileId: fileEntry.id,
                        response: JSON.parse(JSON.stringify(result))
                    }
                });
            }

            return result;
        }, { timeout: 30_000 });

        res.set("ETag", `"${response.version}"`);
        publishFileChange({
            tenantId: req.tenant.id,
            action: "updated",
            resourceType: "project-json",
            fileId: response.fileId,
            projectId: id,
            fileName,
            serverVersion: response.version
        });
        return res.json(response);
    } catch (error) {
        if (error?.code === "VERSION_CONFLICT") {
            if (idempotencyKey) {
                const duplicate = await prisma.syncMutation.findFirst({
                    where: { idempotencyKey }
                });
                if (duplicate) {
                    res.set("ETag", `"${duplicate.response.version}"`);
                    return res.status(200).json(duplicate.response);
                }
            }
            const current = await prisma.file.findFirst({
                where: { id: existingFile.id },
                select: { serverVersion: true }
            });

            return res.status(412).json({
                error: "VERSION_CONFLICT",
                fileId: existingFile.id,
                expectedVersion: versionToMatch,
                currentVersion: current?.serverVersion ?? existingFile.serverVersion,
                calculationSource: conflictCalculationSource
            });
        }

        throw error;
    }

}

export const getOfflineProjects = async (req, res) => {
    const mode = req.query.mode === "active" ? "active" : "selected";
    const requestedIds = String(req.query.projectIds || "")
        .split(",")
        .map(value => value.trim())
        .filter(Boolean);
    const privileged = ["admin", "manager"].includes(req.user?.role);

    const projects = await prisma.project.findMany({
        where: {
            deletedAt: null,
            ...(privileged ? {} : {
                OR: [
                    { status: "active" },
                    { createdById: req.user.id }
                ]
            }),
            ...(mode === "active"
                ? { status: "active" }
                : { id: { in: requestedIds } })
        },
        include: {
            managementStage,
            customer: {
                include: {
                    addresses: { where: { deletedAt: null } }
                }
            },
            files: {
                where: { deletedAt: null },
                select: {
                    id: true,
                    projectId: true,
                    fileName: true,
                    originalName: true,
                    mimeType: true,
                    fileSize: true,
                    category: true,
                    status: true,
                    serverVersion: true,
                    updatedAt: true
                }
            },
            storage: true,
            communications: { where: { deletedAt: null } },
            appointments: { where: { deletedAt: null } },
            timeEntries: true
        },
        orderBy: { title: "asc" }
    });

    const materials = await readMaterialCatalog(prisma);

    return res.json({
        schemaVersion: 1,
        downloadedAt: new Date().toISOString(),
        projects,
        materials
    });
};
