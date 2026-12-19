import GlobalKeybindings from "../../src/shared/workspace/GlobalKeybindings.jsx";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useParams } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import axios from "axios";
import { DEFAULT_CABINET } from "@Engine/cabinet/cabinetDefaults.js";
import CabinetEditorPage from "../../src/features/projects/cabinet/CabinetEditorPage.jsx";
import { getProjectFile } from "../../src/shared/cache/project-cache.js";
import { saveCabinetProject } from "../../src/features/projects/cabinet/services/projectSave.js";
import { getProjectRecord } from "../../src/shared/projects/project-records.js";

vi.mock("axios", () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock("../../src/app/providers/AuthContext.js", () => ({
    useAuth: () => ({ user: null, loading: false })
}));
vi.mock("../../src/shared/components/sideBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/shared/components/projectBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/shared/projects/project-records.js", () => ({
    getProjectRecord: vi.fn()
}));
vi.mock("../../src/shared/cache/global-cache.js", async importOriginal => ({
    ...await importOriginal(),
    getGlobalFile: async () => null
}));
vi.mock("../../src/shared/cache/project-cache.js", async importOriginal => ({
    ...await importOriginal(),
    getProjectFile: vi.fn(),
    syncProjectForProduction: async () => undefined
}));
vi.mock("../../src/features/projects/cabinet/services/projectSave.js", () => ({
    saveCabinetProject: vi.fn()
}));

beforeEach(() => {
    getProjectRecord.mockReset().mockResolvedValue({ id: "project-1" });
    axios.get.mockReset().mockResolvedValue({ data: { materials: [] } });
    axios.post.mockReset();
});

it("bietet für rein lokale Projekte keine Serverprüfung an", async () => {
    getProjectRecord.mockResolvedValue({ id: "project-1", title: "Lokale Planung", localOnly: true });
    getProjectFile.mockImplementation(async ({ includeFileVersion }) => includeFileVersion ? { data: null } : null);
    render(<MemoryRouter initialEntries={["/Projects/Cabinet/project-1"]}>
        <Routes><Route path="/Projects/Cabinet/:projectId" element={<CabinetEditorPage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText("Lokale Planung");
    const toggle = screen.getByRole("button", { name: "Prüfung anzeigen" });
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAttribute("title", "Lokales Projekt für die Prüfung zuerst hochladen.");
    expect(axios.get.mock.calls.some(([url]) => url.endsWith("/preflight"))).toBe(false);
});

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
    getProjectFile.mockImplementation(async ({ file, includeFileVersion }) => {
        const data = file === "cabinet.json" ? cabinets : file === "cabinetWorkspace.json" ? {
            version: 2,
            activePageId: sourcePage,
            pages: [
                { id: sourcePage, name: "Seite 1" },
                ...(existingDestination ? [{ id: 2, name: "Seite 2" }] : [])
            ],
            placements
        } : null;
        return includeFileVersion ? { data, fileVersion: null } : data;
    });

    const { container } = render(
        <GlobalKeybindings><MemoryRouter initialEntries={["/projects/cabinet/project-1"]}>
            <Routes>
                <Route path="/projects/cabinet/:projectId" element={<CabinetEditorPage />} />
            </Routes>
        </MemoryRouter></GlobalKeybindings>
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
    saveCabinetProject.mockClear();
    const canvas = container.querySelector('[data-tour="project-cabinet-viewport"] svg');
    if (!canvas) throw new Error("Missing cabinet viewport");
    let finishSave;
    saveCabinetProject.mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve; }));
    expect(fireEvent.keyDown(canvas, { ctrlKey: true, key: "s" })).toBe(false);
    fireEvent.keyDown(canvas, { ctrlKey: true, key: "s" });
    expect(saveCabinetProject).toHaveBeenCalledOnce();
    expect(saveCabinetProject).toHaveBeenCalledWith(expect.objectContaining({
        overwriteManual: false,
        workspace: expect.objectContaining({
            activePageId: destination.value,
            placements: {
                [first]: expect.objectContaining({ ...placements[first], pageId: destination.value }),
                [second]: expect.objectContaining({ ...placements[second], pageId: destination.value }),
                [third]: expect.objectContaining({ ...placements[third], pageId: String(sourcePage) })
            }
        })
    }));
    finishSave();
    await waitFor(() => expect(screen.getByRole("button", { name: "Speichern" })).toBeEnabled());

    fireEvent.keyDown(canvas, { ctrlKey: true, key: "z" });
    expect(screen.getByText("Ungespeicherte Änderungen")).toBeInTheDocument();
    fireEvent.keyDown(canvas, { ctrlKey: true, shiftKey: true, key: "Z" });
    expect(screen.queryByText("Ungespeicherte Änderungen")).not.toBeInTheDocument();

    fireEvent.keyDown(canvas, { ctrlKey: true, key: "z" });
    fireEvent.keyDown(canvas, { ctrlKey: true, key: "s" });
    await waitFor(() => expect(saveCabinetProject).toHaveBeenCalledTimes(2));
    expect(saveCabinetProject.mock.lastCall[0].workspace.placements[first].pageId).toBe(String(sourcePage));
    expect(saveCabinetProject.mock.lastCall[0].workspace.placements[second].pageId).toBe(String(sourcePage));
});

