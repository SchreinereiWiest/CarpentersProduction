import { act, fireEvent, render, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CabinetViewport from "../../src/features/projects/cabinet/components/view/cabinetViewport.jsx";


describe("CabinetViewport", () => {
    beforeEach(() => {
        vi.stubGlobal("ResizeObserver", class ResizeObserver {
            observe() {}
            disconnect() {}
        });
    });

    it("keeps ctrl-wheel zoom inside the editor viewport", () => {
        const { container } = render(
            <CabinetViewport
                cabinet={{
                    width: 600,
                    height: 2000,
                    depth: 580,
                    thickness: 19,
                    fronts: [],
                    sections: []
                }}
            />
        );
        const svg = container.querySelector("svg");
        const viewport = svg.parentElement;
        const initialViewBox = svg.getAttribute("viewBox");

        svg.getBoundingClientRect = () => ({
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            right: 800,
            bottom: 600,
            width: 800,
            height: 600,
            toJSON: () => ({})
        });

        const wheelEvent = new WheelEvent("wheel", {
            bubbles: true,
            cancelable: true,
            clientX: 400,
            clientY: 300,
            ctrlKey: true,
            deltaY: -100
        });

        let dispatched;
        act(() => {
            dispatched = viewport.dispatchEvent(wheelEvent);
        });

        expect(dispatched).toBe(false);
        expect(wheelEvent.defaultPrevented).toBe(true);
        expect(svg.getAttribute("viewBox")).not.toBe(initialViewBox);
    });

    it("shows each front's half of a shared gap and the full distance at the outer edges", () => {
        const fronts = [5, 300.5].map((x, column) => ({
            id: `column-${column}`,
            children: [4, 360.5].map((y, row) => ({
                id: `${column}-${row}`, x, y, width: 292.5, height: 353.5
            }))
        }));
        const { getAllByText } = render(
            <CabinetViewport mode="front" cabinet={{ id: "cabinet", width: 600, height: 720, thickness: 19, fronts }} />
        );

        for (const side of ["L", "R", "O", "U"]) {
            expect(getAllByText(`${side} 1.5 mm`)).toHaveLength(2);
        }
        for (const label of ["L 5 mm", "R 7 mm", "O 4 mm", "U 6 mm"]) {
            expect(getAllByText(label)).toHaveLength(2);
        }
    });

    it("renders the active cabinet last so its dimensions stay above neighboring cabinets", () => {
        const cabinets = [
            { id: "left", name: "Links", width: 600, height: 2000, sections: [], fronts: [] },
            { id: "active", name: "Aktiv", width: 600, height: 2000, sections: [], fronts: [] },
            { id: "right", name: "Rechts", width: 600, height: 2000, sections: [], fronts: [] }
        ];
        const { container } = render(
            <CabinetViewport
                cabinets={cabinets}
                activeCabinetId="active"
                placements={{
                    left: { x: 0, y: 0 },
                    active: { x: 600, y: 0 },
                    right: { x: 1200, y: 0 }
                }}
            />
        );

        const cabinetLayers = [...container.querySelectorAll("[data-cabinet-id]")];
        expect(cabinetLayers.map(layer => layer.dataset.cabinetId)).toEqual(["left", "right", "active"]);
        expect(cabinetLayers.at(-1)).toHaveTextContent("600 mm");
    });

    it("activates an inactive cabinet before making its section available for editing", () => {
        const cabinets = ["first", "second"].map(id => ({
            id, name: id, width: 600, height: 720, thickness: 19,
            sections: [{ id: `${id}-section`, x: 19, y: 19, width: 562, height: 682 }]
        }));
        const onActivateCabinet = vi.fn();
        const onSelect = vi.fn();
        const { container, rerender } = render(
            <CabinetViewport cabinets={cabinets} activeCabinetId="first" onActivateCabinet={onActivateCabinet} onSelect={onSelect} />
        );
        const getSection = () => within(container.querySelector('[data-cabinet-id="second"]')).getByText("1");

        fireEvent.click(getSection());
        expect(onActivateCabinet).toHaveBeenLastCalledWith("second");
        expect(onSelect).toHaveBeenLastCalledWith(null);

        rerender(<CabinetViewport cabinets={cabinets} activeCabinetId="second" onActivateCabinet={onActivateCabinet} onSelect={onSelect} />);
        fireEvent.doubleClick(getSection());
        expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({
            type: "section", id: "second-section", cabinetId: "second", openSetup: true
        }));
    });

    it("selects a locked guide on click without starting a drag", () => {
        const onSelectGuide = vi.fn();
        const onUpdateGuide = vi.fn();
        const { container, getByText } = render(
            <CabinetViewport
                guides={[{ id: "guide", name: "BASIS", position: 100, locked: true, layer: "interior", orientation: "horizontal" }]}
                onSelectGuide={onSelectGuide}
                onUpdateGuide={onUpdateGuide}
            />
        );
        const guide = getByText("BASIS · 100 mm").parentElement;
        const svg = container.querySelector("svg");
        svg.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600 });

        fireEvent.pointerDown(guide, { button: 0 });
        expect(onSelectGuide).not.toHaveBeenCalled();
        fireEvent.pointerMove(svg, { clientX: 400, clientY: 300 });
        fireEvent.pointerUp(guide);
        fireEvent.click(guide);

        expect(onSelectGuide).toHaveBeenCalledExactlyOnceWith("guide");
        expect(onUpdateGuide).not.toHaveBeenCalled();
    });
});
