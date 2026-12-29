import {
    PutObjectCommand,
    GetObjectCommand
} from "@aws-sdk/client-s3";
import crypto from "crypto";

import prisma from "../infrastructure/database/prisma.js";

import { s3Upload } from "../infrastructure/storage/s3.js"
import { enqueueStorageDeletions, processStorageDeletions } from "../infrastructure/storage/storage-deletion.service.js";
import { getTenantId } from "../infrastructure/database/tenant-context.js";
import { publishFileChange } from "../modules/files/file-change-events.service.js";
import { enqueueLocalDocumentQrInspection } from "../modules/paperless/paperless-qr.service.js";

import { collectUnusedProjectObjects, lockProjectFiles, rememberDeletedFileVersion } from "../modules/projects/project-file-versions.js";

async function getCustomerUploadByRequest(requestId) {
    return prisma.file.findUnique({
        where: { tenantId_uploadRequestId: { uploadRequestId: requestId } },
        include: { storageObject: { select: { objectKey: true } } }
    });
}

function reuseCustomerUpload(res, uploaded, customerId, file) {
    if (uploaded.customerId !== customerId || uploaded.deletedAt || uploaded.fileSize !== file.size || uploaded.mimeType !== file.mimetype) {
        return res.status(409).json({ message: "Diese Upload-ID gehört zu einer anderen oder gelöschten Datei." });
    }
    const { storageObject, ...fileEntry } = uploaded;
    return res.json({ success: true, objectKey: storageObject.objectKey, fileEntry });
}