it.each(["Weiter", "Überspringen"])("öffnet über %s einen erstellbaren Teilelistenentwurf", async action => {
    const { readPartListDraft } = await import("../../src/features/projects/part-list/partListDraft.js");
    function Destination() {
        const { draftId } = useParams();
        return <output data-testid="handoff-draft">{draftId}</output>;
    }
    getProjectFile.mockResolvedValue(null);
    render(<MemoryRouter initialEntries={["/Projects/Create"]}>
        <Routes>
            <Route path="/Projects/Create" element={<CabinetEditorPage />} />
            <Route path="/Projects/List/Draft/:draftId" element={<Destination />} />
        </Routes>
    </MemoryRouter>);
    await screen.findAllByText("Korpus 1");
    fireEvent.click(await screen.findByRole("button", { name: action }));
    const draftId = (await screen.findByTestId("handoff-draft")).textContent;
    const draft = await readPartListDraft(draftId);
    expect(draft.projectId).toBeNull();
    if (action === "Weiter") {
        expect(draft.cabinets).toHaveLength(1);
        expect(draft.parts[0]).toMatchObject({ Plattentyp: "KO", Objektname: "Korpus 1" });
        expect(draft.cabinetWorkspace.placements).toHaveProperty(String(draft.cabinets[0].id));
    } else {
        expect(draft.cabinets).toBeNull();
        expect(draft.parts).toEqual([]);
    }
});

