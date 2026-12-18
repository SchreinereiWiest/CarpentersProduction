import { useMemo, useSyncExternalStore } from "react";
import {
    DEFAULT_COMPANY_SETTINGS,
    normalizeKeybindings,
    normalizeWorkspaceLayout,
    normalizeWorkspaceScalePercent
} from "../settings/company-settings.js";

const STORAGE_PREFIX = "carpenters-interface-preferences";
const PREFERENCES_EVENT = "carpenters-interface-preferences-changed";
const EMPTY = "{}";

export function normalizeWorkspacePreferences(value) {
    return {
        workspaceLayout: normalizeWorkspaceLayout(value?.workspaceLayout),
        workspaceScalePercent: normalizeWorkspaceScalePercent(value?.workspaceScalePercent),
        keybindings: normalizeKeybindings(value?.keybindings)
    };
}

export function interfacePreferencesKey(user) {
    return user?.id ? `${STORAGE_PREFIX}:${user.tenant?.id ?? user.tenantId ?? ""}:${user.id}` : null;
}

function readStorage(key) {
    try {
        return key ? window.localStorage.getItem(key) ?? EMPTY : EMPTY;
    } catch {
        return EMPTY;
    }
}

function parseStorage(raw) {
    try {
        return JSON.parse(raw) ?? {};
    } catch {
        return {};
    }
}

export function mergeUserInterface(fallback, overrides) {
    return {
        ...fallback,
        ...overrides,
        keybindings: { ...fallback?.keybindings, ...overrides?.keybindings },
        home: { ...fallback?.home, ...overrides?.home }
    };
}

export function effectiveUserInterface(online, preferences) {
    return mergeUserInterface(online ?? preferences.online ?? DEFAULT_COMPANY_SETTINGS.userInterface, preferences.local);
}

export function readInterfacePreferences(user) {
    return parseStorage(readStorage(interfacePreferencesKey(user)));
}

function writeInterfacePreferences(user, update) {
    const key = interfacePreferencesKey(user);
    if (!key) throw new Error("Für lokale Einstellungen fehlt der Benutzer.");
    const current = readStorage(key);
    const next = JSON.stringify(update(parseStorage(current)));
    if (current === next) return;
    window.localStorage.setItem(key, next);
    window.dispatchEvent(new Event(PREFERENCES_EVENT));
}

export function cacheOnlineUserInterface(user, online) {
    writeInterfacePreferences(user, current => ({ ...current, online }));
}

export function saveLocalInterfacePreferences(user, patch, home) {
    writeInterfacePreferences(user, current => ({
        ...current,
        local: mergeUserInterface(current.local, patch),
        home: home ?? current.home
    }));
}

function subscribe(callback) {
    window.addEventListener(PREFERENCES_EVENT, callback);
    window.addEventListener("storage", callback);
    return () => {
        window.removeEventListener(PREFERENCES_EVENT, callback);
        window.removeEventListener("storage", callback);
    };
}

export function useInterfacePreferences(user) {
    const key = interfacePreferencesKey(user);
    const raw = useSyncExternalStore(subscribe, () => readStorage(key), () => EMPTY);
    return useMemo(() => parseStorage(raw), [raw]);
}

export function isWorkspacePane() {
    if (typeof window === "undefined" || window.parent === window) return false;

    const explicitPane = new URLSearchParams(window.location.search).get("workspacePane") === "1";
    if (explicitPane) window.name = "carpenters-workspace-pane";
    return explicitPane || window.name === "carpenters-workspace-pane";
}