export async function createUpload(req, res) {

    const customerId = req.authorizedCustomer?.id;
    const uploadRequestId = customerId ? req.body.requestId : undefined;
    let storageObject;
    try {

        /*
         * Datei aus multipart/form-data
         */
        const file = req.file;

        if (!file) {
            return res.status(400).json({
                error: "No file uploaded"
            });
        }


        /*
         * Formulardaten
         */
        const {
            entityId,
            entity,
            fileName,
            mimeType,
        } = req.body;

        const parsedFileSize = file.size;
        if (uploadRequestId) {
            const previous = await getCustomerUploadByRequest(uploadRequestId);
            if (previous) return reuseCustomerUpload(res, previous, customerId, file);
        }


        /*
         * S3-Prefix bestimmen
         */
        let prefix = "";

        switch (entity) {

            case "project":
                prefix = `projects/${entityId}`;
                break;

            case "customer":
                prefix = `customers/${req.authorizedCustomer.id}`;
                break;

            case "shop":
                prefix = "settings/shop-images";
                break;

            case "management":
                prefix = "management/documents";
                break;

            default:
                return res.status(400).json({
                    error: "Invalid entity type"
                });
        }


        /*
         * Eindeutigen Dateinamen erzeugen
         */
        const objectId = `${crypto.randomUUID()}-${fileName}`;

        const objectKey = `tenants/${getTenantId()}/${prefix}/${objectId}`;


        /*
         * --------------------------------------------------
         * 1. S3Object in Datenbank anlegen
         * --------------------------------------------------
         */

        storageObject = await prisma.s3Object.create({

            data: {

                provider: "garage",

                bucketName:
                    process.env.S3_BUCKET,

                objectKey,

                endpoint:
                    process.env.S3_PUBLIC_ENDPOINT,

            },

        });


        /*
         * --------------------------------------------------
         * 2. File-Eintrag in Datenbank anlegen
         * --------------------------------------------------
         */




        /*
         * --------------------------------------------------
         * 3. Datei zu Garage hochladen
         * --------------------------------------------------
         */

        const command = new PutObjectCommand({

            Bucket:
                process.env.S3_BUCKET,

            Key:
                objectKey,

            Body:
                file.buffer,

            ContentType:
                mimeType || file.mimetype,

        });


        await s3Upload.send(command);


        /*
         * --------------------------------------------------
         * 4. Upload erfolgreich -> Status aktualisieren
         * --------------------------------------------------
         */

        const fileEntry = await prisma.$transaction(async transaction => {
            if (entity === "project") await lockProjectFiles(transaction, entityId);
            const createdFile = await transaction.file.create({
                data: {
                    projectId: entity === "project" ? entityId : null,
                    customerId: entity === "project"
                        ? req.authorizedProject.customerId
                        : entity === "customer"
                            ? req.authorizedCustomer.id
                            : null,
                    storageObjectId: storageObject.id,
                    uploadRequestId,
                    uploadedById: req.user.id,
                    fileName,
                    originalName: entity === "customer" ? req.body.originalName || null : undefined,
                    mimeType: mimeType || file.mimetype,
                    fileSize: parsedFileSize,
                    // uploadCategory is set by a dedicated, role-protected route.
                    // Never trust a category sent directly by the client.
                    category: entity === "shop" ? "shop" : req.uploadCategory ?? null,
                    status: "completed",
                },
            });

            const attachment = req.attachShopFile ? await req.attachShopFile(transaction, createdFile) : null;
            return { ...createdFile, ...(attachment ? { attachment } : {}) };
        });

        publishFileChange({
            tenantId: req.tenant.id,
            action: "updated",
            resourceType: "asset",
            fileId: fileEntry.id,
            projectId: fileEntry.projectId,
            fileName: fileEntry.fileName,
            serverVersion: fileEntry.serverVersion
        });

        if (fileEntry.category === "management-document") {
            try {
                await enqueueLocalDocumentQrInspection(fileEntry.id);
            } catch (qrError) {
                console.error("Local document QR inspection could not be queued:", qrError);
                await prisma.file.update({
                    where: { id: fileEntry.id },
                    data: { status: "qr-failed" }
                });
            }
        }


        /*
         * --------------------------------------------------
         * 5. Antwort an Frontend
         * --------------------------------------------------
         */

        return res.json({

            success: true,

            objectKey,

            fileEntry: fileEntry

        });

    }
    catch (error) {
        if ((customerId || req.attachShopFile) && storageObject) {
            try {
                await prisma.$transaction(async transaction => {
                    const removed = await transaction.s3Object.deleteMany({
                        where: { id: storageObject.id, files: { none: {} } }
                    });
                    if (removed.count) await enqueueStorageDeletions(transaction, [storageObject]);
                });
                if (uploadRequestId && error.code === "P2002") {
                    const previous = await getCustomerUploadByRequest(uploadRequestId);
                    if (previous) return reuseCustomerUpload(res, previous, customerId, req.file);
                }
                if (req.findExistingShopAttachment && error.code === "P2002") {
                    const attachment = await req.findExistingShopAttachment();
                    if (attachment) return res.json({ success: true, fileEntry: { attachment } });
                }
            } catch (cleanupError) {
                console.error("Cleanup after customer upload failed:", cleanupError);
            }
        }

        console.error(
            "S3 upload failed:",
            error
        );

        if (req.attachShopFile) {
            return res.status(error.statusCode || 500).json({
                error: error.statusCode ? error.message : "Die Datei konnte nicht gespeichert werden."
            });
        }
        return res.status(500).json({

            error:
                "File upload failed",

            message: customerId ? "Die Datei konnte nicht in Carpenters gespeichert werden." : error.message

        });

    }

}


export async function createDownloadUrl(req, res) {
    console.log(req.params.id);
    try {

        const file = await prisma.file.findUnique({
            where: {
                id: req.params.id
            },
            include: {
                storageObject: true,
            },
        });


        if (!file) {
            return res.status(404).json({
                message: "File not found"
            });
        }



        // Assets werden ueber denselben HTTP-Ursprung ausgeliefert. Dadurch
        // funktionieren auch Installationen, deren interner Objektspeicher
        // keine vom Browser erreichbare (oder nur eine file://-) URL besitzt.
        const url = `/api/files/content/${file.id}?v=${file.serverVersion}`;

        res.set("Cache-Control", "private, no-store, max-age=0");
        res.set("Pragma", "no-cache");
        res.set("Expires", "0");
        res.json({
            url,
            fileId: file.id,
            projectId: file.projectId,
            mimeType: file.mimeType,
            serverVersion: file.serverVersion,
            updatedAt: file.updatedAt
        });


    } catch (error) {

        console.error(error);

        res.status(500).json({
            message: "Could not create download url"
        });
    }


}

