import { markCachedFileStale } from "../cache/indexed-db.js";
import { markServerReachable, verifyServerConnection } from "./http-client.js";
import { refreshActiveS3Caches } from "../cache/cache-refresh.js";

export const connectFileChangeEvents = () => {
    if (typeof window === "undefined" || typeof EventSource === "undefined") return () => {};

    const source = new EventSource("/api/files/events", { withCredentials: true });

    source.onopen = () => {
        markServerReachable();
        // Nach einem Reconnect werden auch Ereignisse aufgeholt, die während
        // der Unterbrechung nicht live empfangen werden konnten.
        void refreshActiveS3Caches({ force: true });
    };
    source.onerror = () => {
        void verifyServerConnection();
    };
    source.addEventListener("file-changed", event => {
        void (async () => {
            try {
                const change = JSON.parse(event.data);
                window.dispatchEvent(new CustomEvent("project-file-changed", { detail: change }));
                const affected = await markCachedFileStale(change);
                if (!affected) return;

                await refreshActiveS3Caches({ afterCurrent: true });
            } catch (error) {
                console.warn("Dateiänderung konnte nicht in den lokalen Cache übernommen werden", error);
            }
        })();
    });

    return () => source.close();
};
