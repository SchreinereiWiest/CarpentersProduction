import { replaceCachedFile } from "./indexed-db.js";
import {
    getCachedProjectFile,
    getCachedProjectFileByKey,
    getProjectCacheKey,
    invalidateProjectFile,
    listProjectFiles,
    projectFileEntry,
    setCachedProjectFile
} from "./project-indexed-db.js";
import { downloadFile, readDownloadMetadata, uploadJSONFile } from "../api/file-api.js";
import { OfflineResourceUnavailableError } from "../offline/offline-errors.js";
import { createUuid } from "../utils/uuid.js";
import {
    dismissOfflineNotice,
    pushOfflineNotice,
    setSyncing
} from "../offline/offline-status.js";
import {
    CALCULATION_SOURCES,
    CALCULATION_SOURCE_HEADER
} from "@Engine/contracts/project/calculation-source.js";
import { isLocalProject } from "../offline/local-projects.js";
import { hasLocalJsonChanges, isFreshJson, queueJsonRefresh } from "./json-cache-refresh.js";

const activeUploads = new Map();
let activeSync = null;
const ACTIVE_CACHE_WINDOW_MS = 60 * 60 * 1000;
const isOffline = () => typeof navigator !== "undefined" && !navigator.onLine;
const newMutationId = createUuid;
const generatedPath = entry =>
    `/api/projects/generated/${entry.projectId}/${entry.file.replace(/\.json$/i, "")}`;

export const invalidateProjectFileCache = invalidateProjectFile;

const storeEntry = async entry => {
    const stored = await setCachedProjectFile(entry);
    if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("offline-cache-changed"));
    }
    return stored;
};

const missingOfflineFile = (projectId, file) => {
    pushOfflineNotice({
        id: `missing-file:${projectId}:${file}`,
        type: "warning",
        title: "Offline-Inhalt nicht verfügbar",
        message: `${file} ist für dieses Projekt nicht in der aktuellen Version verfügbar.`,
        persistent: false
    });
    throw new OfflineResourceUnavailableError(`${projectId}/${file}`);
};

const isNetworkError = error => !error.response || error.code === "ERR_NETWORK";

const refreshProjectFile = ({ projectId, file, ...options }) => queueJsonRefresh({
    key: getProjectCacheKey(projectId, file),
    ...options,
    buildEntry: ({ path, data, cached, metadata }) => projectFileEntry({
        projectId,
        file,
        data,
        fileId: metadata.fileId ?? cached?.fileId ?? null,
        serverVersion: metadata.serverVersion ?? null,
        calculationSource: metadata.calculationSource ?? cached?.calculationSource ?? null,
        sourcePath: path,
        lastAccessedAt: cached?.lastAccessedAt,
        retentionProtected: cached?.retentionProtected
    }),
    onChange: entry => {
        if (options.background) window.dispatchEvent(new CustomEvent("s3-cache-updated", {
            detail: { scope: "project", projectId, file, version: entry?.serverVersion, removed: !entry }
        }));
    }
});

export const getProjectFile = async ({
    projectId,
    file,
    loadFromServer,
    includeCalculationSource = false,
    includeFileVersion = false,
    force = false
}) => {
    const result = (entry, calculationSource = entry?.calculationSource ?? null) => {
        const data = entry?.data ?? null;
        if (!includeCalculationSource && !includeFileVersion) return data;
        return { data, ...(includeCalculationSource && { calculationSource }), ...(includeFileVersion && {
            fileVersion: entry ? {
                id: entry.fileId, version: hasLocalJsonChanges(entry) ? null : entry.serverVersion
            } : null
        }) };
    };
    const cached = await getCachedProjectFile({ projectId, file });
    if (hasLocalJsonChanges(cached) || await isLocalProject(projectId)) {
        return result(cached);
    }
    if (isOffline()) {
        if (cached && cached.lastValidatedAt !== 0) return result(cached);
        return missingOfflineFile(projectId, file);
    }
    if (!force && isFreshJson(cached)) return result(cached);

    try {
        const { entry, calculationSource } = await refreshProjectFile({ projectId, file, loadFromServer, force });
        return result(entry, entry?.calculationSource ?? calculationSource);
    } catch (error) {
        if (!isNetworkError(error)) throw error;
        const latest = await getCachedProjectFile({ projectId, file });
        if (latest && latest.lastValidatedAt !== 0) return result(latest);
        return missingOfflineFile(projectId, file);
    }
};

