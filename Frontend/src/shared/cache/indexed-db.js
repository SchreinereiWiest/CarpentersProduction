const DB_NAME = "carpentersproduction";
export const STORE_NAME = "projectFiles";
export const API_STORE_NAME = "apiResponses";
export const OFFLINE_PROJECT_STORE_NAME = "offlineProjects";
export const META_STORE_NAME = "metadata";
const DB_VERSION = 2;
let persistenceRequested = false;

const requestPersistentStorage = () => {
    if (persistenceRequested || typeof navigator === "undefined") return;
    persistenceRequested = true;
    if (navigator.storage?.persist) {
        void navigator.storage.persist().catch(() => {
            // IndexedDB bleibt auch verfügbar, wenn der Browser dauerhaften
            // Speicher nicht gewährt oder keine Abfrage unterstützt.
        });
    }
};

export const openDb = () => {
    requestPersistentStorage();
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: "key" });
            }
            if (!db.objectStoreNames.contains(API_STORE_NAME)) {
                db.createObjectStore(API_STORE_NAME, { keyPath: "key" });
            }
            if (!db.objectStoreNames.contains(OFFLINE_PROJECT_STORE_NAME)) {
                db.createObjectStore(OFFLINE_PROJECT_STORE_NAME, { keyPath: "projectId" });
            }
            if (!db.objectStoreNames.contains(META_STORE_NAME)) {
                db.createObjectStore(META_STORE_NAME, { keyPath: "key" });
            }
        };

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
};

const globalKey = file => `global:${file}`;

export const readCachedFile = async key => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(key);
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () => reject(request.error);
    });
};

// Prüfen und schreiben in derselben Transaktion, auch wenn ein anderer Tab speichert.
export const replaceCachedFile = async (key, expected, replacement) => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readwrite");
        const store = transaction.objectStore(STORE_NAME);
        const request = store.get(key);
        let applied = false;
        transaction.oncomplete = () => resolve(applied);
        transaction.onabort = () => reject(transaction.error);
        request.onsuccess = () => {
            const current = request.result ?? null;
            if (Boolean(current) !== Boolean(expected) || (current && (
                current.cachedAt !== expected.cachedAt
                || current.lastValidatedAt !== expected.lastValidatedAt
                || current.announcedServerVersion !== expected.announcedServerVersion
                || current.announcedFileId !== expected.announcedFileId
                || current.fileId !== expected.fileId
                || current.version !== expected.version
                || current.serverVersion !== expected.serverVersion
                || current.syncStatus !== expected.syncStatus
                || current.idempotencyKey !== expected.idempotencyKey
                || current.mutationId !== expected.mutationId
            ))) return;
            if (replacement) {
                store.put({
                    ...replacement,
                    lastAccessedAt: Math.max(current?.lastAccessedAt ?? 0, replacement.lastAccessedAt ?? 0),
                    retentionProtected: current?.retentionProtected || replacement.retentionProtected
                });
            } else {
                store.delete(key);
            }
            applied = true;
        };
    });
};

export const getCachedGlobalFile = async ({ file }) => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const store = db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME);
        const request = store.get(globalKey(file));
        request.onsuccess = () => {
            const entry = request.result;
            if (!entry) return resolve(null);
            const touched = { ...entry, lastAccessedAt: Date.now() };
            const update = store.put(touched);
            update.onsuccess = () => resolve(touched);
            update.onerror = () => reject(update.error);
        };
        request.onerror = () => reject(request.error);
    });
};

export const globalFileEntry = ({
    file,
    data,
    version = null,
    fileId = null,
    sourcePath = null,
    uploadPath = null,
    syncStatus = "synced",
    localRevision = 0,
    mutationId = null,
    updatedLocallyAt = null,
    error = null,
    lastAccessedAt = Date.now(),
    lastValidatedAt = Date.now(),
    retentionProtected = false
}) => ({
    key: globalKey(file),
    file,
    data,
    version: version ?? Date.now(),
    fileId,
    sourcePath,
    uploadPath,
    syncStatus,
    localRevision,
    mutationId,
    updatedLocallyAt,
    error,
    lastAccessedAt,
    lastValidatedAt,
    retentionProtected,
    cachedAt: Date.now(),
    scope: "global"
});

