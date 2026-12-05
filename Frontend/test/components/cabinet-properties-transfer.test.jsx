import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CABINET } from "@Engine/cabinet/cabinetDefaults.js";
import CabinetProperties from "../../src/features/projects/cabinet/components/editor/properties/CabinetProperties.jsx";
import CabinetSidebar from "../../src/features/projects/cabinet/components/editor/sidebar/CabinetSidebar.jsx";
import { DEFAULT_CABINET_TRANSFER } from "../../src/features/projects/cabinet/workspace/cabinetPropertyTransfer.js";

describe("Cabinet Editor selection actions", () => {
    it("allows moving the active cabinet with no checked cabinets", () => {
        const cabinet = { ...DEFAULT_CABINET, id: "cabinet", name: "Korpus" };
        const onAssignSelectionToPage = vi.fn();
        render(
            <CabinetSidebar
                cabinets={[cabinet]}
                activeCabinetId={cabinet.id}
                selectedCabinetIds={[]}
                moveCabinetIds={[cabinet.id]}
                workspace={{
                    activePageId: "first",
                    pages: [{ id: "first", name: "Seite 1" }, { id: "second", name: "Seite 2" }],
                    placements: { [cabinet.id]: { pageId: "first" } }
                }}
                position={{ xExpression: "0", yExpression: "0", selectionCount: 1 }}
                positionVariables={[]}
                onAssignSelectionToPage={onAssignSelectionToPage}
            />
        );

        expect(screen.getByLabelText("Zielseite")).toHaveValue("second");
        fireEvent.click(screen.getByRole("button", { name: "Verschieben" }));
        expect(onAssignSelectionToPage).toHaveBeenCalledWith("second");
    });

    it("shows the current options on the transfer button and allows transferring to one cabinet", () => {
        const onApplyMultiple = vi.fn();
        function Harness() {
            const [options, setOptions] = useState(DEFAULT_CABINET_TRANSFER);
            return (
                <CabinetProperties
                    activeCabinet={DEFAULT_CABINET}
                    materials={[]}
                    selectedCabinetCount={1}
                    transferOptions={options}
                    onTransferOptionsChange={setOptions}
                    onApplyMultiple={onApplyMultiple}
                />
            );
        }
        const { container } = render(<Harness />);
        const dialog = container.querySelector("dialog");
        dialog.showModal = () => { dialog.open = true; };

        expect(screen.getByRole("button", { name: /Material \+ Ausführung übernehmen/ })).toBeEnabled();
        fireEvent.click(screen.getByRole("button", { name: "Übertragungseinstellungen" }));
        const settings = within(screen.getByRole("dialog"));
        fireEvent.click(settings.getByRole("switch", { name: "Ausführung" }));
        fireEvent.click(settings.getByRole("switch", { name: "Frontenkonfiguration" }));
        fireEvent.click(screen.getByRole("button", { name: /Material \+ Frontenkonfiguration übernehmen/ }));

        expect(onApplyMultiple).toHaveBeenCalledOnce();
    });
});
