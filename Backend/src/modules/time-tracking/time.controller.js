import prisma, { systemPrisma } from "../../infrastructure/database/prisma.js";
import { getTenantId } from "../../infrastructure/database/tenant-context.js";
import {s3Download, s3Upload} from "../../infrastructure/storage/s3.js"
import {
    PutObjectCommand,
    GetObjectCommand
} from "@aws-sdk/client-s3";
import { publishFileChange } from "../files/file-change-events.service.js";
import { enqueueStorageDeletions, processStorageDeletions } from "../../infrastructure/storage/storage-deletion.service.js";
import {
    getSignedUrl
} from "@aws-sdk/s3-request-presigner";
import {
    normalizeTimeEntryTiming,
    TimeEntryTimingError
} from "./time-entry-timing.js";
import { effectiveProjectTime } from "./effective-project-time.js";
import { buildTimeStorageObjectKey, buildTimeWeekFileName } from "./time-storage.js";

const mayManageOtherUsers = user => ["admin", "manager"].includes(user?.role);
const requestedUserId = async req => {
    const userId = String(mayManageOtherUsers(req.user) ? (req.body.userId || req.user.id) : req.user.id);
    const membership = await systemPrisma.tenantMembership.findFirst({
        where: {
            tenantId: req.tenant.id,
            userId,
            isActive: true,
            user: { isActive: true, deletedAt: null }
        },
        select: { id: true }
    });
    if (!membership) {
        const error = new Error("Mitarbeiter wurde in diesem Unternehmen nicht gefunden.");
        error.statusCode = 404;
        throw error;
    }
    return userId;
};

export const startTime = async (req, res) => {

    try {
        const entry = await prisma.timeEntry.create({

            data: {

                project: {
                    connect: {
                        id: req.params.id
                    }
                },

                user: {
                    connect: {
                        id: await requestedUserId(req)
                    }
                },

                workType: req.body.workType,

                customWorkType: req.body.customWorkType?.trim() || null,

                startedAt: new Date(),
            }

        });

        return res.status(201).json(entry);
    }

    catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({ error: "USER_NOT_IN_TENANT", message: error.message });
        console.error(error);
        res.status(500).json({ error: "Internal server error" });
    }

}


export const stopTime = async (req, res) => {

    try {
        const entry = await prisma.timeEntry.findUnique({
    where:{
        id:req.params.id
    }
        });
        let duration = 0
        try {
        duration =
            Math.floor(
                (Date.now()-entry.startedAt.getTime())/1000/60
            );
        } catch {
            duration = 1;
        }

        const updatedEntry = await prisma.timeEntry.update({

            where:{
                id:req.params.id
            },

            data:{

                endedAt:new Date(),

                duration: Math.max(1, duration)

            }

        });

        return res.status(200).json(updatedEntry);
    }

    catch (error) {
        console.error(error);
        res.status(500).json({ error: "Internal server error" });
    }

}


export const getTime = async (req, res) => {

    try {
        const entries = await prisma.$transaction(async db => effectiveProjectTime(db, await db.timeEntry.findMany({

            where:{
                projectId:req.params.id
            },

            include: {
                user: {
                    select: {
                        firstName: true,
                        lastName: true,
                        login: true
                    }
                }
            },

            orderBy:{
                createdAt:"desc"
            }

        })), { isolationLevel: "RepeatableRead" });

    return res.json(entries);
    }

    catch (error) {
        console.error(error);
        res.status(500).json({ error: "Internal server error" });
    }

}


export const getDayEntrys = async (req, res) => {

    const [year, month, day] = req.params.date
        .split("-")
        .map(Number);

    const startOfDay = new Date(year, month - 1, day);
    startOfDay.setHours(0, 0, 0, 0);

    const startOfNextDay = new Date(year, month - 1, day + 1);
    startOfNextDay.setHours(0, 0, 0, 0);

    console.log(startOfDay, startOfNextDay);
    
    try {

        const entries = await prisma.timeEntry.findMany({
            where: {
                ...(!mayManageOtherUsers(req.user) ? { userId: req.user.id } : {}),
                startedAt: {
                    gte: startOfDay,
                    lt: startOfNextDay
                }
            },

            orderBy: {
                startedAt: "asc"
            }
        });

        console.log(entries);

        return res.json(entries);

    } catch (error) {

        console.error(error);

        return res.status(500).json({
            error: "Internal server error"
        });
    }
};



