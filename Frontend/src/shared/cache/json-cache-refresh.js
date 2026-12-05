import { readDownloadMetadata } from "../api/file-api.js";
import { readCachedFile, replaceCachedFile } from "./indexed-db.js";

export const S3_REVALIDATE_INTERVAL_MS = 5 * 60 * 1000;
const activeReads = new Map();

export const hasLocalJsonChanges = entry =>
    ["local", "pending", "conflict", "error"].includes(entry?.syncStatus);

export const isFreshJson = entry =>
    entry?.lastValidatedAt > 0 && Date.now() - entry.lastValidatedAt < S3_REVALIDATE_INTERVAL_MS;

const sameVersion = (cached, descriptor) => cached
    && descriptor?.serverVersion != null
    && (cached.serverVersion ?? cached.version) === descriptor.serverVersion
    && (!cached.fileId || !descriptor.fileId || cached.fileId === descriptor.fileId);

async function refreshJson({ key, loadFromServer, buildEntry, onChange, force, redownload, background }) {
    const cached = await readCachedFile(key);
    if (hasLocalJsonChanges(cached) || (!force && !redownload && isFreshJson(cached))) {
        return { entry: cached };
    }

    const { download, path } = loadFromServer;
    const descriptor = await download.getDescriptor?.(path, {
        offlineManagedResource: true,
        ...(background ? { backgroundCacheValidation: true } : {})
    });
    if (cached?.announcedFileId && cached.announcedFileId === descriptor?.fileId
        && descriptor.serverVersion != null && Number(descriptor.serverVersion) < Number(cached.announcedServerVersion)) {
        throw new Error("Die angekündigte Dateiversion ist noch nicht verfügbar.");
    }
    const calculationSource = descriptor?.calculationSource;
    let expected = cached;
    let entry = null;
    if (descriptor?.exists !== false) {
        const unchanged = sameVersion(cached, descriptor);
        if (cached && !unchanged && cached.lastValidatedAt !== 0) {
            expected = { ...cached, lastValidatedAt: 0 };
            if (!await replaceCachedFile(key, cached, expected)) return { retry: true };
        }
        const useCachedData = unchanged && !redownload;
        const data = useCachedData ? cached.data : descriptor && download.fromDescriptor
            ? await download.fromDescriptor(descriptor)
            : await download(path);
        if (data != null) {
            entry = buildEntry({
                path, data, cached,
                metadata: { ...descriptor, ...readDownloadMetadata(data) }
            });
        }
    }

    if (!await replaceCachedFile(key, expected, entry)) return { retry: true };
    if (cached && (!entry || !sameVersion(cached, descriptor))) onChange(entry);
    return { entry, calculationSource };
}

export const queueJsonRefresh = options => {
    const { key, redownload } = options;
    const active = activeReads.get(key);
    if (active) {
        return redownload && !active.redownload
            ? active.task.catch(() => null).then(() => queueJsonRefresh(options))
            : active.task;
    }

    const task = (async () => {
        let result;
        do {
            result = await refreshJson(options);
        } while (result.retry);
        return result;
    })().finally(() => activeReads.delete(key));
    activeReads.set(key, { task, redownload });
    return task;
};
