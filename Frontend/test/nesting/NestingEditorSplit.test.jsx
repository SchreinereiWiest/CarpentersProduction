import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import axios from "axios";
import { defaultSettings } from "@Engine/nesting/helper/defaults.js";
import { createPlateList } from "@Engine/nesting/createPlates.js";
import { configureStripPlacement } from "@Engine/nesting/placement/manualStripPlacement.js";
import { createEmptyNestingPlate } from "@Engine/nesting/placement/nestingPlate.js";
import { placeStrip } from "@Engine/nesting/placement/placeStrip.js";
import { getPlacedNestingStrips, setNestingStripsFinished } from "@Engine/nesting/nestingStatus.js";
import { numberPraxisNesting } from "@Engine/nesting/praxisPartNumbers.js";
import { NestingEditor } from "../../src/features/projects/nesting/NestingPage.jsx";
import { createProjectProductionSource } from "../../src/features/projects/productionSource.js";
import { createPraxisProductionSource } from "../../src/features/praxis/praxisSource.js";
import { getProjectFile, uploadProjectFile } from "../../src/shared/cache/project-cache.js";
import GlobalKeybindings from "../../src/shared/workspace/GlobalKeybindings.jsx";

vi.mock("axios", () => ({ default: { get: vi.fn() } }));
vi.mock("../../src/shared/components/sideBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/shared/components/projectBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/shared/cache/project-cache.js", () => ({ getProjectFile: vi.fn(), uploadProjectFile: vi.fn() }));
vi.mock("../../src/shared/cache/global-cache.js", () => ({ getGlobalFile: vi.fn(async () => null) }));
vi.mock("../../src/shared/projects/project-records.js", () => ({ getProjectRecord: async () => ({ title: "Empfang" }) }));

const settings = { ...defaultSettings, gap: 6, cutGap: 4, sheetOffset: 750, snapDistance: 15,
    defaultSheet: { width: 600, height: 400 } };

function fixture() {
    const rows = [
        { PID: "000040-R", Objektname: "Seite", MID: "A", L: 105, B: 74, T: 19, Anzahl: 2 },
        { PID: "000041", Objektname: "Boden", MID: "A", L: 125, B: 74, T: 19, Anzahl: 2 },
        { PID: "000042", Objektname: "Blende", MID: "B", L: 90, B: 80, T: 19, Anzahl: 1 }
    ];
    const [main, other] = createPlateList(rows);
    const group = (id, plates, options = {}) => configureStripPlacement({
        id, type: "horizontal", ...options,
        plates: plates.map(part => ({ ...part, originalWidth: part.width, originalHeight: part.height,
            width: part.width + settings.gap, height: part.height + settings.gap }))
    }, {}, settings);
    const placed = group(0, main.plates.slice(0, 2));
    const pooled = group(1, main.plates.slice(2).map((part, index) => ({ ...part, finished: index === 1 })));
    const boards = [createEmptyNestingPlate(settings.defaultSheet, settings, 0), createEmptyNestingPlate({ width: 320, height: 250 }, settings, 1)];
    placeStrip(placed, { x: 0, y: 0, space: boards[0].freeSpaces[0] }, boards, boards[0].freeSpaces, settings);
    const otherStrip = group(0, other.plates);
    const otherBoard = createEmptyNestingPlate(settings.defaultSheet, settings);
    placeStrip(otherStrip, { x: 0, y: 0, space: otherBoard.freeSpaces[0] }, [otherBoard], otherBoard.freeSpaces, settings);
    const nesting = [
        { ...main, settings, strips: [placed], emptyStrips: [pooled], nestingPlates: boards },
        { ...other, settings, strips: [otherStrip], emptyStrips: [], nestingPlates: [otherBoard] }
    ];
    return { rows, nesting };
}

function prepareSvg(svg) {
    svg.getScreenCTM = () => ({ a: 1, b: 0, inverse: () => ({}) });
    svg.createSVGPoint = () => ({
        x: 0, y: 0,
        matrixTransform() { return { x: this.x, y: this.y }; }
    });
}

