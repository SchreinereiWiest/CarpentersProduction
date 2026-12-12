/** Wait for queued online writes before reporting success. Offline writes are kept in the project cache. */
export async function awaitProjectSaves(uploads) {
    const results = await Promise.allSettled(uploads.map(async upload => {
        const queued = await upload;
        const result = queued?.syncPromise ? await queued.syncPromise : queued;
        if (["conflict", "error", "superseded", "missing"].includes(result?.status)) {
            throw result.error ?? new Error("Die Projektdatei konnte nicht synchronisiert werden.");
        }
        return result?.status === "pending" || result?.status === "local";
    }));
    const failed = results.find(result => result.status === "rejected");
    if (failed) throw failed.reason;
    return results.some(result => result.value) ? { status: "local" } : { status: "saved" };
}