export const getOpenEntrys = async (req, res) => {

    try {
        const entries = await prisma.timeEntry.findMany({

            where:{
                startedAt: null,
                userId: req.user.id
            },

            include: {
                project: {
                    select: {
                        id: true,
                        title: true
                    }
                }
            },

            orderBy:{
                createdAt:"desc"
            }

        });

    return res.json(entries);
    }

    catch (error) {
        console.error(error);
        res.status(500).json({ error: "Internal server error" });
    }

}


export const newTime = async (req, res) => {

    try {

        const timing = normalizeTimeEntryTiming(req.body);

        const entry = await prisma.timeEntry.create({

            data: {

                projectId: req.authorizedProject?.id ?? null,

                userId: await requestedUserId(req),

                workType: req.body.workType,

                customWorkType: req.body.customWorkType?.trim() || null,

                ...timing,

            }

        });

        console.log(entry);

        return res.status(201).json(entry);
    }

    catch (error) {
        if (error instanceof TimeEntryTimingError) {
            return res.status(400).json({ error: "INVALID_TIME_ENTRY", message: error.message });
        }
        if (error.statusCode) return res.status(error.statusCode).json({ error: "USER_NOT_IN_TENANT", message: error.message });
        console.error(error);
        res.status(500).json({ error: "Internal server error" });
    }

}


export const manualTime = async (req, res) => {

    try {

        const timing = normalizeTimeEntryTiming(req.body, { allowDurationOnly: true });

        const entry = await prisma.timeEntry.create({

            data: {

                project: {
                    connect: {
                        id: req.params.id
                    }
                },

                user: {
                    connect: {
                        id: await requestedUserId(req)
                    }
                },

                workType: req.body.workType,

                customWorkType: req.body.customWorkType?.trim() || null,

                ...timing,

            }

        });

        console.log(entry);

        return res.status(201).json(entry);
    }

    catch (error) {
        if (error instanceof TimeEntryTimingError) {
            return res.status(400).json({ error: "INVALID_TIME_ENTRY", message: error.message });
        }
        if (error.statusCode) return res.status(error.statusCode).json({ error: "USER_NOT_IN_TENANT", message: error.message });
        console.error(error);
        res.status(500).json({ error: "Internal server error" });
    }

}


