import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, it, vi } from "vitest";

import { DEFAULT_CABINET } from "@Engine/cabinet/cabinetDefaults.js";
import CncPartEditorPage from "../../src/features/projects/cnc/editor/CncPartEditorPage.jsx";
import GlobalKeybindings from "../../src/shared/workspace/GlobalKeybindings.jsx";
import { getProjectFile, uploadProjectFile } from "../../src/shared/cache/project-cache.js";

vi.mock("../../src/shared/components/sideBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/shared/components/projectBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/features/projects/cnc/shared/cncViewport.jsx", () => ({
    default: () => <div data-testid="cnc-canvas" />
}));
vi.mock("../../src/shared/cache/project-cache.js", async original => ({
    ...await original(),
    getProjectFile: vi.fn(),
    uploadProjectFile: vi.fn()
}));
vi.mock("../../src/shared/cache/global-cache.js", async original => ({
    ...await original(),
    getGlobalFile: async () => null
}));

it("routes CNC shortcuts through the editor and waits for both project files", async () => {
    const part = {
        PID: "part", Objektname: "Seite", L: 600, B: 400, T: 19,
        _cabinetId: "cabinet", _generatedId: "cabinet:part:1",
        CNC: { operations: [] }
    };
    getProjectFile.mockImplementation(async ({ file }) => file === "list.json"
        ? [part] : [{ ...DEFAULT_CABINET, id: "cabinet" }]);
    let finishSync;
    const syncPromise = new Promise(resolve => { finishSync = resolve; });
    uploadProjectFile.mockResolvedValue({ status: "pending", syncPromise });
    render(<GlobalKeybindings>
        <MemoryRouter initialEntries={["/Projects/Cnc/project/Edit/part"]}>
            <Routes><Route path="/Projects/Cnc/:projectId/Edit/:partId" element={<CncPartEditorPage />} /></Routes>
        </MemoryRouter>
    </GlobalKeybindings>);

    const canvas = await screen.findByTestId("cnc-canvas");
    const save = screen.getByRole("button", { name: "Bauteil aktualisieren" });
    fireEvent.click(screen.getByRole("button", { name: "SX" }));
    expect(screen.getByRole("button", { name: "Rückgängig" })).toBeEnabled();

    expect(fireEvent.keyDown(canvas, { ctrlKey: true, key: "s" })).toBe(false);
    fireEvent.keyDown(canvas, { ctrlKey: true, key: "s" });
    await waitFor(() => expect(uploadProjectFile.mock.calls.map(([upload]) => upload.file)).toEqual(["list.json", "cabinet.json"]));
    expect(save).toBeDisabled();

    finishSync({ status: "synced" });
    await waitFor(() => expect(save).toBeEnabled());
    expect(screen.queryByText("Ungespeicherte Änderungen")).not.toBeInTheDocument();
    fireEvent.keyDown(canvas, { ctrlKey: true, key: "z" });
    expect(screen.getByText("Ungespeicherte Änderungen")).toBeInTheDocument();
    fireEvent.keyDown(canvas, { ctrlKey: true, key: "y" });
    expect(screen.queryByText("Ungespeicherte Änderungen")).not.toBeInTheDocument();
});
