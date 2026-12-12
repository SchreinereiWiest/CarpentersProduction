import GlobalKeybindings from "../../src/shared/workspace/GlobalKeybindings.jsx";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

const dialogMethods = Object.getOwnPropertyDescriptors(HTMLDialogElement.prototype);

function renderPartList() {
    return render(
        <MemoryRouter initialEntries={["/projects/list/project-1"]}>
            <Routes>
                <Route path="/projects/list/:projectId" element={<PartListPage />} />
            </Routes>
        </MemoryRouter>
    );
}

function mockNativeDialog() {
    Object.defineProperties(HTMLDialogElement.prototype, {
        showModal: { configurable: true, value() { this.open = true; } },
        close: { configurable: true, value() { this.open = false; } }
    });
}

describe("Notizen in der Teileliste", () => {
    afterEach(() => {
        cleanup();
        for (const method of ["showModal", "close"]) {
            if (dialogMethods[method]) Object.defineProperty(HTMLDialogElement.prototype, method, dialogMethods[method]);
            else delete HTMLDialogElement.prototype[method];
        }
    });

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
        mocks.getProjectFile.mockImplementation(async ({ file }) => file === "list.json" ? [
            { PID: "cabinet-1", Objektname: "Schrank", Children: [{ PID: "part-1" }] }
        ] : null);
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

        await screen.findByText("Teileliste aktualisiert");
        fireEvent.click(screen.getByRole("button", { name: "Update" }));
        await waitFor(() => expect(mocks.uploadProjectFile).toHaveBeenCalledTimes(2));
    });

    it("speichert per Strg+S nur die Notizen", async () => {
        render(<GlobalKeybindings>
            <MemoryRouter initialEntries={["/projects/list/project-1"]}>
                <Routes><Route path="/projects/list/:projectId" element={<PartListPage />} /></Routes>
            </MemoryRouter>
        </GlobalKeybindings>);

        const notes = await screen.findByRole("textbox", { name: "Notizen" });
        await waitFor(() => expect(notes).toHaveValue("Bestehende Notiz"));
        fireEvent.change(notes, { target: { value: "Neue Notiz" } });
        expect(fireEvent.keyDown(notes, { key: "s", ctrlKey: true })).toBe(false);
        expect(await screen.findByText("Notizen gespeichert")).toBeInTheDocument();
        expect(mocks.put).toHaveBeenCalledExactlyOnceWith(
            "/api/projects/update/project-1",
            { internalNotes: "Neue Notiz" }
        );
        expect(mocks.uploadProjectFile).not.toHaveBeenCalled();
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
        expect(within(table).getByRole("button", { name: "Unterschrank", exact: true })).toBeInTheDocument();
        expect(within(table).getByRole("button", { name: "Oberschrank", exact: true })).toBeInTheDocument();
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

    it("speichert Maß-, Material- und Kantenänderungen aus dem Modal als manuelles Bauteil", async () => {
        mockNativeDialog();
        const materials = [
            { id: "board", materialNumber: "PL-19", thickness: 19 },
            { id: "oak", materialNumber: "Eiche", thickness: 20, maser: true },
            { id: "edge", materialNumber: "EDGE-B", thickness: 2, edgePricePerMeter: 1 }
        ];
        const original = {
            PID: "part", Objektname: "Seite", Plattentyp: "Seite", L: 600, B: 400, T: 19, MID: "PL-19",
            Anzahl: 2, _generatedId: "cabinet:part:1", _cabinetId: "cabinet", CNC: { operations: [] }
        };
        mocks.get.mockImplementation(async url => url === "/api/materials/get"
            ? { data: { materials } }
            : { data: { project: { id: "project-1", files: [] } } });
        mocks.getProjectFile.mockResolvedValue([{ PID: "cabinet", Plattentyp: "KO", Children: [original] }]);
        renderPartList();

        fireEvent.doubleClick(await screen.findByRole("button", { name: "Seite bearbeiten" }));
        const dialog = within(screen.getByRole("dialog", { name: "Bauteil bearbeiten" }));
        fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Eichenseite" } });
        fireEvent.change(dialog.getByLabelText("Länge (mm)"), { target: { value: "625" } });
        fireEvent.change(dialog.getByLabelText("Dicke (mm)"), { target: { value: "20" } });
        const board = dialog.getByRole("combobox", { name: "Plattenmaterial" });
        await waitFor(() => expect(board).toBeEnabled());
        fireEvent.change(board, { target: { value: "Eiche" } });
        fireEvent.click(dialog.getByRole("option", { name: /Eiche/ }));
        const secondary = dialog.getByRole("combobox", { name: "Kantenmaterial 2" });
        fireEvent.change(secondary, { target: { value: "EDGE-B" } });
        fireEvent.click(dialog.getByRole("option", { name: /EDGE-B/ }));
        fireEvent.click(dialog.getByRole("button", { name: "Oben – Keine Kante" }));
        fireEvent.click(dialog.getByRole("button", { name: "Oben – Standard (Eiche)" }));
        expect(dialog.queryByText(/Preset/)).not.toBeInTheDocument();
        fireEvent.click(dialog.getByRole("button", { name: "Platte speichern" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

        const payload = mocks.uploadProjectFile.mock.calls[0][0];
        expect(payload).toMatchObject({ file: "list.json", projectId: "project-1" });
        expect(payload.data[0].Children[0]).toMatchObject({
            PID: "part", Objektname: "Eichenseite", L: 625, B: 400, T: 20, MID: "Eiche",
            Anzahl: 2, ETID: "EDGE-B", EdgeMaterialSlots: { top: "secondary" }, manual: true,
            _manualOrigin: { Objektname: "Seite", _generatedId: "cabinet:part:1" }, CNC: original.CNC
        });
        expect(screen.getByRole("img", { name: "Kanten oben (EDGE-B)" })).toBeInTheDocument();
    });

    it("löscht nur das gewählte Bauteil und schließt das Modal", async () => {
        mockNativeDialog();
        const root = { PID: "cabinet", Plattentyp: "KO", Children: [
            { PID: "part-1", Objektname: "Seite" }, { PID: "part-2", Objektname: "Boden" }
        ] };
        mocks.getProjectFile.mockResolvedValue([root]);
        renderPartList();

        fireEvent.doubleClick(await screen.findByRole("button", { name: "Seite bearbeiten" }));
        fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Platte löschen" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
        expect(mocks.uploadProjectFile).toHaveBeenCalledWith(expect.objectContaining({
            file: "list.json", data: [
                { ...root, Children: [root.Children[1]] },
                expect.objectContaining({ _partListMetadata: true, deleted: [expect.objectContaining({ origin: expect.objectContaining({ PID: "part-1" }) })] })
            ]
        }));
        expect(screen.queryByRole("button", { name: "Seite bearbeiten" })).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Boden bearbeiten" })).toBeInTheDocument();
    });
});
