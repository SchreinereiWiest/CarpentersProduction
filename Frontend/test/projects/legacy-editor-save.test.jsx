import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_CABINET } from "@Engine/cabinet/cabinetDefaults.js";
import CabinetEditorPage from "../../src/features/projects/cabinet/CabinetEditorPage.jsx";
import LegacyProjectEditorPage from "../../src/features/projects/legacy-editor/LegacyProjectEditorPage.jsx";
import { importCadData } from "../../src/features/projects/legacy-editor/importCAD.js";
import { readPlateEdgeConfiguration } from "../../src/features/projects/legacy-editor/plateEdgeConfiguration.js";

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), uploadProjectFile: vi.fn() }));
vi.mock("axios", () => ({ default: { get: mocks.get, post: mocks.post } }));
vi.mock("../../src/app/providers/AuthContext.js", () => ({
    useAuth: () => ({ user: null, loading: false })
}));
vi.mock("../../src/shared/components/sideBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/shared/cache/project-cache.js", async original => ({
    ...await original(),
    uploadProjectFile: mocks.uploadProjectFile
}));
vi.mock("../../src/shared/cache/global-cache.js", async original => ({
    ...await original(),
    getGlobalFile: async ({ file }) => file === "settings-cabinet.json" ? { materialId: "board" } : null
}));

const materials = [
    { id: "board", materialNumber: "PL-19", thickness: 19 },
    { id: 1, materialNumber: "EDGE-A", thickness: 1, edgePricePerMeter: 1 },
    { id: 2, materialNumber: "EDGE-B", thickness: 2, edgePricePerMeter: 2 }
];

beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    mocks.get.mockImplementation(async url => ({
        data: url === "/api/materials/get"
            ? { materials }
            : { customer: { id: "customer-1", company: "Schreinerei" } }
    }));
    mocks.post.mockResolvedValue({ data: { id: "project-1" } });
});

it("keeps the configured sides and both material slots when saving a plate and reopening it", async () => {
    const cadData = [{
        PID: "group", Objektname: "Testkorpus", Plattentyp: "KO", Anzahl: 1,
        Children: [{
            PID: "part", Objektname: "Testplatte", Plattentyp: "Boden", Anzahl: 1,
            L: 600, B: 400, T: 19, MID: "PL-19", ERID: "OLD-EDGE", ETID: "EDGE-B", EBID: "EDGE-A",
            CNC: { operations: [] }
        }]
    }];
    render(
        <MemoryRouter initialEntries={[{ pathname: "/projects/create/project-1", state: { mode: "edit", cadData } }]}>
            <Routes>
                <Route path="/projects/create/:id" element={<LegacyProjectEditorPage />} />
                <Route path="/projects" element={<div>Projekte</div>} />
            </Routes>
        </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole("button", { name: /Testkorpus/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Testplatte/ }));
    const standard = screen.getByRole("combobox", { name: "Kantenmaterial Standard" });
    fireEvent.focus(standard);
    fireEvent.change(standard, { target: { value: "EDGE-B" } });
    fireEvent.click(screen.getByRole("option", { name: /EDGE-B/ }));
    fireEvent.click(screen.getByTitle("Links – Keine Kante"));
    fireEvent.click(screen.getByTitle("Links – Standard (EDGE-B)"));
    fireEvent.click(screen.getByTitle("Links – Material 2 (EDGE-B)"));
    fireEvent.click(screen.getByRole("button", { name: "Platte speichern" }));
    fireEvent.click(screen.getByRole("button", { name: /^Testplatte/ }));
    expect(screen.getByTitle("Unten – Standard (EDGE-B)")).toBeInTheDocument();
    expect(screen.getByTitle("Oben – Material 2 (EDGE-B)")).toBeInTheDocument();
    expect(screen.getByTitle("Rechts – Weitere Kante (OLD-EDGE)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Platte speichern" }));
    fireEvent.click(screen.getByRole("button", { name: "Gruppe speichern" }));
    fireEvent.click(screen.getByRole("button", { name: "Projekt speichern" }));
    await screen.findByText("Projekte");
    const saved = mocks.uploadProjectFile.mock.calls.find(([file]) => file.file === "list.json")[0].data;
    expect(saved[0].Children[0]).toMatchObject({
        ETID: "EDGE-B", EBID: "EDGE-B", ERID: "OLD-EDGE", ELID: "", Kante: ":OLD-EDGE:EDGE-B:EDGE-B",
        CNC: { operations: [] }
    });
    const [reopened] = importCadData(saved, materials);
    expect(readPlateEdgeConfiguration(reopened.Children[0]).slots).toEqual({
        left: "", right: "custom", top: "secondary", bottom: "primary"
    });
});

