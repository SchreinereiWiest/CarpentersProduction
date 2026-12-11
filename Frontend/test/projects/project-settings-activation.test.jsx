import { mockNativeDialog } from "../helpers/native-dialog.js";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axios from "axios";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, it, vi } from "vitest";
import ProjectSettingsPage from "../../src/features/projects/settings/ProjectSettingsPage.jsx";
import { getProjectRecord } from "../../src/shared/projects/project-records.js";

vi.mock("axios", () => ({ default: { put: vi.fn() } }));
vi.mock("../../src/shared/components/sideBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/shared/components/projectBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/features/projects/legacy-editor/customerSearch.jsx", () => ({ default: () => null }));
vi.mock("../../src/shared/projects/project-records.js", () => ({ getProjectRecord: vi.fn() }));
vi.mock("../../src/shared/cache/project-cache.js", () => ({ syncProjectForProduction: async () => undefined }));

it("warnt in den Projekteinstellungen vor sperrenden Befunden und kann trotzdem aktivieren", async () => {
    mockNativeDialog();
    getProjectRecord.mockResolvedValue({
        title: "Testkorpus", status: "inactive", customer: { id: "customer-1" }, files: []
    });
    axios.put.mockImplementation(async (_url, data) => {
        if (data.status === "active" && !data.confirmWithoutPreflight) {
            throw { response: { data: {
                code: "PREFLIGHT_CONFIRMATION_REQUIRED", message: "Die aktuelle Projektprüfung enthält sperrende Befunde."
            } } };
        }
        return { data };
    });
    render(<MemoryRouter initialEntries={["/Projects/Settings/project-1"]}>
        <Routes>
            <Route path="/Projects/Settings/:projectId" element={<ProjectSettingsPage />} />
        </Routes>
    </MemoryRouter>);

    fireEvent.click(await screen.findByRole("button", { name: /^Aktiv / }));
    fireEvent.click(screen.getByRole("button", { name: "Änderungen speichern" }));
    const warning = await screen.findByRole("alertdialog", { name: "Hinweis zur Projektprüfung" });
    expect(within(warning).getByText("Die aktuelle Projektprüfung enthält sperrende Befunde.")).toBeInTheDocument();
    expect(within(warning).getByRole("link", { name: "Prüfprotokoll öffnen" })).toHaveAttribute("href", "/Projects/Preflight/project-1");
    expect(axios.put).toHaveBeenLastCalledWith("/api/projects/update/project-1", { customerId: "customer-1", status: "active" });

    fireEvent.click(within(warning).getByRole("button", { name: "Trotzdem aktivieren" }));
    await waitFor(() => expect(warning).not.toBeInTheDocument());
    expect(axios.put).toHaveBeenLastCalledWith("/api/projects/update/project-1", {
        customerId: "customer-1", status: "active", confirmWithoutPreflight: true
    });
});
