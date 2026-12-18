import { createContext, useContext, useSyncExternalStore } from "react";

export const WorkspaceScaleContext = createContext(1);

let viewport = { width: 0, height: 0 };
const emptyViewport = viewport;

function readViewport() {
    const { innerWidth: width, innerHeight: height } = window;
    if (viewport.width !== width || viewport.height !== height) viewport = { width, height };
    return viewport;
}

function subscribe(callback) {
    window.addEventListener("resize", callback);
    return () => window.removeEventListener("resize", callback);
}

export function workspaceViewportFactor(scalePercent) {
    return (200 - scalePercent) / 100;
}

export function useWorkspaceViewport() {
    const factor = useContext(WorkspaceScaleContext);
    const { width, height } = useSyncExternalStore(subscribe, readViewport, () => emptyViewport);
    return { width: width * factor, height: height * factor };
}