const markConflict = async (entry, error) => {
    let remoteData = null;
    try {
        remoteData = await downloadFile(generatedPath(entry));
    } catch (downloadError) {
        console.error("Serverversion konnte nicht für den Merge geladen werden", downloadError);
    }

    const remoteMetadata = readDownloadMetadata(remoteData);
    const latest = await getCachedProjectFileByKey(entry.key);
    const target = latest?.idempotencyKey && latest.idempotencyKey !== entry.idempotencyKey
        ? latest
        : entry;
    const conflict = await storeEntry({
        ...target,
        syncStatus: "conflict",
        remoteData,
        remoteVersion: remoteMetadata.serverVersion ?? error.response?.data?.currentVersion ?? null,
        error: error.response?.data ?? { error: "VERSION_CONFLICT" }
    });

    pushOfflineNotice({
        id: `conflict:${conflict.key}`,
        type: "error",
        title: "Synchronisierungskonflikt",
        message: `${conflict.file}: Lokale und Serverversion wurden verändert.`,
        actionLabel: "Merge öffnen",
        actionPath: `/Offline/Merge/${encodeURIComponent(conflict.key)}`,
        persistent: true
    });
    return conflict;
};

// Bei der allerersten automatischen Nesting-Berechnung ist eine inzwischen
// vorhandene Serverdatei kein fachlicher Bearbeitungskonflikt. Die Kennung
// entscheidet in diesem Fall eindeutig zugunsten des Servers.
const adoptServerCalculation = async (entry, error) => {
    let remoteData = null;
    try {
        remoteData = await downloadFile(generatedPath(entry));
    } catch (downloadError) {
        console.error("Server-Nesting konnte nicht übernommen werden", downloadError);
    }
    if (remoteData == null) return null;

    const remoteMetadata = readDownloadMetadata(remoteData);
    const version = remoteMetadata.serverVersion
        ?? error.response?.data?.currentVersion
        ?? null;
    const latest = await getCachedProjectFileByKey(entry.key);

    if (latest?.idempotencyKey && latest.idempotencyKey !== entry.idempotencyKey) {
        await storeEntry({
            ...latest,
            fileId: remoteMetadata.fileId ?? error.response?.data?.fileId ?? latest.fileId ?? null,
            serverVersion: version,
            baseVersion: version,
            baseData: remoteData,
            syncStatus: "pending",
            error: null
        });
        return { status: "superseded", data: latest.data, version };
    }

    await storeEntry({
        ...entry,
        data: remoteData,
        fileId: remoteMetadata.fileId ?? error.response?.data?.fileId ?? entry.fileId ?? null,
        serverVersion: version,
        baseVersion: version,
        baseData: remoteData,
        localRevision: 0,
        syncStatus: "synced",
        updatedLocallyAt: null,
        idempotencyKey: null,
        remoteData: null,
        remoteVersion: null,
        error: null,
        calculationSource: CALCULATION_SOURCES.SERVER
    });
    dismissOfflineNotice(`conflict:${entry.key}`);
    return {
        status: "synced",
        calculationSource: CALCULATION_SOURCES.SERVER,
        data: remoteData,
        version
    };
};

const sendEntry = async (entry, upload = uploadJSONFile) => {
    try {
        const response = await upload(generatedPath(entry), entry.data, {
            headers: {
                "If-Match": `"${entry.baseVersion ?? 0}"`,
                "Idempotency-Key": entry.idempotencyKey,
                ...(entry.calculationSource
                    ? { [CALCULATION_SOURCE_HEADER]: entry.calculationSource }
                    : {})
            }
        });
        const version = response.version ?? response.fileEntry?.serverVersion ?? entry.serverVersion;
        const latest = await getCachedProjectFileByKey(entry.key);

        if (latest?.idempotencyKey && latest.idempotencyKey !== entry.idempotencyKey) {
            await storeEntry({
                ...latest,
                fileId: response.fileId ?? response.fileEntry?.id ?? latest.fileId ?? null,
                serverVersion: version,
                baseVersion: version,
                baseData: entry.data,
                syncStatus: "pending",
                error: null
            });
            return { ...response, status: "superseded", data: latest.data };
        }

        await storeEntry({
            ...entry,
            fileId: response.fileId ?? response.fileEntry?.id ?? entry.fileId ?? null,
            serverVersion: version,
            baseVersion: version,
            baseData: entry.data,
            localRevision: 0,
            syncStatus: "synced",
            lastValidatedAt: Date.now(),
            updatedLocallyAt: null,
            idempotencyKey: null,
            remoteData: null,
            remoteVersion: null,
            error: null
        });
        dismissOfflineNotice(`sync-error:${entry.key}`);
        return {
            ...response,
            data: entry.data,
            calculationSource: entry.calculationSource
        };
    } catch (error) {
        if (error.response?.status === 412 || error.response?.data?.error === "VERSION_CONFLICT") {
            const serverOwnsInitialCalculation = entry.calculationSource === CALCULATION_SOURCES.CLIENT
                && (entry.baseVersion ?? 0) === 0
                && error.response?.data?.calculationSource === CALCULATION_SOURCES.SERVER;
            if (serverOwnsInitialCalculation) {
                const adopted = await adoptServerCalculation(entry, error);
                if (adopted) return adopted;
            }
            await markConflict(entry, error);
            return { status: "conflict" };
        }
        const latest = await getCachedProjectFileByKey(entry.key);
        const target = latest?.idempotencyKey && latest.idempotencyKey !== entry.idempotencyKey
            ? latest
            : entry;
        if (!error.response || error.code === "ERR_NETWORK" || isOffline()) {
            await storeEntry({ ...target, syncStatus: "pending", error: null });
            pushOfflineNotice({
                id: "offline-pending",
                type: "info",
                title: "Lokal gespeichert",
                message: "Änderungen warten auf eine Internetverbindung.",
                persistent: true
            });
            return { status: "pending", offline: true };
        }

        await storeEntry({ ...target, syncStatus: "error", error: error.response?.data ?? error.message });
        pushOfflineNotice({
            id: `sync-error:${entry.key}`,
            type: "error",
            title: "Synchronisierung fehlgeschlagen",
            message: `${entry.file} konnte nicht gespeichert werden.`,
            persistent: true
        });
        throw error;
    }
};

