import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, it, vi } from "vitest";
import { DEFAULT_CABINET } from "@Engine/cabinet/cabinetDefaults.js";
import CabinetEditorPage from "../../src/features/projects/cabinet/CabinetEditorPage.jsx";
import { getProjectFile } from "../../src/shared/cache/project-cache.js";
import { saveCabinetProject } from "../../src/features/projects/cabinet/services/projectSave.js";

vi.mock("axios", () => ({ default: { get: async () => ({ data: { materials: [] } }) } }));
vi.mock("../../src/app/providers/AuthContext.js", () => ({
    useAuth: () => ({ user: null, loading: false })
}));
vi.mock("../../src/shared/components/sideBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/shared/components/projectBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/shared/projects/project-records.js", () => ({
    getProjectRecord: async () => ({ id: "project-1" })
}));
vi.mock("../../src/shared/cache/global-cache.js", async importOriginal => ({
    ...await importOriginal(),
    getGlobalFile: async () => null
}));
vi.mock("../../src/shared/cache/project-cache.js", async importOriginal => ({
    ...await importOriginal(),
    getProjectFile: vi.fn()
}));
vi.mock("../../src/features/projects/cabinet/services/projectSave.js", () => ({
    saveCabinetProject: vi.fn()
}));

it.each([
    { scenario: "a newly opened page", ids: ["first", "second", "third"], existingDestination: false },
    { scenario: "an existing page with numeric cabinet IDs", ids: [101, 102, 103], existingDestination: true }
])("moves the active and checked cabinets to $scenario and saves their coordinates", async ({ ids, existingDestination }) => {
    const sourcePage = existingDestination ? 1 : "page-1";
    const [first, second, third] = ids;
    const placements = {
        [first]: { pageId: sourcePage, x: -40, y: 120 },
        [second]: { pageId: sourcePage, x: 620, y: 180 },
        [third]: { pageId: sourcePage, x: 1400, y: 0 }
    };
    const cabinets = ["Erster Korpus", "Zweiter Korpus", "Dritter Korpus"].map((name, index) => ({
        ...DEFAULT_CABINET, id: ids[index], name
    }));
    getProjectFile.mockImplementation(async ({ file }) => ({
        "cabinet.json": cabinets,
        "cabinetWorkspace.json": {
            version: 2,
            activePageId: sourcePage,
            pages: [
                { id: sourcePage, name: "Seite 1" },
                ...(existingDestination ? [{ id: 2, name: "Seite 2" }] : [])
            ],
            placements
        }
    })[file]);

    const { container } = render(
        <MemoryRouter initialEntries={["/projects/cabinet/project-1"]}>
            <Routes>
                <Route path="/projects/cabinet/:projectId" element={<CabinetEditorPage />} />
            </Routes>
        </MemoryRouter>
    );
    const list = within(container.querySelector('[data-tour="project-cabinet-list"]'));
    fireEvent.click(await list.findByRole("checkbox", { name: /Erster Korpus gemeinsam/ }));
    fireEvent.click(list.getByRole("checkbox", { name: /Zweiter Korpus gemeinsam/ }));
    if (!existingDestination) fireEvent.click(list.getByRole("button", { name: "Seite hinzufügen" }));
    const destination = list.getByRole("option", { name: "Seite 2" });
    expect(list.getByLabelText("Zielseite")).toHaveValue(destination.value);
    fireEvent.click(list.getByRole("button", { name: "Verschieben" }));

    expect([...container.querySelectorAll("[data-cabinet-id]")].map(node => node.dataset.cabinetId).sort())
        .toEqual([String(first), String(second)].sort());
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(saveCabinetProject).toHaveBeenCalledWith(expect.objectContaining({
        workspace: expect.objectContaining({
            activePageId: destination.value,
            placements: {
                [first]: expect.objectContaining({ ...placements[first], pageId: destination.value }),
                [second]: expect.objectContaining({ ...placements[second], pageId: destination.value }),
                [third]: expect.objectContaining({ ...placements[third], pageId: String(sourcePage) })
            }
        })
    })));
});
