import {
    getCachedGlobalFile,
    globalFileEntry,
    listCachedGlobalFiles,
    setCachedGlobalFile
} from "./indexed-db.js";
import { downloadFile, uploadJSONFile } from "../api/file-api.js";
import { OfflineResourceUnavailableError } from "../offline/offline-errors.js";
import { createUuid } from "../utils/uuid.js";
import { hasLocalJsonChanges, isFreshJson, queueJsonRefresh } from "./json-cache-refresh.js";
import {
    dismissOfflineNotice,
    pushOfflineNotice
} from "../offline/offline-status.js";

const ACTIVE_CACHE_WINDOW_MS = 60 * 60 * 1000;
const activeUploads = new Map();
const keyFor = file => `global:${file}`;
const isOffline = () => typeof navigator !== "undefined" && !navigator.onLine;
const isNetworkError = error => !error.response || error.code === "ERR_NETWORK";
const settingsPaths = new Map([
    ["settings-company.json", "/api/settings/company"],
    ["settings-cabinet.json", "/api/settings/cabinet"],
    ["settings-cabinetPreset.json", "/api/settings/cabinetPreset"],
    ["settings-functionPreset.json", "/api/settings/functionPreset"],
    ["settings-nesting.json", "/api/settings/nesting"],
    ["settings-cnc.json", "/api/settings/cnc"],
    ["settings-cache.json", "/api/settings/cache"]
]);

const sourcePathFor = entry => {
    if (entry.sourcePath) return entry.sourcePath;
    if (settingsPaths.has(entry.file)) return settingsPaths.get(entry.file);
    const weekMatch = String(entry.file).match(/^weekData:([^:]+):(\d{4}-\d{2}-\d{2})$/);
    return weekMatch ? `/api/time/downloadWeek/${weekMatch[1]}/${weekMatch[2]}` : null;
};

const publishUpdate = detail => {
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("s3-cache-updated", { detail }));
    }
};

const storeGlobalEntry = async ({
    file,
    data,
    version,
    fileId = null,
    sourcePath,
    uploadPath = null,
    syncStatus = "synced",
    localRevision = 0,
    mutationId = null,
    updatedLocallyAt = null,
    error = null,
    lastValidatedAt = Date.now(),
    retentionProtected = false
}) => {
    const entry = await setCachedGlobalFile({
        file,
        data,
        version,
        fileId,
        sourcePath,
        uploadPath,
        syncStatus,
        localRevision,
        mutationId,
        updatedLocallyAt,
        error,
        lastAccessedAt: Date.now(),
        lastValidatedAt,
        retentionProtected
    });
    if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("offline-cache-changed"));
    }
    return entry;
};

const refreshGlobalFile = ({ file, ...options }) => queueJsonRefresh({
    key: keyFor(file),
    ...options,
    buildEntry: ({ path, data, cached, metadata }) => globalFileEntry({
        file,
        data,
        version: metadata.serverVersion,
        fileId: metadata.fileId ?? cached?.fileId ?? null,
        sourcePath: path,
        lastAccessedAt: cached?.lastAccessedAt,
        retentionProtected: cached?.retentionProtected
    }),
    onChange: entry => {
        if (options.background) publishUpdate({ scope: "global", file, version: entry?.version, removed: !entry });
    }
});

const missingOfflineFile = file => {
    pushOfflineNotice({
        id: `missing-global:${file}`,
        type: "warning",
        title: "Offline-Inhalt nicht verfügbar",
        message: `${file} ist auf diesem Gerät nicht in der aktuellen Version verfügbar.`,
        persistent: false
    });
    throw new OfflineResourceUnavailableError(file);
};

export const getGlobalFile = async ({ file, loadFromServer }) => {
    const cached = await getCachedGlobalFile({ file });
    if (hasLocalJsonChanges(cached)) return cached.data;
    if (isOffline()) {
        if (cached && cached.lastValidatedAt !== 0) return cached.data;
        return missingOfflineFile(file);
    }
    if (isFreshJson(cached)) return cached.data;

    try {
        const { entry } = await refreshGlobalFile({ file, loadFromServer });
        return entry?.data ?? null;
    } catch (error) {
        if (!isNetworkError(error)) throw error;
        const latest = await getCachedGlobalFile({ file });
        if (latest && latest.lastValidatedAt !== 0) return latest.data;
        return missingOfflineFile(file);
    }
};

export const refreshCachedGlobalFiles = async ({
    force = false,
    includeInactive = false,
    redownload = false
} = {}) => {
    const result = { total: 0, refreshed: 0, failed: 0 };
    if (isOffline()) return result;
    const now = Date.now();
    const entries = await listCachedGlobalFiles();
    for (const cached of entries) {
        const sourcePath = sourcePathFor(cached);
        if (!sourcePath
            || hasLocalJsonChanges(cached)
            || (!force && !redownload && isFreshJson(cached))
            || (!includeInactive && now - (cached.lastAccessedAt ?? cached.cachedAt ?? 0) > ACTIVE_CACHE_WINDOW_MS)) continue;
        result.total += 1;
        try {
            await refreshGlobalFile({
                file: cached.file,
                force,
                redownload,
                background: true,
                loadFromServer: { download: downloadFile, path: sourcePath }
            });
            result.refreshed += 1;
        } catch {
            result.failed += 1;
        }
    }
    return result;
};