const queueProjectUpload = (entry, upload = uploadJSONFile) => {
    const previous = activeUploads.get(entry.key) ?? Promise.resolve();
    const task = previous
        .catch(() => null)
        .then(async () => {
            if (isOffline()) return { status: "pending", offline: true };
            const latest = await getCachedProjectFileByKey(entry.key);
            if (!latest || !["pending", "error"].includes(latest.syncStatus)) {
                return { status: latest?.syncStatus ?? "missing" };
            }
            return sendEntry(latest, upload);
        })
        .catch(error => {
            console.error(`Hintergrund-Synchronisierung für ${entry.file} fehlgeschlagen`, error);
            return { status: "error", error };
        })
        .finally(() => {
            if (activeUploads.get(entry.key) === task) activeUploads.delete(entry.key);
        });
    activeUploads.set(entry.key, task);
    return task;
};

export const uploadProjectFile = async ({
    projectId,
    file,
    data,
    uploadFunction,
    calculationSource = null,
    expectedData,
    rollbackOnError = false
}) => {
    const current = await getCachedProjectFile({ projectId, file });
    const localOnly = await isLocalProject(projectId);
    const compare = expectedData !== undefined;
    const stale = () => new Error("Die Datei wurde inzwischen geändert. Lade die Seite neu und prüfe den aktuellen Stand.");
    if (compare && JSON.stringify(current?.data ?? null) !== JSON.stringify(expectedData) &&
        JSON.stringify(current?.data ?? null) !== JSON.stringify(data)) throw stale();

    const update = {
        projectId,
        file,
        data,
        serverVersion: current?.serverVersion ?? null,
        baseVersion: current?.baseVersion ?? current?.serverVersion ?? 0,
        baseData: current?.baseData ?? current?.data ?? null,
        localRevision: (current?.localRevision ?? 0) + 1,
        syncStatus: localOnly ? "local" : "pending",
        updatedLocallyAt: new Date().toISOString(),
        // Jeder neue lokale Bearbeitungsstand erhält einen eigenen Schlüssel.
        // Nur automatische Wiederholungen desselben Eintrags verwenden ihn
        // erneut, damit eine verlorene Serverantwort sicher replaybar bleibt.
        idempotencyKey: newMutationId(),
        calculationSource,
        sourcePath: current?.sourcePath ?? `/api/projects/generated/${projectId}/${file.replace(/\.json$/i, "")}`,
        retentionProtected: current?.retentionProtected
    };
    const entry = compare ? projectFileEntry(update) : await storeEntry(update);
    if (compare) {
        if (!await replaceCachedFile(entry.key, current, entry)) throw stale();
        if (typeof window !== "undefined") window.dispatchEvent(new Event("offline-cache-changed"));
    }

    if (localOnly) {
        return { status: "local", localOnly: true, data };
    }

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

    const queued = queueProjectUpload(entry, uploadFunction.upload);
    const syncPromise = rollbackOnError ? queued.then(async result => {
        if (!["error", "conflict"].includes(result.status)) return result;
        const latest = await getCachedProjectFileByKey(entry.key);
        const previous = result.status === "conflict" && current ? { ...current, lastValidatedAt: 0 } : current;
        if (latest?.idempotencyKey === entry.idempotencyKey && await replaceCachedFile(entry.key, latest, previous)) {
            dismissOfflineNotice(`sync-error:${entry.key}`);
            dismissOfflineNotice(`conflict:${entry.key}`);
            if (typeof window !== "undefined") window.dispatchEvent(new Event("offline-cache-changed"));
        }
        return result.status === "conflict" ? { ...result, error: stale() } : result;
    }) : queued;
    return { status: "pending", queued: true, data, syncPromise };
};