export const setCachedGlobalFile = async options => {
    const db = await openDb();
    const entry = globalFileEntry(options);
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readwrite");
        transaction.objectStore(STORE_NAME).put(entry);
        transaction.oncomplete = () => resolve(entry);
        transaction.onabort = () => reject(transaction.error);
    });
};

export const touchCachedFile = async key => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const store = db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME);
        const request = store.get(key);
        request.onsuccess = () => {
            const entry = request.result;
            if (!entry) return resolve(null);
            const touched = { ...entry, lastAccessedAt: Date.now() };
            const update = store.put(touched);
            update.onsuccess = () => resolve(touched);
            update.onerror = () => reject(update.error);
        };
        request.onerror = () => reject(request.error);
    });
};

export const getMetadata = async key => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const request = db.transaction(META_STORE_NAME, "readonly")
            .objectStore(META_STORE_NAME)
            .get(key);
        request.onsuccess = () => resolve(request.result?.value ?? null);
        request.onerror = () => reject(request.error);
    });
};

export const setMetadata = async (key, value) => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const request = db.transaction(META_STORE_NAME, "readwrite")
            .objectStore(META_STORE_NAME)
            .put({ key, value, updatedAt: Date.now() });
        request.onsuccess = () => resolve(value);
        request.onerror = () => reject(request.error);
    });
};

const cacheEntryMatchesChange = (entry, change) => {
    if (change.fileId && entry.fileId === change.fileId) return true;
    if (entry.scope === "project") {
        return change.projectId === entry.projectId && change.fileName === entry.file;
    }
    if (entry.scope === "global" && change.cacheFile) {
        return entry.file === change.cacheFile;
    }
    return entry.scope === "asset" && change.fileId === entry.fileId;
};

export const markCachedFileStale = async change => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        let affected = 0;
        const store = db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME);
        const request = store.openCursor();
        request.onsuccess = event => {
            const cursor = event.target.result;
            if (!cursor) return resolve(affected);
            const entry = cursor.value;
            const hasLocalChanges = ["local", "pending", "conflict", "error"].includes(entry.syncStatus) || entry.localOnly;
            const sameFile = change.fileId && change.fileId === entry.fileId;
            const currentVersion = entry.serverVersion ?? entry.version;
            const alreadyCurrent = change.action !== "deleted" && sameFile
                && currentVersion != null && change.serverVersion != null
                && Number(currentVersion) >= Number(change.serverVersion);
            if (cacheEntryMatchesChange(entry, change) && !hasLocalChanges && !alreadyCurrent) {
                affected += 1;
                if (change.action === "deleted") {
                    cursor.delete();
                } else {
                    cursor.update({
                        ...entry,
                        lastValidatedAt: 0,
                        announcedServerVersion: change.serverVersion ?? null,
                        announcedFileId: change.fileId ?? null
                    });
                }
            }
            cursor.continue();
        };
        request.onerror = () => reject(request.error);
    });
};

export const listCachedGlobalFiles = async () => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const entries = [];
        const request = db.transaction(STORE_NAME, "readonly")
            .objectStore(STORE_NAME)
            .openCursor();
        request.onsuccess = event => {
            const cursor = event.target.result;
            if (!cursor) return resolve(entries);
            if (cursor.value.scope === "global") entries.push(cursor.value);
            cursor.continue();
        };
        request.onerror = () => reject(request.error);
    });
};

export const invalidateGlobalFile = async ({ file }) => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const request = db.transaction(STORE_NAME, "readwrite")
            .objectStore(STORE_NAME)
            .delete(globalKey(file));
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
};