it("öffnet gruppierte Befunde auf der richtigen Seite und schützt den Entwurf beim Speichern und erneuten Prüfen", async () => {
    const documents = {
        "cabinet.json": { id: "cabinets", version: 1 },
        "cabinetWorkspace.json": { id: "workspace", version: 1 }
    };
    const cabinets = [
        { ...DEFAULT_CABINET, id: "first", name: "Korpus Eins" },
        { ...DEFAULT_CABINET, id: "second", name: "Korpus Zwei", fronts: [
            { id: "front-a", x: 0, y: 0, width: 300, height: 720 },
            { id: "front-b", x: 302, y: 0, width: 298, height: 720 }
        ] }
    ];
    const workspace = {
        version: 2, activePageId: "page-1", pages: [{ id: "page-1", name: "Seite 1" }, { id: "page-2", name: "Seite 2" }],
        placements: { first: { pageId: "page-1", x: 0, y: 0 }, second: { pageId: "page-2", x: 0, y: 0 } }
    };
    getProjectFile.mockImplementation(async ({ file, includeFileVersion }) => {
        const data = file === "cabinet.json" ? cabinets : file === "cabinetWorkspace.json" ? workspace : null;
        return includeFileVersion ? { data, fileVersion: documents[file] } : data;
    });
    const object = { cabinetId: "second", frontId: "front-a", relatedFrontId: "front-b" };
    const anchor = { x: 301, y: 0, x2: 301, y2: 720 };
    const finding = {
        ruleId: "FRONT-04", group: "Fronten", severity: "error", title: "Horizontale Zwischenfuge", object, anchor,
        expected: 4, actual: 2, tolerance: 0.1, unit: "mm", hint: "Frontposition prüfen."
    };
    const overlap = {
        ...finding, ruleId: "FRONT-03", title: "Fronten überlappen", expected: "Keine Überlappung", actual: "front-b"
    };
    const part = { ruleId: "EDGE-05", group: "Kanten", severity: "warning", title: "Kante fehlt", object: { pid: "00012" } };
    let server = { status: "failed", documents, run: {
        id: "original", revision: "001", findings: [finding, overlap, part], summary: { error: 2, warning: 1 }
    } };
    axios.get.mockImplementation(async url => ({ data: url.endsWith("/preflight") ? server : { materials: [] } }));
    axios.post.mockImplementation(async (url, decision) => {
        if (url.endsWith("/confirmation")) {
            const accepted = { ...finding, severity: "exception", originalSeverity: "error", exceptionReason: "" };
            const findings = [decision.action === "accept" ? accepted : finding, overlap, part];
            server = { ...server, run: { id: decision.action, revision: "002", findings,
                summary: { error: decision.action === "accept" ? 1 : 2, warning: 1, exception: decision.action === "accept" ? 1 : 0 } } };
        } else {
            server = { ...server, status: "review", run: { id: "recheck", revision: "003", findings: [], summary: {} } };
        }
        return { data: server };
    });
    saveCabinetProject.mockImplementationOnce(async () => {
        const saved = { ...documents, "cabinet.json": { ...documents["cabinet.json"], version: 2 } };
        server = { ...server, status: "stale", documents: saved };
        return { status: "saved", documents: saved };
    });

    const { container } = render(<GlobalKeybindings>
        <MemoryRouter initialEntries={["/Projects/Cabinet/project-1"]}>
            <Routes><Route path="/Projects/Cabinet/:projectId" element={<CabinetEditorPage />} /></Routes>
        </MemoryRouter>
    </GlobalKeybindings>);
    const toggle = screen.getByRole("button", { name: "Prüfung anzeigen" });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle.nextElementSibling).toBe(screen.getByRole("button", { name: "Speichern" }));
    expect(axios.get.mock.calls.some(([url]) => url.endsWith("/preflight"))).toBe(false);
    fireEvent.click(toggle);
    fireEvent.click(await screen.findByRole("button", { name: "Befunde (3)" }));
    expect(container.querySelector("[data-preflight-marker]")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Horizontale Zwischenfuge/ }));
    let popover = await screen.findByRole("dialog", { name: "Horizontale Zwischenfuge" });
    expect(container.querySelector("[data-cabinet-id='second']")).toBeInTheDocument();
    expect(screen.queryByText("Ungespeicherte Änderungen")).not.toBeInTheDocument();
    expect(container.querySelectorAll("[data-preflight-marker]")).toHaveLength(1);
    expect(within(popover).getByText("0,1 mm")).toBeInTheDocument();
    fireEvent.click(within(popover).getByRole("button", { name: /Befund 2/ }));
    popover = screen.getByRole("dialog", { name: "Fronten überlappen" });
    expect(within(popover).queryByRole("button", { name: "Als akzeptabel anerkennen" })).not.toBeInTheDocument();

    fireEvent.keyDown(popover, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const marker = screen.getByRole("button", { name: "2 Befunde · Fehler" });
    fireEvent.keyDown(marker, { key: " " });
    popover = screen.getByRole("dialog", { name: "Horizontale Zwischenfuge" });
    fireEvent.click(within(popover).getByRole("button", { name: "Als akzeptabel anerkennen" }));
    expect(await screen.findByText("Befund akzeptiert.")).toBeInTheDocument();
    expect(axios.post).toHaveBeenCalledWith("/api/projects/project-1/preflight/runs/original/findings/0/confirmation",
        { action: "accept", reason: "", confirmNewRelease: false, revision: "001" });
    fireEvent.keyDown(screen.getByRole("button", { name: "2 Befunde · Fehler" }), { key: "Enter" });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Akzeptanz zurücknehmen" }));
    expect(await screen.findByText("Akzeptanz zurückgenommen.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Kante fehlt/ }));
    expect(within(screen.getByRole("dialog")).getByRole("link", { name: "In Partlist öffnen" }))
        .toHaveAttribute("href", "/Projects/List/project-1?pid=00012");
    fireEvent.pointerDown(screen.getByRole("button", { name: "Seite hinzufügen" }));
    fireEvent.click(screen.getByRole("button", { name: "Seite hinzufügen" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Änderungen noch nicht geprüft. Bitte zuerst speichern.")).toBeInTheDocument();
    expect(container.querySelector("[data-preflight-marker]")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    fireEvent.click(await screen.findByRole("button", { name: "Erneut prüfen" }));
    expect(await screen.findByText("Keine Abweichungen gefunden.")).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.queryByRole("region", { name: "Prüfung im Cabinet-Editor" })).not.toBeInTheDocument();
});
