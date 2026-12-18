import { beforeEach, describe, expect, it } from "vitest";

import { eventToKeybinding, matchesKeybinding } from "../../src/shared/workspace/keybindings.js";
import {
  cacheOnlineUserInterface,
  effectiveUserInterface,
  normalizeWorkspacePreferences,
  readInterfacePreferences,
  saveLocalInterfacePreferences
} from "../../src/shared/workspace/workspace-settings.js";

describe("workspace settings", () => {
  beforeEach(() => window.localStorage.clear());

  it("stores the layout and keybindings for immediate use", () => {
    const user = { id: "local-user", tenant: { id: "store-1" } };
    cacheOnlineUserInterface(user, { workspaceLayout: "grid", workspaceScalePercent: 90, keybindings: { sidebar: "Ctrl+B" } });
    saveLocalInterfacePreferences(user, {
      workspaceLayout: "split",
      keybindings: { apply: "Alt+Enter" }
    });
    cacheOnlineUserInterface(user, { workspaceLayout: "single", workspaceScalePercent: 75, keybindings: { sidebar: "Ctrl+B" } });

    const preferences = normalizeWorkspacePreferences(effectiveUserInterface(null, readInterfacePreferences(user)));
    expect(preferences).toMatchObject({
      workspaceLayout: "split", workspaceScalePercent: 75, keybindings: { sidebar: "Ctrl+B", apply: "Alt+Enter" }
    });
    expect(readInterfacePreferences({ ...user, tenant: { id: "store-2" } })).toEqual({});
  });

  it("creates and matches stable keyboard shortcut labels", () => {
    const event = new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true });
    expect(eventToKeybinding(event)).toBe("Ctrl+Enter");
    expect(matchesKeybinding(event, "Ctrl+Enter")).toBe(true);
  });
});