const sendGlobalEntry = async (entry, upload = uploadJSONFile) => {
    try {
        const response = await upload(entry.uploadPath ?? entry.sourcePath, entry.data);
        const version = response?.version ?? response?.fileEntry?.serverVersion ?? Date.now();
        const latest = await getCachedGlobalFile({ file: entry.file });

        if (latest?.mutationId && latest.mutationId !== entry.mutationId) {
            await storeGlobalEntry({
                ...latest,
                version,
                fileId: response?.fileId ?? response?.fileEntry?.id ?? latest.fileId ?? null,
                syncStatus: "pending",
                error: null
            });
            return { ...response, status: "superseded", data: latest.data };
        }

        await storeGlobalEntry({
            ...entry,
            version,
            fileId: response?.fileId ?? response?.fileEntry?.id ?? entry.fileId ?? null,
            syncStatus: "synced",
            lastValidatedAt: Date.now(),
            localRevision: 0,
            mutationId: null,
            updatedLocallyAt: null,
            error: null
        });
        dismissOfflineNotice(`global-sync-error:${entry.file}`);
        return { ...response, status: "synced", data: entry.data };
    } catch (error) {
        const pending = !error.response || error.code === "ERR_NETWORK" || isOffline();
        const latest = await getCachedGlobalFile({ file: entry.file });
        const target = latest?.mutationId && latest.mutationId !== entry.mutationId
            ? latest
            : entry;
        await storeGlobalEntry({
            ...target,
            syncStatus: pending ? "pending" : "error",
            error: pending ? null : (error.response?.data ?? error.message)
        });
        pushOfflineNotice({
            id: pending ? "offline-pending" : `global-sync-error:${entry.file}`,
            type: pending ? "info" : "error",
            title: pending ? "Lokal gespeichert" : "Synchronisierung fehlgeschlagen",
            message: pending
                ? "Änderungen warten auf eine Internetverbindung."
                : `${entry.file} konnte nicht übertragen werden.`,
            persistent: true
        });
        if (pending) return { status: "pending", offline: true };
        throw error;
    }
};

const queueGlobalUpload = (entry, upload = uploadJSONFile) => {
    const key = keyFor(entry.file);
    const previous = activeUploads.get(key) ?? Promise.resolve();
    const task = previous
        .catch(() => null)
        .then(async () => {
            if (isOffline()) return { status: "pending", offline: true };
            const latest = await getCachedGlobalFile({ file: entry.file });
            if (!latest || !["pending", "error"].includes(latest.syncStatus)) {
                return { status: latest?.syncStatus ?? "missing" };
            }
            return sendGlobalEntry(latest, upload);
        })
        .catch(error => {
            console.error(`Hintergrund-Synchronisierung für ${entry.file} fehlgeschlagen`, error);
            return { status: "error", error };
        })
        .finally(() => {
            if (activeUploads.get(key) === task) activeUploads.delete(key);
        });
    activeUploads.set(key, task);
    return task;
};

export const uploadGlobalFile = async ({ file, data, uploadFunction, retentionProtected = false }) => {
    const current = await getCachedGlobalFile({ file });
    const entry = await storeGlobalEntry({
        file,
        data,
        version: current?.version ?? null,
        fileId: current?.fileId ?? null,
        sourcePath: uploadFunction.sourcePath ?? uploadFunction.path,
        uploadPath: uploadFunction.path,
        syncStatus: "pending",
        localRevision: (current?.localRevision ?? 0) + 1,
        mutationId: createUuid(),
        updatedLocallyAt: new Date().toISOString(),
        error: null,
        retentionProtected: retentionProtected || current?.retentionProtected
    });

    if (isOffline()) {
        pushOfflineNotice({
            id: "offline-pending",
            type: "info",
            title: "Lokal gespeichert",
            message: "Änderungen warten auf eine Internetverbindung.",
            persistent: true
        });
        return { status: "pending", offline: true, data };
    }

    const syncPromise = queueGlobalUpload(entry, uploadFunction.upload);
    return { status: "pending", queued: true, data, syncPromise };
};

export const syncPendingGlobalFiles = async () => {
    if (isOffline()) return { synced: 0, errors: 0 };
    const entries = (await listCachedGlobalFiles())
        .filter(entry => ["pending", "error"].includes(entry.syncStatus));
    const result = { synced: 0, errors: 0 };

    for (const entry of entries) {
        const response = await queueGlobalUpload(entry);
        if (["error", "pending"].includes(response.status)) result.errors += 1;
        else result.synced += 1;
    }

    if (result.synced > 0 && result.errors === 0) dismissOfflineNotice("offline-pending");
    return result;
};