export const assignTimeEntry = async (req, res) => {

    try {

        const existingEntry = await prisma.timeEntry.findUnique({
            where: { id: req.params.id }
        });

        if (!existingEntry) {
            return res.status(404).json({ error: "Time entry not found" });
        }

        if (existingEntry.userId !== req.user.id && !mayManageOtherUsers(req.user)) {
            return res.status(403).json({ error: "Not authorized" });
        }

        if (existingEntry.startedAt) {
            return res.status(409).json({ error: "Time entry is already assigned" });
        }

        const rawSegments = Array.isArray(req.body.segments)
            ? req.body.segments
            : [{
                startTime: req.body.startTime,
                endTime: req.body.endTime,
                duration: existingEntry.duration
            }];

        if (rawSegments.length < 1) {
            return res.status(400).json({ error: "At least one time segment is required" });
        }

        const segments = rawSegments.map(segment => ({
            startedAt: new Date(segment.startTime),
            endedAt: new Date(segment.endTime),
            duration: Number(segment.duration)
        }));

        const invalidSegment = segments.some(segment => {
            const elapsedMinutes = (
                segment.endedAt.getTime() - segment.startedAt.getTime()
            ) / 60000;

            return (
                Number.isNaN(segment.startedAt.getTime()) ||
                Number.isNaN(segment.endedAt.getTime()) ||
                segment.endedAt <= segment.startedAt ||
                !Number.isInteger(segment.duration) ||
                segment.duration <= 0 ||
                elapsedMinutes !== segment.duration
            );
        });

        const assignedDuration = segments.reduce(
            (sum, segment) => sum + segment.duration,
            0
        );

        const sorted = [...segments].sort((a, b) => a.startedAt - b.startedAt);
        const overlap = sorted.some((segment, index) => index > 0 && sorted[index - 1].endedAt > segment.startedAt);
        if (invalidSegment || overlap || assignedDuration !== existingEntry.duration) {
            return res.status(400).json({ error: "Invalid time segments" });
        }

        const entries = await prisma.$transaction(async transaction => {
            const [firstSegment, ...remainingSegments] = segments;

            const updated = await transaction.timeEntry.updateMany({
                where: { id: existingEntry.id, startedAt: null, duration: existingEntry.duration },
                data: {
                    startedAt: firstSegment.startedAt,
                    endedAt: firstSegment.endedAt,
                    duration: firstSegment.duration
                }
            });

            if (!updated.count) return null;
            const firstEntry = await transaction.timeEntry.findUnique({ where: { id: existingEntry.id } });

            const splitEntries = [];

            for (const segment of remainingSegments) {
                const splitEntry = await transaction.timeEntry.create({
                    data: {
                        projectId: existingEntry.projectId,
                        userId: existingEntry.userId,
                        workType: existingEntry.workType,
                        customWorkType: existingEntry.customWorkType,
                        startedAt: segment.startedAt,
                        endedAt: segment.endedAt,
                        duration: segment.duration,
                        note: existingEntry.note
                    }
                });

                splitEntries.push(splitEntry);
            }

            return [firstEntry, ...splitEntries];
        });

        if (!entries) return res.status(409).json({ error: "Time entry is already assigned" });
        return res.json({
            entries,
            split: entries.length > 1
        });

    } catch (error) {

        console.error(error);
        return res.status(500).json({ error: "Internal server error" });

    }

}