export async function streamFileContent(req, res) {
    try {
        const file = await prisma.file.findUnique({
            where: { id: req.params.id },
            include: { storageObject: true, shopAttachment: { select: { type: true } } }
        });
        if (!file?.storageObject) {
            return res.status(404).json({ message: "File not found" });
        }

        const object = await s3Upload.send(new GetObjectCommand({
            Bucket: file.storageObject.bucketName || process.env.S3_BUCKET,
            Key: file.storageObject.objectKey
        }));
        res.set("Content-Type", object.ContentType || file.mimeType || "application/octet-stream");
        const directCustomerFile = req.authorizedFile?.customer && !req.authorizedFile.project && !req.authorizedFile.category;
        const disposition = directCustomerFile || file.shopAttachment?.type === "cad" ? "attachment" : "inline";
        res.set("Content-Disposition", `${disposition}; filename*=UTF-8''${encodeURIComponent(file.fileName || "datei")}`);
        res.set("Cache-Control", "private, no-store, max-age=0");
        res.set("X-Content-Type-Options", "nosniff");
        if (object.ContentLength != null) res.set("Content-Length", String(object.ContentLength));

        if (typeof object.Body?.pipe === "function") {
            object.Body.on("error", error => {
                console.error("File stream failed:", error);
                if (!res.headersSent) res.status(502).json({ message: "File stream failed" });
                else res.destroy(error);
            });
            object.Body.pipe(res);
            return;
        }

        if (typeof object.Body?.transformToByteArray === "function") {
            return res.send(Buffer.from(await object.Body.transformToByteArray()));
        }
        return res.status(502).json({ message: "File stream unavailable" });
    } catch (error) {
        console.error("File stream failed:", error);
        if (!res.headersSent) return res.status(500).json({ message: "Could not load file" });
        return res.destroy(error);
    }
}


export async function deleteFile(req, res) {

    try {

        const { fileId } = req.params;


        /*
         * --------------------------------------------------
         * 1. Datei aus Datenbank laden
         * --------------------------------------------------
         */

        const fileEntry = await prisma.file.findUnique({
            where: {
                id: fileId
            },
            include: {
                storageObject: true
            }
        });


        if (!fileEntry) {

            return res.status(404).json({
                error: "File not found"
            });

        }


        /*
         * Prüfen, ob ein S3-Objekt vorhanden ist
         */

        if (!fileEntry.storageObject) {

            return res.status(404).json({
                error: "Storage object not found"
            });

        }


        const { storageObject } = fileEntry;
        const objectsToDelete = await prisma.$transaction(async transaction => {
            if (fileEntry.projectId) await lockProjectFiles(transaction, fileEntry.projectId);
            const current = await transaction.file.findUnique({ where: { id: fileId } });
            if (!current) return [];
            if (current.projectId) await rememberDeletedFileVersion(transaction, current);
            await transaction.file.delete({ where: { id: fileId } });
            const orphanedObjects = await collectUnusedProjectObjects(transaction, [current.storageObjectId]);

            await transaction.auditLog.create({
                data: {
                    actorUserId: req.user.id,
                    action: "file.delete",
                    entityType: "File",
                    entityId: fileId,
                    metadata: { objectKey: storageObject.objectKey },
                    ipAddress: req.ip || null,
                    userAgent: req.get("user-agent") || null
                }
            });

            return orphanedObjects;
        });

        if (objectsToDelete.length) {
            void processStorageDeletions(objectsToDelete).catch(error => {
                console.error("Immediate storage deletion failed:", error);
            });
        }

        publishFileChange({
            tenantId: req.tenant.id,
            action: "deleted",
            resourceType: "asset",
            fileId: fileEntry.id,
            projectId: fileEntry.projectId,
            fileName: fileEntry.fileName,
            serverVersion: fileEntry.serverVersion
        });


        /*
         * --------------------------------------------------
         * 5. Antwort
         * --------------------------------------------------
         */

        return res.json({

            success: true,

            message: "File deleted successfully",

            fileId: fileId,

            objectKey: storageObject.objectKey,
            storageDeletionScheduled: objectsToDelete.length > 0

        });

    }
    catch (error) {

        console.error(
            "S3 delete failed:",
            error
        );


        return res.status(500).json({ error: "File deletion failed" });

    }

};
