import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    get: vi.fn(),
    put: vi.fn(),
    getProjectFile: vi.fn(),
    uploadProjectFile: vi.fn(),
    loadCadFile: vi.fn()
}));

vi.mock("axios", () => ({
    default: {
        get: mocks.get,
        put: mocks.put
    }
}));

vi.mock("../../src/shared/components/sideBar.jsx", () => ({
    default: () => <div>Sidebar</div>
}));

vi.mock("../../src/shared/components/projectBar.jsx", () => ({
    default: () => <div>Projektleiste</div>
}));

vi.mock("../../src/features/projects/measurement/import/cadLoader.js", () => ({
    loadCadFile: mocks.loadCadFile
}));

vi.mock("../../src/features/projects/part-list/createPDF.js", () => ({
    createPartsListPDF: vi.fn()
}));

vi.mock("../../src/shared/cache/project-cache.js", () => ({
    getProjectFile: mocks.getProjectFile,
    uploadProjectFile: mocks.uploadProjectFile
}));

vi.mock("../../src/shared/api/file-api.js", () => ({
    downloadFile: vi.fn(),
    uploadJSONFile: vi.fn()
}));

import PartListPage from "../../src/features/projects/part-list/PartListPage.jsx";
import { processContent } from "../../src/features/projects/part-list/listProcess.js";

describe("Notizen in der Teileliste", () => {
    beforeEach(() => {
        mocks.get.mockResolvedValue({
            data: {
                project: {
                    id: "project-1",
                    customerId: "customer-1",
                    title: "Küche",
                    description: "",
                    status: "active",
                    internalNotes: "Bestehende Notiz",
                    files: [{
                        fileName: "Planung.json",
                        mimeType: "application/json"
                    }]
                }
            }
        });
        mocks.put.mockResolvedValue({
            data: {
                id: "project-1",
                customerId: "customer-1",
                title: "Küche",
                description: "",
                status: "active",
                internalNotes: "Neue Notiz"
            }
        });
        mocks.getProjectFile.mockResolvedValue([
            { PID: "cabinet-1", Objektname: "Schrank", Children: [{ PID: "part-1" }] }
        ]);
        mocks.loadCadFile.mockResolvedValue([]);
        mocks.uploadProjectFile.mockResolvedValue({ data: [] });
    });

    it("speichert die Notiz über Update und baut die Liste bei jedem Klick neu", async () => {
        render(
            <MemoryRouter initialEntries={["/projects/list/project-1"]}>
                <Routes>
                    <Route path="/projects/list/:projectId" element={<PartListPage />} />
                </Routes>
            </MemoryRouter>
        );

        const notes = await screen.findByRole("textbox", { name: "Notizen" });
        await waitFor(() => expect(notes).toHaveValue("Bestehende Notiz"));

        fireEvent.change(notes, { target: { value: "Neue Notiz" } });
        fireEvent.click(screen.getByRole("button", { name: "Update" }));

        await waitFor(() => expect(mocks.put).toHaveBeenCalledWith(
            "/api/projects/update/project-1",
            expect.objectContaining({ internalNotes: "Neue Notiz" })
        ));
        await waitFor(() => expect(mocks.uploadProjectFile).toHaveBeenCalledTimes(1));

        fireEvent.click(screen.getByRole("button", { name: "Update" }));
        await waitFor(() => expect(mocks.uploadProjectFile).toHaveBeenCalledTimes(2));
    });

    it("richtet alle Gruppen in einer Tabelle aus und zeigt die belegten Plattenseiten", async () => {
        mocks.getProjectFile.mockResolvedValue([
            { PID: "group-1", Objektname: "Unterschrank", Children: [{ PID: "part-1", Objektname: "Seite", ELID: "Eiche", ETID: "Weiß" }] },
            { PID: "group-2", Objektname: "Oberschrank", Children: [{ PID: "part-2", Objektname: "Boden", Kante: ":Weiß::" }] },
            { PID: "standalone", Plattentyp: "plate", Objektname: "Einzelplatte", EBID: "Nussbaum" }
        ]);
        render(
            <MemoryRouter initialEntries={["/projects/list/project-1"]}>
                <Routes>
                    <Route path="/projects/list/:projectId" element={<PartListPage />} />
                </Routes>
            </MemoryRouter>
        );
        const table = await screen.findByRole("table");
        expect(within(table).getByRole("columnheader", { name: "Kanten" })).toBeInTheDocument();
        expect(within(table).getByRole("heading", { name: "Unterschrank" })).toBeInTheDocument();
        expect(within(table).getByRole("heading", { name: "Oberschrank" })).toBeInTheDocument();
        expect(within(table).getByRole("img", { name: "Kanten links (Eiche), oben (Weiß)" })).toBeInTheDocument();
        expect(within(table).getByRole("img", { name: "Kanten rechts (Weiß)" })).toBeInTheDocument();
        expect(within(table).getByRole("img", { name: "Kanten unten (Nussbaum)" })).toBeInTheDocument();
    });

    it("fasst gleich große Platten mit unterschiedlichen Kanten nicht zusammen", () => {
        const plate = { PID: "part", BPID: "group", Anzahl: 1, L: 600, B: 400, T: 19, MID: "PL-19" };
        const group = { PID: "group", Anzahl: 1, L: 600, B: 400, T: 800 };
        const result = processContent([
            { ...group, Children: [{ ...plate, ELID: "EDGE-A" }, { ...plate, PID: "part-2", ETID: "EDGE-A" }] },
            { ...group, PID: "group-2", Children: [{ ...plate, PID: "part-3", ERID: "EDGE-A" }, { ...plate, PID: "part-4", ETID: "EDGE-A" }] }
        ]);
        expect(result).toHaveLength(2);
        expect(result[0].Children).toHaveLength(2);
    });
});
