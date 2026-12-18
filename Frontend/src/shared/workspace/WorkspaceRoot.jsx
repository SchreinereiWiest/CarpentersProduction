import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";

import SideBar from "../components/sideBar.jsx";
import { useAuth } from "../../app/providers/AuthContext.js";
import { loadCompanySettings } from "../settings/company-settings.js";
import GlobalKeybindings from "./GlobalKeybindings.jsx";
import MobileShell from "./MobileShell.jsx";
import { useDeviceLayout } from "./device-layout.js";
import { canLeaveEditor } from "./editor-history.js";
import {
    cacheOnlineUserInterface,
    effectiveUserInterface,
    interfacePreferencesKey,
    isWorkspacePane,
    normalizeWorkspacePreferences,
    useInterfacePreferences
} from "./workspace-settings.js";
import { useWorkspaceViewport, WorkspaceScaleContext, workspaceViewportFactor } from "./workspace-viewport.js";

function paneCount(layout) {
    if (layout === "grid") return 4;
    if (layout === "split") return 2;
    return 1;
}

function paneSource(path) {
    const url = new URL(path, window.location.origin);
    url.searchParams.set("workspacePane", "1");
    return `${url.pathname}${url.search}${url.hash}`;
}

export function ScaledWorkspace({ children, scalePercent }) {
    const scaleStyle = getWorkspaceScaleStyle(scalePercent);

    return (
        <WorkspaceScaleContext.Provider value={workspaceViewportFactor(scalePercent)}>
            <div className="workspace-scale-viewport">
                <div className="workspace-scale-content" style={scaleStyle}>
                    {children}
                </div>
            </div>
        </WorkspaceScaleContext.Provider>
    );
}

function getWorkspaceScaleStyle(scalePercent) {
    const factor = workspaceViewportFactor(scalePercent);
    return {
        "--workspace-scaled-viewport-height": `${100 * factor}dvh`,
        width: `${100 * factor}%`,
        height: `${100 * factor}%`,
        transform: factor === 1 ? undefined : `scale(${1 / factor})`
    };
}