export const updateTimeEntry = async (req, res) => {

    try {

        const existingEntry = await prisma.timeEntry.findUnique({
            where: { id: req.params.id }
        });

        if (!existingEntry) {
            return res.status(404).json({ error: "Time entry not found" });
        }

        if (existingEntry.userId !== req.user.id && !mayManageOtherUsers(req.user)) {
            return res.status(403).json({ error: "Not authorized" });
        }

        const entry = await prisma.$transaction(async db => {
            const lock = `employee-time:${getTenantId()}:${existingEntry.userId}`;
            await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))::text`;
            const before = await db.timeEntry.findFirst({ where: { id: existingEntry.id } });
            if (!before) return null;
            const sameTiming = before.startedAt && before.endedAt && req.body.duration == null &&
                +before.startedAt === Date.parse(req.body.startTime) && +before.endedAt === Date.parse(req.body.endTime);
            const allowSeconds = Boolean((+before.startedAt % 60_000) || (+before.endedAt % 60_000));
            const timing = sameTiming ? {} : normalizeTimeEntryTiming(req.body, { allowSeconds });
            const updated = await db.timeEntry.update({
                where: { id: before.id },
                data: {
                    projectId: req.body.projectId === undefined ? undefined : (req.authorizedProject?.id ?? null),
                    workType: req.body.workType,
                    customWorkType: req.body.customWorkType?.trim() || null,
                    ...timing
                }
            });
            await db.auditLog.create({ data: {
                actorUserId: req.user.id, action: "project-time.update", entityType: "timeEntry", entityId: before.id,
                metadata: JSON.parse(JSON.stringify({ before, after: updated }))
            } });
            return updated;
        });
        if (!entry) return res.status(404).json({ error: "Time entry not found" });
        return res.json(entry);

    } catch (error) {

        if (error instanceof TimeEntryTimingError) {
            return res.status(400).json({ error: "INVALID_TIME_ENTRY", message: error.message });
        }

        if (error.code === "P2025") {
            return res.status(404).json({ error: "Time entry not found" });
        }

        console.error(error);
        return res.status(500).json({ error: "Internal server error" });

    }

}


export const getGeneratedTimeData = async (req, res) => {

    const { id } = req.params;
    const {date} = req.params;

    
    const fileName = buildTimeWeekFileName(date);
        

    try {

        const file = await prisma.file.findFirst({

            where: {
                uploadedById: id,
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


export async function createGeneratedTimeData(req,res){

    const { id, date} = req.params;
    
    const fileName = buildTimeWeekFileName(date);
    const objectKey = buildTimeStorageObjectKey({
        tenantId: getTenantId(),
        userId: id,
        date
    });

    // Vor dem Upload laden, damit ein eventuell noch referenzierter Legacy-Key
    // (Time/<user>/...) nach der atomaren Umschaltung gezielt entfernt wird.
    const existingFile = await prisma.file.findFirst({
        where: {
            uploadedById: id,
            fileName,
            deletedAt: null
        },
        include: { storageObject: true }
    });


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

                    uploadedBy: {
                        connect: {
                            id: id
                        }
                    },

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
            resourceType: "time-json",
            fileId: fileEntry.id,
            fileName,
            cacheFile: `weekData:${id}:${date}`,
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

    const oldObject = existingFile.storageObject.objectKey !== objectKey
        ? {
            bucketName: existingFile.storageObject.bucketName || process.env.S3_BUCKET,
            objectKey: existingFile.storageObject.objectKey
        }
        : null;
    const { fileEntry, objectToDelete } = await prisma.$transaction(async transaction => {
        await transaction.s3Object.update({
            where: { id: existingFile.storageObject.id },
            data: {
                provider: "garage",
                bucketName: process.env.S3_BUCKET,
                objectKey,
                endpoint: process.env.S3_PUBLIC_ENDPOINT
            }
        });
        const updated = await transaction.file.update({
            where: { id: existingFile.id },
            data: {
                fileName,
                mimeType: "application/json",
                fileSize: body.length,
                status: "complete",
                serverVersion: { increment: 1 }
            }
        });
        let objectToDelete = null;
        if (oldObject) {
            const remainingReferences = await transaction.s3Object.count({
                where: {
                    bucketName: oldObject.bucketName,
                    objectKey: oldObject.objectKey
                }
            });
            if (remainingReferences === 0) {
                await enqueueStorageDeletions(transaction, [oldObject]);
                objectToDelete = oldObject;
            }
        }
        return { fileEntry: updated, objectToDelete };
    });

    if (objectToDelete) {
        void processStorageDeletions([objectToDelete]).catch(error => {
            console.error("Immediate legacy time storage cleanup failed:", error);
        });
    }

    publishFileChange({
        tenantId: req.tenant.id,
        action: "updated",
        resourceType: "time-json",
        fileId: fileEntry.id,
        fileName,
        cacheFile: `weekData:${id}:${date}`,
        serverVersion: fileEntry.serverVersion
    });


    return res.json({

        success: true,

        objectKey,

        fileEntry

    });

}

export async function deleteTimeEntry(req, res) {
    const deleted = await prisma.$transaction(async db => {
        const before = await db.timeEntry.findFirst({
            where: { id: req.params.id, ...(!mayManageOtherUsers(req.user) ? { userId: req.user.id } : {}) }
        });
        if (!before) return false;
        const result = await db.timeEntry.deleteMany({ where: { id: before.id } });
        if (!result.count) return false;
        await db.auditLog.create({ data: {
            actorUserId: req.user.id, action: "project-time.delete", entityType: "timeEntry", entityId: before.id,
            metadata: JSON.parse(JSON.stringify({ before }))
        } });
        return true;
    });
    return deleted ? res.status(204).end() : res.status(404).json({ message: "Projektzeit wurde nicht gefunden." });
}
