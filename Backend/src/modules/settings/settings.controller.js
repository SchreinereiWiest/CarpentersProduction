import { randomUUID } from "node:crypto";
import prisma from "../../infrastructure/database/prisma.js";
import { getTenantId } from "../../infrastructure/database/tenant-context.js";
import {s3Download, s3Upload} from "../../infrastructure/storage/s3.js"
import {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
    DeleteObjectCommand
} from "@aws-sdk/client-s3";
import {
    getSignedUrl
} from "@aws-sdk/s3-request-presigner";
import { publishFileChange } from "../files/file-change-events.service.js";
import { companySettingsFile, saveCompanySchedule } from "../time-tracking/company-work-schedule.js";
import { enqueueStorageDeletions } from "../../infrastructure/storage/storage-deletion.service.js";
import { normalizeEticketSettings } from "../../../../Engine/src/eticket/index.js";

export const getSettingsData = async (req, res) => {

    // The response can contain a short-lived presigned S3 URL. It must never
    // be reused from a browser or intermediary HTTP cache after it expires.
    res.set("Cache-Control", "no-store");

    const {name} = req.params;

    let fileName = "";

    switch(name) {
        case "cabinet": 
        fileName = "settings-cabinet.json";
        break;

        case "cabinetPreset":
        fileName = "settings-cabinetPreset.json";
        break;

        case "functionPreset":
        fileName = "settings-functionPreset.json";
        break;

        case "nesting": 
        fileName = "settings-nesting.json";
        break;

        case "cnc":
        fileName = "settings-cnc.json";
        break;

        case "cache":
        fileName = "settings-cache.json";
        break;

        case "company":
        fileName = "settings-company.json";
        break;

      default:
        return res.status(400).json({
            message: "Invalid settings name"
        });
    }

    try {

        const file = await prisma.file.findFirst({

            where: {
                fileName: fileName,
                deletedAt: null
            },
            include: {
                storageObject: true
            }
        });


        // Datei existiert bereits
        if (file) {

            const command = new GetObjectCommand({
                    Bucket: process.env.S3_BUCKET,
                    Key: file.storageObject.objectKey
                    });
            
            const downloadUrl = await getSignedUrl(
            s3Download,
            command,
            {
                expiresIn: 900
            }
            );

            res.set("ETag", `"${file.serverVersion}"`);
            return res.json({
                exists: true,
                downloadUrl,
                fileId: file.id,
                serverVersion: file.serverVersion,
                updatedAt: file.updatedAt,
            });
        }

        // Datei existiert noch nicht
        return res.json({
            exists: false
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            message: "Generated project data could not be loaded"
        });

    }

};


