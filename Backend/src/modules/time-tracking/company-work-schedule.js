import { GetObjectCommand } from "@aws-sdk/client-s3";
import { addDays, berlinDate, dateAtUtc } from "../../../../Engine/src/time-tracking/berlin.js";
import { normalizeCompanyWorkSchedule } from "../../../../Engine/src/time-tracking/work-schedule.js";
import { s3Download } from "../../infrastructure/storage/s3.js";

const baseline = dateAtUtc("2000-01-01");
export const companySettingsFileName = "settings-company.json";

export function companySettingsFile(db) {
    return db.file.findFirst({
        where: { fileName: companySettingsFileName, projectId: null, customerId: null, deletedAt: null },
        include: { storageObject: true }
    });
}

async function settingsFromFile(file) {
    if (!file?.storageObject) return {};
    const { bucketName, objectKey } = file.storageObject;
    const { Body } = await s3Download.send(new GetObjectCommand({
        Bucket: bucketName || process.env.S3_BUCKET, Key: objectKey
    }));
    return JSON.parse(await Body.transformToString("utf-8"));
}

export async function companySchedules(db, through) {
    const versions = await db.companyWorkSchedule.findMany({
        where: { effectiveFrom: { lte: through } }, orderBy: { effectiveFrom: "desc" }
    });
    if (versions.length) return versions;
    const file = await companySettingsFile(db);
    return [{
        id: file ? `${file.id}:${file.serverVersion}` : "company-default",
        effectiveFrom: baseline, settings: normalizeCompanyWorkSchedule(await settingsFromFile(file))
    }];
}

export async function saveCompanySchedule(db, before, input) {
    const existing = await db.companyWorkSchedule.findFirst({ orderBy: { effectiveFrom: "desc" } });
    const settings = normalizeCompanyWorkSchedule(input);
    let initial = existing;
    if (!initial) {
        initial = await db.companyWorkSchedule.create({
            data: { effectiveFrom: baseline, settings: normalizeCompanyWorkSchedule(await settingsFromFile(before)) }
        });
    }
    if (JSON.stringify(normalizeCompanyWorkSchedule(initial.settings)) === JSON.stringify(settings)) return;
    const effectiveFrom = dateAtUtc(addDays(berlinDate(new Date()), 1));
    if (+initial.effectiveFrom === +effectiveFrom) {
        await db.companyWorkSchedule.update({ where: { id: initial.id }, data: { settings } });
    } else {
        await db.companyWorkSchedule.create({ data: { effectiveFrom, settings } });
    }
}