const pointer = (clientX, clientY, pointerType) => ({ pointerId: 1, pointerType, button: 0, clientX, clientY });

function drag(svg, rect, target, pointerType) {
    const start = pointer(Number(rect.getAttribute("x")) + 10, Number(rect.getAttribute("y")) + 10, pointerType);
    fireEvent.pointerDown(rect, start);
    if (target) {
        fireEvent.pointerMove(svg, pointer(target.x + 10, target.y + 10, pointerType));
        fireEvent.pointerUp(svg, pointer(target.x + 10, target.y + 10, pointerType));
    } else {
        fireEvent.pointerUp(svg, start);
    }
}

beforeEach(() => {
    axios.get.mockReset().mockResolvedValue({ data: { materials: [] } });
    getProjectFile.mockReset();
    uploadProjectFile.mockReset();
});

it.each(["project", "praxis"])("speichert den Strip-Fertigstatus unabhängig von Cut in %s", async kind => {
    const { rows, nesting } = fixture();
    const original = JSON.parse(JSON.stringify(kind === "praxis" ? numberPraxisNesting(nesting, rows) : nesting));
    const [main] = original;
    const [first, second] = main.nestingPlates;
    const [pool] = main.emptyStrips;
    const [space] = second.freeSpaces;
    placeStrip(pool, { x: 0, y: 0, space }, [second], second.freeSpaces, settings);
    main.strips.push(pool);
    main.emptyStrips = [];
    main.strips[0].plates[1].finished = true;
    first.strips[0].plates[1].finished = true;
    let data = original;
    let job = { parts: rows, nesting: data, settings: [settings, settings], nestingPartsRevision: 1, partsRevision: 1 };
    let rejectStatus = true;
    uploadProjectFile.mockImplementation(async ({ data: replacement, rollbackOnError }) => {
        if (rollbackOnError && rejectStatus) return { status: "pending", syncPromise: Promise.resolve({ status: "error", error: new Error("Speichern fehlgeschlagen") }) };
        data = JSON.parse(JSON.stringify(replacement));
        return { status: "synced", data };
    });
    getProjectFile.mockImplementation(async ({ file }) => file === "nesting.json" ? { data: structuredClone(data) } : rows);
    const mutate = vi.fn(async patch => {
        if (patch.action === "nesting-status") {
            if (rejectStatus) throw new Error("Speichern fehlgeschlagen");
            const placed = getPlacedNestingStrips(data[patch.sheetIndex]);
            data = setNestingStripsFinished(data, patch.sheetIndex, patch.stripIds.map(id => placed.get(String(id))), patch.finished);
        } else data = patch.nesting;
        job = { ...job, nesting: data };
        return job;
    });
    axios.get.mockImplementation(async url => ({ data: url === "/api/etickets/settings"
        ? { enabled: kind === "project", printerConfigured: false } : { materials: [] } }));
    const source = kind === "project" ? createProjectProductionSource("project-1")
        : createPraxisProductionSource("praxis-1", () => job, mutate);
    const mount = () => render(<GlobalKeybindings><NestingEditor source={source} title="Empfang" revision={1} /></GlobalKeybindings>);
    let editor = mount();
    const locateCanvas = () => screen.findByRole("group", { name: "SVG-Nesting mit CNC-Bearbeitungen" });
    const canvas = await locateCanvas();
    prepareSvg(canvas);
    const panel = () => within(editor.container.querySelector('[data-tour="project-nesting-selection"]'));
    const part = id => canvas.querySelector(`[data-nesting-part="${id}"]`);
    const hold = target => {
        vi.useFakeTimers();
        try {
            fireEvent.pointerDown(target, pointer(12, 12, "touch"));
            act(() => vi.advanceTimersByTime(550));
            fireEvent.pointerUp(canvas, pointer(12, 12, "touch"));
        } finally {
            vi.useRealTimers();
        }
    };
    const clear = () => fireEvent.keyDown(canvas, { key: "Escape" });
    const tap = target => {
        fireEvent.pointerDown(target, pointer(12, 12, "touch"));
        fireEvent.pointerUp(canvas, pointer(12, 12, "touch"));
    };

    hold(part(0));
    expect(panel().getByRole("heading", { name: "Aktive Auswahl (1 Strips / 2 Bauteile)" })).toBeVisible();
    expect(canvas.querySelectorAll("[data-selected-nesting-strip]")).toHaveLength(1);
    expect(canvas.querySelectorAll("[data-selected-nesting-part]")).toHaveLength(2);
    expect(panel().getAllByRole("checkbox")).toHaveLength(3);
    expect(panel().getByText("0 von 1 Strips fertig")).toBeVisible();
    expect(panel().queryByText(/Instanz/)).not.toBeInTheDocument();
    expect(panel().queryByRole("button", { name: "Etikett drucken" })).not.toBeInTheDocument();
    if (kind === "project") {
        fireEvent.click((await panel().findAllByRole("button", { name: /Etikett für Seite .* auswählen/ }))[1]);
        const label = panel().getByRole("button", { name: "Etikett drucken" });
        expect(label.nextElementSibling).toBe(panel().getByRole("button", { name: "Strip als fertig markieren" }));
    } else {
        expect(panel().queryByRole("button", { name: /Etikett/ })).not.toBeInTheDocument();
    }
    tap(part(0));
    expect(panel().getByRole("heading", { name: "Aktive Auswahl (0 Strips / 1 Bauteile)" })).toBeVisible();
    expect(panel().getByRole("button", { name: "Zu Strip zusammenfassen" })).toBeDisabled();
    fireEvent.click(panel().getByRole("button", { name: "Strip als fertig markieren" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Speichern fehlgeschlagen");
    expect(panel().getByText("0 von 1 Strips fertig")).toBeVisible();
    rejectStatus = false;
    fireEvent.click(panel().getByRole("button", { name: "Strip als fertig markieren" }));
    expect(await panel().findByRole("button", { name: "Strip als offen markieren" })).toBeEnabled();
    expect(canvas.querySelectorAll("[data-nesting-strip-finished]")).toHaveLength(1);
    expect(data[0].strips[0].nestingFinished).toBe(true);
    expect(data[0].nestingPlates[0].strips[0].nestingFinished).toBe(true);
    expect(data[0].strips[0].plates.map(part => Boolean(part.finished))).toEqual([false, true]);
    expect(data[0].strips[1].nestingFinished).toBeUndefined();
    if (kind === "praxis") expect(mutate).toHaveBeenLastCalledWith({ action: "nesting-status", sheetIndex: 0, stripIds: [0], finished: true });

    fireEvent.click(panel().getAllByRole("checkbox", { name: /Seite · PID/ })[0]);
    expect(panel().getByRole("heading", { name: "Aktive Auswahl (0 Strips / 2 Bauteile)" })).toBeVisible();
    tap(part(2));
    expect(screen.queryByRole("heading", { name: /Aktive Auswahl/ })).not.toBeInTheDocument();

    hold(part(0));
    fireEvent.click(screen.getByRole("button", { name: "Platte 2", exact: true }));
    expect(screen.queryByRole("heading", { name: /Aktive Auswahl/ })).not.toBeInTheDocument();

    hold(part(0));
    tap(canvas.querySelector(":scope > rect"));
    expect(screen.queryByRole("heading", { name: /Aktive Auswahl/ })).not.toBeInTheDocument();
    hold(part(0));
    clear();
    expect(screen.queryByRole("heading", { name: /Aktive Auswahl/ })).not.toBeInTheDocument();

    hold(part(0));
    fireEvent.click(panel().getByRole("button", { name: "Zu Strip zusammenfassen" }));
    const group = () => canvas.querySelector('[data-nesting-strip-background="merged:0"]');
    expect(group()).toBeInTheDocument();
    hold(group());
    expect(panel().getByRole("button", { name: "Strip als fertig markieren" })).toBeDisabled();
    fireEvent.keyDown(canvas, { ctrlKey: true, key: "s" });
    await waitFor(() => expect(data[0].strips[0].id).toBe("merged:0"));
    expect(panel().getByRole("heading", { name: "Aktive Auswahl (1 Strips / 2 Bauteile)" })).toBeVisible();
    await waitFor(() => expect(panel().getByRole("button", { name: "Strip als fertig markieren" })).toBeEnabled());
    fireEvent.click(panel().getByRole("button", { name: "Strip als fertig markieren" }));
    expect(await panel().findByRole("button", { name: "Strip als offen markieren" })).toBeEnabled();
    fireEvent.keyDown(canvas, { ctrlKey: true, key: "z" });
    expect(group()).not.toBeInTheDocument();
    expect(canvas.querySelector('[data-nesting-strip-finished="0"]')).toBeInTheDocument();
    fireEvent.keyDown(canvas, { ctrlKey: true, shiftKey: true, key: "Z" });
    expect(group()).toBeInTheDocument();
    expect(canvas.querySelector('[data-nesting-strip-finished="merged:0"]')).toBeInTheDocument();
    editor.unmount();
    editor = mount();
    const reloaded = await locateCanvas();
    expect(reloaded.querySelector('[data-nesting-strip-background="merged:0"]')).toBeInTheDocument();
    fireEvent.keyDown(within(reloaded).getByRole("button", { name: /Instanz 0/ }), { key: "Enter" });
    expect(panel().queryByText(/Instanz/)).not.toBeInTheDocument();
    fireEvent.click(panel().getByRole("button", { name: "Strip als offen markieren" }));
    expect(await panel().findByRole("button", { name: "Strip als fertig markieren" })).toBeEnabled();
    expect(data[0].strips[0].nestingFinished).toBe(false);
    expect(data[0].strips[0].plates.map(part => Boolean(part.finished))).toEqual([false, true]);
});

it("bricht Langdruck beim Ziehen, bei PointerCancel und beim zweiten Finger ab", async () => {
    const { rows, nesting } = fixture();
    const source = {
        kind: "project", id: "P1", loadParts: async () => rows, loadNesting: async () => ({ data: nesting }),
        loadMetadata: async () => ({ projectId: "P1" })
    };
    render(<NestingEditor source={source} />);
    const canvas = await screen.findByRole("group", { name: "SVG-Nesting mit CNC-Bearbeitungen" });
    const part = canvas.querySelector('[data-nesting-part="0"]');
    prepareSvg(canvas);
    vi.useFakeTimers();
    try {
        for (const gesture of ["drag", "cancel", "pinch"]) {
            fireEvent.pointerDown(part, pointer(12, 12, "touch"));
            if (gesture === "drag") fireEvent.pointerMove(canvas, pointer(28, 12, "touch"));
            if (gesture === "cancel") fireEvent.pointerCancel(canvas, pointer(12, 12, "touch"));
            const second = { ...pointer(100, 100, "touch"), pointerId: 2 };
            if (gesture === "pinch") fireEvent.pointerDown(canvas, second);
            act(() => vi.advanceTimersByTime(550));
            expect(screen.queryByRole("heading", { name: /Aktive Auswahl/ })).not.toBeInTheDocument();
            if (gesture === "pinch") fireEvent.pointerUp(canvas, second);
            fireEvent.pointerUp(canvas, pointer(28, 12, "touch"));
        }
    } finally {
        vi.useRealTimers();
    }
});

it.each([
    { kind: "project", rebuild: false, pointerType: "mouse" },
    { kind: "praxis", rebuild: true, pointerType: "touch" }
])("löst im $kind auf, speichert eingerastete Platzierungen und lädt dieselben IDs nach Undo/Redo", async ({ kind, rebuild, pointerType }) => {
    const { rows, nesting } = fixture();
    const baseline = JSON.parse(JSON.stringify(kind === "praxis" ? numberPraxisNesting(nesting, rows) : nesting));
    let data = structuredClone(baseline);
    const projectSave = vi.fn(async ({ data: replacement }) => {
        data = JSON.parse(JSON.stringify(replacement));
        return { status: "synced", data };
    });
    let job = { parts: rows, nesting: data, settings: [settings, settings], nestingPartsRevision: 1, partsRevision: 1 };
    const mutate = vi.fn(async patch => {
        data = JSON.parse(JSON.stringify(patch.nesting));
        job = { ...job, nesting: data, settings: patch.settings };
        return job;
    });
    uploadProjectFile.mockImplementation(projectSave);
    getProjectFile.mockImplementation(async ({ file }) => file === "nesting.json" ? { data: structuredClone(data) } : rows);
    const source = kind === "project" ? createProjectProductionSource("project-1")
        : createPraxisProductionSource("praxis-1", () => job, mutate);
    const mount = () => render(<GlobalKeybindings><NestingEditor source={source} title="Empfang" /></GlobalKeybindings>);
    let editor = mount();
    const scene = () => editor.container.querySelector('[data-tour="project-nesting-canvas"] svg');
    const strip = id => scene().querySelector(`[data-nesting-strip-background="${id}"]`);
    const poolIds = () => [...scene().querySelectorAll("[data-in-pool] [data-nesting-strip-background]")]
        .map(node => node.getAttribute("data-nesting-strip-background"));
    const selection = () => within(editor.container.querySelector('[data-tour="project-nesting-selection"]'));
    const canvas = await screen.findByRole("group", { name: "SVG-Nesting mit CNC-Bearbeitungen" });
    prepareSvg(canvas);
    expect(poolIds()).toEqual(["1"]);

    // A placed strip only exposes the action after it reaches the pool.
    drag(canvas, strip(0), null, pointerType);
    expect(selection().queryByRole("button", { name: "Strip auflösen" })).not.toBeInTheDocument();
    drag(canvas, strip(0), { x: 25, y: -240 }, pointerType);
    expect(await selection().findByRole("button", { name: "Strip auflösen" })).toBeVisible();
    // Undo this move so the other strip remains on its original board throughout the split.
    fireEvent.keyDown(canvas, { ctrlKey: true, key: "z" });

    drag(canvas, strip(1), null, pointerType);
    fireEvent.click(selection().getByRole("button", { name: "Strip auflösen" }));
    const ids = poolIds();
    expect(ids).toEqual(["individual:2", "individual:3"]);
    expect(selection().getByText(/Einzelbauteil im Strip-Pool/)).toBeInTheDocument();
    expect(selection().queryByRole("button", { name: "Strip auflösen" })).not.toBeInTheDocument();
    fireEvent.keyDown(canvas, { ctrlKey: true, key: "z" });
    expect(poolIds()).toEqual(["1"]);
    fireEvent.keyDown(canvas, { ctrlKey: true, shiftKey: true, key: "Z" });
    expect(poolIds()).toEqual(ids);
    expect(projectSave).not.toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();

    drag(canvas, strip(ids[0]), null, pointerType);
    expect(selection().getByRole("button", { name: "90°" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(selection().getByRole("button", { name: "0°" }));
    fireEvent.click(selection().getByRole("button", { name: "Vertikal" }));
    drag(canvas, strip(ids[0]), { x: -40, y: 25 }, pointerType);
    expect(await screen.findByText("Dort ist nicht genug freie Fläche für dieses Bauteil.")).toBeInTheDocument();
    expect(poolIds()).toEqual(ids);
    drag(canvas, strip(ids[0]), { x: 285, y: 120 }, pointerType);
    expect(poolIds()).toEqual([ids[1]]);
    const secondBoard = kind === "praxis" ? 1 : 2;
    drag(canvas, strip(ids[1]), { x: secondBoard * settings.sheetOffset + 20, y: 45 }, pointerType);
    expect(poolIds()).toEqual([]);

    fireEvent.keyDown(canvas, { ctrlKey: true, key: "s" });
    await waitFor(() => expect(data[0].strips).toHaveLength(3));
    const firstSave = structuredClone(data);
    expect(firstSave[0].settings.nestingMode).toBe("1d");
    expect(firstSave[1].strips).toEqual(baseline[1].strips);
    expect(firstSave[0].strips[0]).toEqual(baseline[0].strips[0]);
    expect(firstSave[0].strips.slice(1).map(({ id, sheet, x, y, cutOrientation }) => [id, sheet, x, y, cutOrientation]))
        .toEqual([[ids[0], 0, 0, baseline[0].strips[0].placedHeight + settings.cutGap, "vertical"],
            [ids[1], secondBoard, 0, 0, "horizontal"]]);
    expect(firstSave[0].strips[2].plates[0].finished).toBe(true);
    await waitFor(() => expect(screen.queryByText("Ungespeicherte Änderungen")).not.toBeInTheDocument());

    editor.unmount();
    editor = mount();
    const reloaded = await screen.findByRole("group", { name: "SVG-Nesting mit CNC-Bearbeitungen" });
    prepareSvg(reloaded);
    expect(poolIds()).toEqual([]);
    expect(strip(ids[0])).toBeInTheDocument();
    expect(strip(ids[1])).toBeInTheDocument();

    if (!rebuild) {
        const actions = screen.queryByRole("button", { name: "Nesting-Aktionen" });
        if (actions?.getAttribute("aria-expanded") === "false") fireEvent.click(actions);
        fireEvent.click(screen.getByRole("switch", { name: "Rebuild" }));
    }
    drag(reloaded, strip(0), { x: 25, y: -220 }, pointerType);
    expect(await selection().findByRole("button", { name: "Strip auflösen" })).toBeVisible();
    fireEvent.keyDown(reloaded, { ctrlKey: true, key: "s" });
    await waitFor(() => expect(data[0].strips).toHaveLength(2));
    expect(data[0].emptyStrips.map(strip => strip.id)).toEqual([0]);
    expect(data[0].strips.map(strip => strip.id).sort()).toEqual([...ids].sort());
    expect(data[0].strips.every(strip => strip.individualPart && strip.plates.length === 1)).toBe(true);
    if (!rebuild) {
        expect(data[0].strips.map(({ id, sheet, x, y }) => [id, sheet, x, y]))
            .toEqual(firstSave[0].strips.slice(1).map(({ id, sheet, x, y }) => [id, sheet, x, y]));
    }
});

it("zeigt bei gerichteter Maserung die übernommene Drehung und sperrt beide Drehaktionen", async () => {
    const { rows, nesting } = fixture();
    axios.get.mockResolvedValue({ data: { materials: [{ name: "Dekor", materialNumber: "A", thickness: 19, width: 600, height: 400, maser: true }] } });
    getProjectFile.mockImplementation(async ({ file }) => file === "nesting.json" ? { data: nesting } : rows);
    const { container } = render(<NestingEditor source={createProjectProductionSource("project-1")} />);
    const svg = await screen.findByRole("group", { name: "SVG-Nesting mit CNC-Bearbeitungen" });
    prepareSvg(svg);
    drag(svg, svg.querySelector('[data-nesting-strip-background="1"]'), null, "mouse");
    const panel = within(container.querySelector('[data-tour="project-nesting-selection"]'));
    fireEvent.click(panel.getByRole("button", { name: "Strip auflösen" }));
    expect(panel.getByRole("button", { name: "90°" })).toHaveAttribute("aria-pressed", "true");
    expect(panel.getByRole("button", { name: "90°" })).toBeDisabled();
    expect(panel.getByRole("button", { name: "0°" })).toBeDisabled();
    fireEvent.click(panel.getByRole("button", { name: "Vertikal" }));
    expect(panel.getByRole("button", { name: "90°" })).toHaveAttribute("aria-pressed", "true");
});