export const uploadLocalProjectFiles = async projectId => {
    const entries = await listProjectFiles({ projectId });

    for (const entry of entries) {
        if (entry.syncStatus === "synced") continue;

        const pending = await storeEntry({
            ...entry,
            fileId: null,
            serverVersion: null,
            baseVersion: 0,
            baseData: null,
            syncStatus: "pending",
            idempotencyKey: entry.idempotencyKey ?? newMutationId(),
            error: null
        });
        const response = await sendEntry(pending);
        if (["conflict", "pending", "error"].includes(response?.status)) {
            throw new Error(`${entry.file} konnte nicht hochgeladen werden.`);
        }
    }
};

const runPendingProjectSync = async projectId => {
    if (isOffline()) return { synced: 0, conflicts: 0, errors: 0 };
    const entries = await listProjectFiles({
        statuses: ["pending", "error"],
        ...(projectId ? { projectId } : {})
    });
    if (!entries.length) return { synced: 0, conflicts: 0, errors: 0 };

    setSyncing(true);
    const result = { synced: 0, conflicts: 0, errors: 0 };
    try {
        for (const entry of entries) {
            try {
                const response = await queueProjectUpload(entry);
                if (response.status === "conflict") result.conflicts += 1;
                else if (response.status === "pending") result.errors += 1;
                else if (response.status === "error") result.errors += 1;
                else result.synced += 1;
            } catch {
                result.errors += 1;
            }
        }

        if (result.synced > 0 && result.conflicts === 0 && result.errors === 0) {
            dismissOfflineNotice("offline-pending");
            pushOfflineNotice({
                id: `sync-success:${Date.now()}`,
                type: "success",
                title: "Synchronisierung erfolgreich",
                message: `${result.synced} Änderung${result.synced === 1 ? "" : "en"} wurden übertragen.`,
                persistent: false
            });
        }
        return result;
    } finally {
        setSyncing(false);
    }
};

export const syncPendingProjectFiles = projectId => {
    // A project export must not borrow the result of an unrelated scoped sync.
    // Once the current run finishes, re-check that project's queue explicitly.
    if (activeSync) {
        return projectId
            ? activeSync.then(() => syncPendingProjectFiles(projectId))
            : activeSync;
    }
    activeSync = runPendingProjectSync(projectId).finally(() => {
        activeSync = null;
    });
    return activeSync;
};

export async function syncProjectForProduction(projectId) {
    await syncPendingProjectFiles(projectId);
    const outstanding = await listProjectFiles({
        projectId, statuses: ["pending", "error", "conflict", "local"]
    });
    if (outstanding.length) {
        throw new Error("Offene Projektänderungen müssen vor der Fertigungsprüfung oder Freigabe synchronisiert werden.");
    }
}

export const refreshCachedProjectFiles = async ({
    force = false,
    includeInactive = false,
    redownload = false
} = {}) => {
    const result = { total: 0, refreshed: 0, failed: 0 };
    if (isOffline()) return result;
    const now = Date.now();
    const entries = await listProjectFiles();
    for (const cached of entries) {
        if (hasLocalJsonChanges(cached) || (!force && !redownload && isFreshJson(cached))) continue;
        if (!includeInactive
            && now - (cached.lastAccessedAt ?? cached.cachedAt ?? 0) > ACTIVE_CACHE_WINDOW_MS) continue;
        const path = cached.sourcePath ?? generatedPath(cached);
        result.total += 1;
        try {
            await refreshProjectFile({
                projectId: cached.projectId,
                file: cached.file,
                force,
                redownload,
                background: true,
                loadFromServer: { download: downloadFile, path }
            });
            result.refreshed += 1;
        } catch {
            result.failed += 1;
        }
    }
    return result;
};

export const resolveProjectFileConflict = async (key, mergedData) => {
    const conflict = await getCachedProjectFileByKey(key);
    if (!conflict || conflict.syncStatus !== "conflict") {
        throw new Error("Der Synchronisierungskonflikt existiert nicht mehr.");
    }

    const pending = await storeEntry({
        ...conflict,
        data: mergedData,
        baseData: conflict.remoteData,
        baseVersion: conflict.remoteVersion,
        serverVersion: conflict.remoteVersion,
        localRevision: (conflict.localRevision ?? 0) + 1,
        syncStatus: "pending",
        updatedLocallyAt: new Date().toISOString(),
        idempotencyKey: newMutationId(),
        remoteData: null,
        remoteVersion: null,
        error: null
    });
    return sendEntry(pending);
};

export const getProjectFileSyncEntry = getCachedProjectFileByKey;
