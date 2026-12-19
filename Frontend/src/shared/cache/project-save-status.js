/** Wait for queued online writes before reporting success. Offline writes are kept in the project cache. */
export async function awaitProjectSaves(uploads, { includeResults = false } = {}) {
    const results = await Promise.allSettled(uploads.map(async upload => {
        const queued = await upload;
        const result = queued?.syncPromise ? await queued.syncPromise : queued;
        if (["conflict", "error", "superseded", "missing"].includes(result?.status)) {
            throw result.error ?? new Error("Die Projektdatei konnte nicht synchronisiert werden.");
        }
        return result;
    }));
    const failed = results.find(result => result.status === "rejected");
    if (failed) throw failed.reason;
    const responses = results.map(result => result.value);
    return {
        status: responses.some(result => ["pending", "local"].includes(result?.status)) ? "local" : "saved",
        ...(includeResults && { responses })
    };
}