it("saves the cabinet, part list and workspace after continuing to project creation", async () => {
    const { container } = render(
        <MemoryRouter initialEntries={["/Kontakte/NewProject/customer-1"]}>
            <Routes>
                <Route path="/Kontakte/NewProject/:userId" element={<CabinetEditorPage />} />
                <Route path="/projects/create/list" element={<LegacyProjectEditorPage />} />
                <Route path="/projects" element={<div>Projekte</div>} />
            </Routes>
        </MemoryRouter>
    );
    await screen.findByDisplayValue("Korpus 1");
    fireEvent.click(screen.getByRole("button", { name: "Seite hinzufügen" }));
    fireEvent.click(screen.getByRole("button", { name: "Verschieben" }));
    fireEvent.change(screen.getByLabelText("X-Position des aktiven Korpus"), { target: { value: "125" } });
    fireEvent.change(screen.getByLabelText("Y-Position des aktiven Korpus"), { target: { value: "50" } });
    const drawing = container.querySelector('[data-tour="project-cabinet-viewport"] svg');
    drawing.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 });
    fireEvent.click(screen.getByRole("button", { name: "+ Horizontal" }));
    fireEvent.click(drawing, { clientX: 400, clientY: 300 });
    fireEvent.click(screen.getByRole("button", { name: "Linie sperren" }));
    fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
    fireEvent.change(await screen.findByPlaceholderText("Name"), { target: { value: "Testprojekt" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Projekt speichern" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Projekt speichern" }));
    await screen.findByText("Projekte");

    expect(mocks.post).toHaveBeenCalledWith("/api/projects/new", expect.objectContaining({
        customerId: "customer-1", title: "Testprojekt"
    }), expect.anything());
    const documents = Object.fromEntries(mocks.uploadProjectFile.mock.calls.map(([file]) => [file.file, file.data]));
    const [cabinet] = documents["cabinet.json"];
    expect(cabinet).toMatchObject({ width: DEFAULT_CABINET.width, materialId: "board" });
    expect(documents["list.json"][0].Children.length).toBeGreaterThan(0);
    const workspace = documents["cabinetWorkspace.json"];
    expect(workspace.pages).toHaveLength(2);
    expect(workspace.placements[cabinet.id]).toMatchObject({
        pageId: workspace.pages[1].id, x: 125, y: 50, positionExpressions: { x: "125", y: "50" }
    });
    expect(workspace.guides[workspace.pages[1].id].interior[0]).toMatchObject({
        layer: "interior", orientation: "horizontal", locked: true, position: expect.any(Number)
    });
});

it("writes edge changes on standalone plates as well as child plates", async () => {
    const cadData = [{
        PID: "part", Objektname: "Einzelplatte", Plattentyp: "plate", Anzahl: 1,
        L: 600, B: 400, T: 19, MID: "PL-19", ETID: "EDGE-B", EBID: "EDGE-A"
    }];
    render(
        <MemoryRouter initialEntries={[{ pathname: "/projects/create/project-1", state: { mode: "edit", cadData } }]}>
            <Routes>
                <Route path="/projects/create/:id" element={<LegacyProjectEditorPage />} />
                <Route path="/projects" element={<div>Projekte</div>} />
            </Routes>
        </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Einzelplatte/ }));
    const secondary = screen.getByRole("combobox", { name: "Kantenmaterial 2" });
    fireEvent.focus(secondary);
    fireEvent.change(secondary, { target: { value: "EDGE-A" } });
    fireEvent.click(screen.getByRole("option", { name: /EDGE-A/ }));
    fireEvent.click(screen.getByRole("button", { name: "Platte speichern" }));
    fireEvent.click(screen.getByRole("button", { name: "Projekt speichern" }));
    await screen.findByText("Projekte");

    expect(mocks.uploadProjectFile).toHaveBeenCalledWith(expect.objectContaining({
        file: "list.json",
        data: [expect.objectContaining({
            ETID: "EDGE-A", EBID: "EDGE-A",
            EdgeMaterialSlots: expect.objectContaining({ top: "secondary", bottom: "primary" })
        })]
    }));
});
