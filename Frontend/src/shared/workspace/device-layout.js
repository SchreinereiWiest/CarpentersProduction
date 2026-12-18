import { useSyncExternalStore } from "react";
import { isWorkspacePane } from "./workspace-settings.js";

const PHONE = "(max-width: 639px), (pointer: coarse) and (max-width: 1023px) and (max-height: 500px)";
const TABLET = "(pointer: coarse) and (min-width: 640px) and (max-width: 1366px)";
const PORTRAIT = "(orientation: portrait)";
const queries = [PHONE, TABLET, PORTRAIT];

function subscribe(callback) {
    const media = queries.map(query => window.matchMedia?.(query)).filter(Boolean);
    for (const item of media) item.addEventListener?.("change", callback);
    return () => { for (const item of media) item.removeEventListener?.("change", callback); };
}

function readLayout() {
    if (isWorkspacePane()) return "desktop";
    if (window.matchMedia?.(PHONE)?.matches) return "phone";
    if (!window.matchMedia?.(TABLET)?.matches) return "desktop";
    return window.matchMedia(PORTRAIT).matches ? "tablet-portrait" : "tablet";
}

export function useDeviceLayout() {
    return useSyncExternalStore(subscribe, readLayout, () => "desktop");
}
