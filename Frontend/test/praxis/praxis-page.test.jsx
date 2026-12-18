import axios from "axios";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setCutPartFinished } from "@Engine/nesting/cutStatus.js";
import PraxisPage from "../../src/features/praxis/PraxisPage.jsx";

vi.mock("axios", () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock("qrcode", () => ({ default: { toDataURL: async () => "data:image/png;base64,fixture" } }));
vi.mock("../../src/shared/components/sideBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/shared/cache/global-cache.js", () => ({ getGlobalFile: async () => null }));
vi.mock("../../src/features/projects/nesting/nestingscene.jsx", () => ({ default: () => null }));
vi.mock("../../src/features/projects/cutting/cutScene.jsx", () => ({
    default: ({ stack, onSelectPart }) => {
        const entry = stack?.strips[0];
        const item = entry?.layout.items[0];
        return item && <button type="button" onClick={() => onSelectPart({
            key: `${entry.strip.id}-${item.plate.id}-0`,
            stripId: entry.strip.id, stripOriginalIndex: entry.originalIndex,
            plate: item.plate, width: item.width, height: item.height
        })}>Erstes Teil im Zuschnitt wählen</button>;
    }
}));

const boards = [
    { id: "oak", materialNumber: "EICHE", kind: "board", width: 2800, height: 2070, thickness: 19, maser: true },
    { id: "white", materialNumber: "WEISS", kind: "board", width: 2800, height: 2070, thickness: 19 }
];
const methods = Object.getOwnPropertyDescriptors(HTMLDialogElement.prototype);
const jobs = new Map();
const stamp = revision => new Date(Date.UTC(2026, 11, 12, 12, 0, revision)).toISOString();
const reply = data => ({ data: structuredClone(data) });

beforeEach(() => {
    jobs.clear();
    Object.defineProperties(HTMLDialogElement.prototype, {
        showModal: { configurable: true, value() { this.open = true; } },
        close: { configurable: true, value() { this.open = false; } }
    });
    axios.get.mockImplementation(async url => {
        if (url === "/api/materials/get") return reply({ materials: boards });
        if (url === "/api/etickets/settings") return reply({ enabled: true, printerConfigured: false });
        if (url === "/api/praxis") return reply({ jobs: [...jobs.values()] });
        if (url.startsWith("/api/praxis/")) return reply({ job: jobs.get(url.split("/").at(-1)) });
        throw new Error(`Unexpected request ${url}`);
    });
    axios.post.mockImplementation(async (url, body) => {
        if (url !== "/api/praxis") throw new Error(`Unexpected request ${url}`);
        const job = {
            ...body, parts: [], nesting: [], settings: [], revision: 1, partsRevision: 1, nestingPartsRevision: null,
            createdAt: stamp(1), updatedAt: stamp(1)
        };
        jobs.set(job.id, job);
        return reply({ job });
    });
    axios.patch.mockImplementation(async (url, change) => {
        const job = jobs.get(url.split("/").at(-1));
        if (change.revision !== job.revision) {
            throw { response: { status: 409, data: { message: "Vorgang wurde inzwischen geändert." } } };
        }
        const next = { ...job, revision: job.revision + 1, updatedAt: stamp(job.revision + 1) };
        switch (change.action) {
            case "rename": next.title = change.title; break;
            case "parts": next.parts = change.parts; next.partsRevision += 1; break;
            case "settings": next.settings = change.settings; break;
            case "nesting":
                next.nesting = change.nesting;
                next.settings = change.settings;
                if (change.calculated) next.nestingPartsRevision = job.partsRevision;
                break;
            case "cut":
                next.nesting = setCutPartFinished(job.nesting, change.sheetIndex, change.partId, change.finished);
                break;
            default: throw new Error("Unexpected action");
        }
        jobs.set(job.id, next);
        return reply({ job: next });
    });
    axios.delete.mockImplementation(async (url, { data }) => {
        const id = url.split("/").at(-1);
        expect(data.revision).toBe(jobs.get(id).revision);
        jobs.delete(id);
    });
});

afterEach(() => {
    cleanup();
    for (const method of ["showModal", "close"]) {
        if (methods[method]) Object.defineProperty(HTMLDialogElement.prototype, method, methods[method]);
        else delete HTMLDialogElement.prototype[method];
    }
});

const open = path => render(<MemoryRouter initialEntries={[path]}>
    <Routes><Route path="/Fertigung/Praxis/:jobId?" element={<PraxisPage />} /></Routes>
</MemoryRouter>);

async function click(name, role = "button") {
    if (name === "Nesting berechnen") {
        const toggle = screen.queryByRole("button", { name: "Nesting-Aktionen", expanded: false });
        if (toggle) fireEvent.click(toggle);
    }
    const item = await screen.findByRole(role, { name, exact: true });
    if (role === "button") await waitFor(() => expect(item).toBeEnabled());
    fireEvent.click(item);
}

async function rename(title) {
    await click("Umbenennen");
    fireEvent.change(await screen.findByLabelText("Titel"), { target: { value: title } });
    await click("Titel speichern");
    await screen.findByRole("heading", { name: title });
}

it("verwendet die gemeinsame Part List, berechnet Nesting und stellt den richtigen Cut-Stand aus der Historie wieder her", async () => {
    open("/Fertigung/Praxis");
    await click("Erstes Nesting erstellen");
    await rename("Werkbank Zuschnitt");
    const id = [...jobs.keys()][0];
    await click("Nesting", "link");
    await click("Nesting berechnen");
    expect(await screen.findByText(/mindestens ein Bauteil/)).toBeInTheDocument();
    expect(jobs.get(id).nesting).toEqual([]);

    await click("Bauteile", "link");
    await click("Gruppe anlegen");
    let dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Fächer" } });
    fireEvent.click(dialog.getByRole("button", { name: "Gruppe speichern" }));
    await click("Bauteil in Fächer anlegen");
    dialog = within(screen.getByRole("dialog"));
    const length = dialog.getByLabelText("Länge (mm)");
    const width = dialog.getByLabelText("Breite (mm)");
    expect(length).toHaveFocus();
    fireEvent.keyDown(length, { key: "Enter" });
    expect(width).toHaveFocus();
    const material = dialog.getByRole("combobox", { name: "Plattenmaterial" });
    await waitFor(() => expect(material).toBeEnabled());
    fireEvent.change(material, { target: { value: "EICHE" } });
    fireEvent.click(dialog.getByRole("option", { name: /EICHE/ }));
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Erster Boden" } });
    fireEvent.click(dialog.getByRole("button", { name: "Hinzufügen und weiter" }));

    await waitFor(() => expect(jobs.get(id).parts[0]?.Children).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveAccessibleName("Bauteil anlegen"));
    dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByLabelText("Länge (mm)")).toHaveFocus();
    expect(dialog.getByRole("combobox", { name: "Plattenmaterial" })).toHaveValue("EICHE (19 mm)");
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Zweiter Boden" } });
    await click("Platte speichern");

    await waitFor(() => expect(jobs.get(id).parts[0].Children).toHaveLength(2));
    await click("Nesting", "link");
    await click("Einstellungen");
    const settings = within(screen.getByRole("dialog", { name: "Nesting Einstellungen" }));
    fireEvent.change(settings.getByLabelText("Rand zur Außenkante"), { target: { value: "12" } });
    fireEvent.click(settings.getByRole("button", { name: "Übernehmen" }));
    await click("Speichern");
    await waitFor(() => expect(jobs.get(id).settings[0].margin).toBe(12));
    await click("Nesting berechnen");
    await waitFor(() => expect(jobs.get(id).nesting[0]).toMatchObject({ MID: "EICHE", settings: { margin: 12, allowRotation: false } }));

    await click("Cut", "link");
    await click("Erstes Teil im Zuschnitt wählen");
    await click("Als fertig markieren");
    expect(await screen.findByRole("button", { name: "Als offen markieren" })).toBeEnabled();
    await click("Eticket drucken");
    const ticket = within(screen.getByRole("dialog"));
    expect(ticket.getByText(/PID 1 · Instanz/)).toBeInTheDocument();
    const link = new URL(ticket.getByRole("link", { name: "Bauteil im Zuschnitt öffnen" }).href);
    expect(link.pathname).toBe(`/Fertigung/Praxis/${id}`);
    expect(link.searchParams.get("mode")).toBe("cut");
    expect(link.searchParams.get("pid")).toBe(jobs.get(id).parts[0].Children[0].PID);
    fireEvent.click(ticket.getAllByRole("button", { name: "Schließen" })[0]);

    await click("+ Neues Nesting");
    await screen.findByRole("heading", { name: /^Zuschnitt –/ });
    await rename("Separater Zuschnitt");
    const secondId = [...jobs.keys()].find(key => key !== id);
    expect(jobs.get(secondId).nesting).toEqual([]);
    await click(/Werkbank Zuschnitt/, "link");
    await click("Cut", "link");
    await click("Erstes Teil im Zuschnitt wählen");
    expect(screen.getByRole("button", { name: "Als offen markieren" })).toBeEnabled();

    cleanup();
    const finished = jobs.get(id).nesting[0].strips.flatMap(strip => strip.plates).find(plate => plate.finished);
    open(`/Fertigung/Praxis/${id}?mode=cut&pid=${finished.original.PID}&instance=${finished.id}`);
    expect(await screen.findByRole("button", { name: "Als offen markieren" })).toBeEnabled();

    await click("Bauteile", "link");
    await click("Einzelbauteil anlegen");
    await click("Platte speichern");
    await waitFor(() => expect(jobs.get(id).partsRevision).not.toBe(jobs.get(id).nestingPartsRevision));
    await click("Cut", "link");
    expect(await screen.findByText(/älteren Stand der Teileliste/)).toBeInTheDocument();
    await click("Erstes Teil im Zuschnitt wählen");
    expect(screen.getByRole("button", { name: "Als offen markieren" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Eticket drucken" })).not.toBeInTheDocument();

    await click("„Separater Zuschnitt“ löschen");
    const confirmation = within(screen.getByRole("dialog", { name: "Praxis-Vorgang löschen" }));
    fireEvent.click(confirmation.getByRole("button", { name: "Vorgang löschen" }));
    await waitFor(() => expect(jobs.has(secondId)).toBe(false));
    expect(jobs.has(id)).toBe(true);
    expect(axios.get.mock.calls.some(([url]) => url.startsWith("/api/projects/"))).toBe(false);
});

it("meldet fehlendes Material sowie Versionskonflikte und lädt den Serverstand auf Wunsch zurück", async () => {
    const id = "unmapped-job";
    const job = {
        id, title: "Fehlendes Material", nesting: [], settings: [], revision: 1, partsRevision: 1,
        nestingPartsRevision: null, createdAt: stamp(1), updatedAt: stamp(1),
        parts: [{ PID: "P", Objektname: "Unzugeordnet", Plattentyp: "plate", Anzahl: 1, L: 600, B: 300, T: 19, MID: "" }]
    };
    jobs.set(id, job);
    open(`/Fertigung/Praxis/${id}?mode=nesting`);
    await click("Nesting berechnen");
    expect(await screen.findByText(/Wähle für „Unzugeordnet“ ein gültiges Plattenmaterial/)).toBeInTheDocument();
    expect(jobs.get(id).nesting).toEqual([]);

    jobs.set(id, { ...job, title: "Titel aus dem anderen Tab", revision: 2, updatedAt: stamp(2) });
    await click("Umbenennen");
    fireEvent.change(await screen.findByLabelText("Titel"), { target: { value: "Mein Titel" } });
    await click("Titel speichern");
    expect(await screen.findByRole("button", { name: "Aktuellen Stand laden" })).toBeEnabled();
    expect(jobs.get(id).title).toBe("Titel aus dem anderen Tab");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await click("Aktuellen Stand laden");
    expect(await screen.findByRole("heading", { name: "Titel aus dem anderen Tab" })).toBeInTheDocument();
});