export async function createSettingsData(req,res){

    const {name } = req.params;

    let fileName = "";

    switch(name) {
        case "cabinet": 
        fileName = "settings-cabinet.json";
        break;

        case "cabinetPreset":
        fileName = "settings-cabinetPreset.json";
        break;

        case "functionPreset":
        fileName = "settings-functionPreset.json";
        break;

        case "nesting": 
        fileName = "settings-nesting.json";
        break;

        case "cnc":
        fileName = "settings-cnc.json";
        break;

        case "cache":
        fileName = "settings-cache.json";
        break;

        case "company":
        fileName = "settings-company.json";
        break;

      default:
        return res.status(400).json({
            message: "Invalid settings name"
        });
    }

    if (name === "cnc" && req.body?.eticket) {
        req.body.eticket = normalizeEticketSettings(req.body.eticket);
    }

    if (name === "company") return saveCompanySettings(req, res, fileName);

    const prefix = `tenants/${getTenantId()}/settings`;
    const objectKey = `${prefix}/${fileName}`;


    /*
     * JSON-Daten aus dem Request
     */
    const jsonContent = JSON.stringify(req.body);

    const body = Buffer.from(jsonContent, "utf-8");


    /*
     * --------------------------------------------------
     * 1. Datei direkt zu Garage hochladen
     * --------------------------------------------------
     */

    const command = new PutObjectCommand({

        Bucket: process.env.S3_BUCKET,

        Key: objectKey,

        Body: body,

        ContentType: "application/json"

    });


    await s3Upload.send(command);


    /*
     * --------------------------------------------------
     * 2. Prüfen, ob bereits ein File-Eintrag existiert
     * --------------------------------------------------
     */

    const existingFile = await prisma.file.findFirst({

        where: {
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

        const storageObject =
            await prisma.s3Object.create({

                data: {

                    provider: "garage",

                    bucketName:
                        process.env.S3_BUCKET,

                    objectKey:

                        objectKey,

                    endpoint:
                        process.env.S3_PUBLIC_ENDPOINT

                }

            });

        const fileEntry =
            await prisma.file.create({

                data: {

                    storageObject: {
                        connect: {
                            id: storageObject.id
                        }
                    },

                    fileName:
                        fileName,

                    mimeType:
                        "application/json",

                    fileSize:
                        body.length,

                    status:
                        "complete"

                }

            });

        publishFileChange({
            tenantId: req.tenant.id,
            action: "updated",
            resourceType: "global-setting",
            fileId: fileEntry.id,
            fileName,
            cacheFile: fileName,
            serverVersion: fileEntry.serverVersion
        });


        return res.json({

            success: true,

            objectKey,

            fileEntry

        });

    }


    /*
     * --------------------------------------------------
     * 4. File existiert bereits
     * --------------------------------------------------
     */

    const storageObject =
        await prisma.s3Object.update({

            where: {
                id: existingFile.storageObject.id
            },

            data: {

                provider:
                    "garage",

                bucketName:
                    process.env.S3_BUCKET,

                objectKey:
                    objectKey,

                endpoint:
                    process.env.S3_PUBLIC_ENDPOINT

            }

        });


    const fileEntry =
        await prisma.file.update({

            where: {
                id: existingFile.id
            },

            data: {

                fileName:
                    fileName,

                mimeType:
                    "application/json",

                fileSize:
                    body.length,

                status:
                    "complete",

                serverVersion: {
                    increment: 1
                }

            }

        });

    publishFileChange({
        tenantId: req.tenant.id,
        action: "updated",
        resourceType: "global-setting",
        fileId: fileEntry.id,
        fileName,
        cacheFile: fileName,
        serverVersion: fileEntry.serverVersion
    });


    return res.json({

        success: true,

        objectKey,

        fileEntry

    });

}

async function saveCompanySettings(req, res, fileName) {
    const retentionYears = req.body?.workTimeRetentionYears ?? 2;
    if (!Number.isSafeInteger(retentionYears) || retentionYears < 2) {
        return res.status(400).json({ message: "Die Aufbewahrungsfrist für Arbeitszeitdaten beträgt mindestens zwei Jahre." });
    }
    const lockKey = `company-settings:${getTenantId()}`;
    const objectKey = `tenants/${getTenantId()}/settings/${randomUUID()}/${fileName}`;
    const body = Buffer.from(JSON.stringify(req.body), "utf-8");
    const fileEntry = await prisma.$transaction(async db => {
        await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))::text`;
        const current = await companySettingsFile(db);
        await saveCompanySchedule(db, current, req.body);
        await s3Upload.send(new PutObjectCommand({
            Bucket: process.env.S3_BUCKET, Key: objectKey, Body: body, ContentType: "application/json"
        }));
        const storage = {
            provider: "garage", bucketName: process.env.S3_BUCKET, objectKey, endpoint: process.env.S3_PUBLIC_ENDPOINT
        };
        const file = { fileName, mimeType: "application/json", fileSize: body.length, status: "complete" };
        if (current?.storageObject) {
            const previous = current.storageObject;
            await db.s3Object.update({ where: { id: previous.id }, data: storage });
            const updated = await db.file.update({
                where: { id: current.id }, data: { ...file, serverVersion: { increment: 1 } }
            });
            const references = await db.s3Object.count({ where: { bucketName: previous.bucketName, objectKey: previous.objectKey } });
            if (!references) await enqueueStorageDeletions(db, [previous]);
            return updated;
        }
        const { id } = await db.s3Object.create({ data: storage });
        return db.file.create({ data: { ...file, storageObject: { connect: { id } } } });
    }, { timeout: 20_000 });
    publishFileChange({
        tenantId: req.tenant.id, action: "updated", resourceType: "global-setting",
        fileId: fileEntry.id, fileName, cacheFile: fileName, serverVersion: fileEntry.serverVersion
    });
    return res.json({ success: true, objectKey, fileEntry });
}
