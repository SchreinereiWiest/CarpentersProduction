import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import axios from "axios";

const mocks = vi.hoisted(() => ({ upload: vi.fn(), user: { id: "user-1", role: "user" } }));

vi.mock("axios", () => ({ default: { get: vi.fn(), put: vi.fn() } }));
vi.mock("../../src/app/providers/AuthContext.js", () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock("../../src/app/theme/ThemeContext.js", () => ({ useTheme: () => ({ theme: "dark", setTheme: vi.fn() }) }));
vi.mock("../../src/shared/cache/global-cache.js", () => ({ uploadGlobalFile: mocks.upload }));
vi.mock("../../src/shared/api/file-api.js", () => ({ uploadJSONFile: vi.fn() }));
vi.mock("../../src/shared/settings/company-settings.js", async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, loadCompanySettings: vi.fn(async () => actual.normalizeCompanySettings({})) };
});

import UserInterfaceSettingsPanel from "../../src/features/company-settings/panels/userInterfaceSettingsPanel.jsx";
import { readInterfacePreferences } from "../../src/shared/workspace/workspace-settings.js";

describe("persönliche Oberflächeneinstellungen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mocks.user = { id: "user-1", role: "user" };
    axios.get.mockResolvedValue({ data: { preferences: { home: {} } } });
    axios.put.mockResolvedValue({ data: { preferences: {} } });
  });

  it("speichert die geänderte Oberfläche im Browser des Benutzers", async () => {
    render(<MemoryRouter><UserInterfaceSettingsPanel /></MemoryRouter>);

    expect(await screen.findByRole("tab", { name: "Startseite" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Allgemein" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Aufmaß" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Tastatur" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Fensterlayout" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Aufmaß" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Tipps anzeigen" }));
    fireEvent.click(screen.getByRole("button", { name: "Einstellungen speichern" }));

    await waitFor(() => expect(readInterfacePreferences(mocks.user).local).toMatchObject({ showTips: false }));
    expect(readInterfacePreferences(mocks.user).local).not.toHaveProperty("workspaceScalePercent");
    expect(axios.put).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
  });
});