export default function WorkspaceRoot({ children }) {
    const location = useLocation();
    const navigate = useNavigate();
    const user = useAuth()?.user;
    const preferencesKey = interfacePreferencesKey(user);
    const storedPreferences = useInterfacePreferences(user);
    const preferences = normalizeWorkspacePreferences(effectiveUserInterface(null, storedPreferences));
    const paneMode = isWorkspacePane();
    const guidedTour = new URLSearchParams(location.search).has("guidedTour");
    const storedTour = typeof window !== "undefined" && Boolean(window.sessionStorage.getItem("carpenters-guided-help"));
    const standaloneRoute = location.pathname === "/login" || location.pathname === "/init" || guidedTour || storedTour;
    const viewport = useWorkspaceViewport();
    const largeWorkspace = viewport.width * workspaceViewportFactor(preferences.workspaceScalePercent) >= 1280;
    const device = useDeviceLayout();
    const currentRoute = `${location.pathname}${location.search}${location.hash}`;
    const multiPane = largeWorkspace && device === "desktop" && !standaloneRoute && preferences.workspaceLayout !== "single";
    const count = paneCount(preferences.workspaceLayout);
    const [selectedPane, setActivePane] = useState(0);
    const activePane = Math.min(selectedPane, count - 1);
    const [panes, setPanes] = useState(() => [currentRoute, null, null, null]);
    const [paneRoutes, setPaneRoutes] = useState(() => [currentRoute, null, null, null]);
    const [panesVisible, setPanesVisible] = useState(multiPane);
    const frameRefs = useRef([]);
    const readyFrames = useRef([]);
    const activeFrameRef = useRef(null);

    if (panesVisible !== multiPane) {
        setPanesVisible(multiPane);
        if (multiPane) {
            setActivePane(0);
            setPanes(previous => [currentRoute, ...previous.slice(1)]);
            setPaneRoutes(previous => [currentRoute, ...previous.slice(1)]);
        }
    }

    useEffect(() => {
        if (paneMode) {
            const route = new URL(currentRoute, window.location.origin);
            route.searchParams.delete("workspacePane");
            window.parent.postMessage({
                type: "carpenters-workspace-pane-route",
                route: `${route.pathname}${route.search}${route.hash}`
            }, window.location.origin);

            const activate = () => window.parent.postMessage({
                type: "carpenters-workspace-pane-activate"
            }, window.location.origin);
            const handleNavigation = event => {
                if (event.origin !== window.location.origin
                    || event.source !== window.parent
                    || event.data?.type !== "carpenters-workspace-navigate"
                    || !event.data.path) return;
                navigate(event.data.path);
            };
            window.addEventListener("pointerdown", activate, true);
            window.addEventListener("focus", activate);
            window.addEventListener("message", handleNavigation);
            return () => {
                window.removeEventListener("pointerdown", activate, true);
                window.removeEventListener("focus", activate);
                window.removeEventListener("message", handleNavigation);
            };
        }

        const handlePaneMessage = event => {
            if (event.origin !== window.location.origin) return;
            const index = frameRefs.current.findIndex(frame => frame?.contentWindow === event.source);
            if (index < 0) return;

            if (event.data?.type === "carpenters-workspace-pane-activate") {
                setActivePane(index);
            }
            if (event.data?.type === "carpenters-workspace-pane-route" && event.data.route) {
                setPaneRoutes(previous => previous.map((path, paneIndex) =>
                    paneIndex === index ? event.data.route : path
                ));
            }
        };
        window.addEventListener("message", handlePaneMessage);
        return () => window.removeEventListener("message", handlePaneMessage);
    }, [currentRoute, navigate, paneMode]);

    useEffect(() => {
        if (paneMode || standaloneRoute || !preferencesKey) return undefined;
        let active = true;
        loadCompanySettings()
            .then(settings => {
                if (!active) return;
                cacheOnlineUserInterface(user, settings.userInterface);
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, [standaloneRoute, paneMode, preferencesKey, user]);

    useEffect(() => {
        activeFrameRef.current = frameRefs.current[activePane] ?? null;
    }, [activePane, panes]);

    const activeRoute = paneRoutes[activePane] || currentRoute;
    const openInActivePane = useCallback(path => {
        const frame = frameRefs.current[activePane];
        if (frame && readyFrames.current[activePane]) {
            try {
                if (frame.contentWindow && !canLeaveEditor(frame.contentWindow)) return;
            } catch {
                // A frame navigating away from this origin cannot host an editor command scope.
            }
            frame.contentWindow?.postMessage({
                type: "carpenters-workspace-navigate",
                path
            }, window.location.origin);
        } else {
            readyFrames.current[activePane] = false;
            setPanes(previous => previous.map((entry, index) =>
                index === activePane ? path : entry
            ));
        }
        setPaneRoutes(previous => previous.map((entry, index) =>
            index === activePane ? path : entry
        ));
        navigate(path);
    }, [activePane, navigate]);

    useEffect(() => {
        if (paneMode) return undefined;
        const handleGlobalNavigation = event => {
            const path = event.detail?.path;
            if (typeof path === "string" && path.startsWith("/")) openInActivePane(path);
        };
        window.addEventListener("carpenters-global-navigate", handleGlobalNavigation);
        return () => window.removeEventListener("carpenters-global-navigate", handleGlobalNavigation);
    }, [openInActivePane, paneMode]);

    if (paneMode) {
        return (
            <GlobalKeybindings keybindings={preferences.keybindings}>
                {children}
            </GlobalKeybindings>
        );
    }

    if (!multiPane) {
        const scaleContent = !standaloneRoute && device !== "phone";
        const phoneShell = device === "phone" && !["/login", "/init"].includes(location.pathname);
        return (
            <GlobalKeybindings keybindings={preferences.keybindings}>
                <ScaledWorkspace scalePercent={scaleContent ? preferences.workspaceScalePercent : 100}>
                    <MobileShell enabled={phoneShell}>{children}</MobileShell>
                </ScaledWorkspace>
            </GlobalKeybindings>
        );
    }

    const gridClass = preferences.workspaceLayout === "grid"
        ? "workspace-grid--quad"
        : "workspace-grid--split";

    return (
        <GlobalKeybindings
            keybindings={preferences.keybindings}
            activeFrameRef={activeFrameRef}
        >
            <div className="flex h-dvh w-full overflow-hidden bg-gray-900 text-white">
                <SideBar
                    activeRoute={activeRoute}
                    onNavigate={openInActivePane}
                />
                <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
                    <div className={`workspace-grid ${gridClass}`}>
                        {panes.slice(0, count).map((path, index) => {
                            const active = index === activePane;
                            return (
                                <section
                                    key={index}
                                    className={`workspace-pane ${active ? "workspace-pane--active" : ""}`}
                                    onPointerDown={() => setActivePane(index)}
                                    aria-label={`Arbeitsfeld ${index + 1}${active ? ", aktiv" : ""}`}
                                >
                                    {path ? (
                                        <iframe
                                            ref={node => {
                                                frameRefs.current[index] = node;
                                                if (active) activeFrameRef.current = node;
                                            }}
                                            onLoad={() => {
                                                readyFrames.current[index] = true;
                                            }}
                                            src={paneSource(path)}
                                            title={`Arbeitsfeld ${index + 1}`}
                                            className="workspace-pane__frame"
                                            style={preferences.workspaceScalePercent === 100
                                                ? undefined
                                                : getWorkspaceScaleStyle(preferences.workspaceScalePercent)
                                            }
                                        />
                                    ) : (
                                        <button
                                            type="button"
                                            className="workspace-pane__empty"
                                            onClick={() => setActivePane(index)}
                                        >
                                            <span className="workspace-pane__empty-icon" aria-hidden="true">+</span>
                                            <span className="font-semibold">Feld aktivieren</span>
                                            <span className="text-xs text-gray-500">
                                                Danach ein Ziel in der Sidebar wählen.
                                            </span>
                                        </button>
                                    )}
                                </section>
                            );
                        })}
                    </div>
                </main>
            </div>
        </GlobalKeybindings>
    );
}
