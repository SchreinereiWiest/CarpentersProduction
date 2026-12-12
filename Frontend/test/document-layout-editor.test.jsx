import { useState } from "react";
import GlobalKeybindings from "../src/shared/workspace/GlobalKeybindings.jsx";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import DocumentLayoutEditor from "../src/features/company-settings/panels/DocumentLayoutEditor.jsx";
import { createDefaultDocumentLayout } from "../src/features/commercial/document-layout/documentLayout.js";

describe("Belegvorlagen-Editor", () => {
  it("läuft ausschließlich im Vollbild und skaliert nur die Belegansicht", () => {
    const onClose = vi.fn();
    render(<DocumentLayoutEditor value={createDefaultDocumentLayout()} onChange={vi.fn()} logoDataUrl="data:image/png;base64,AAAA" templateName="Angebot" onTemplateNameChange={vi.fn()} documentType="quote" documentTypes={[{ value: "quote", label: "Angebot" }]} onClose={onClose}/>);

    const fullscreenEditor = screen.getByRole("dialog", { name: "Belegvorlage im Vollbild bearbeiten" });
    expect(fullscreenEditor).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Statischer Text" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Eingabefeld" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Firmenlogo" })[0]).toBeEnabled();
    expect(screen.getByLabelText("Skalierung der Belegansicht")).toHaveValue("100");
    fireEvent.click(screen.getByRole("button", { name: "Belegansicht vergrößern" }));
    expect(screen.getByLabelText("Skalierung der Belegansicht")).toHaveValue("110");
    fireEvent.wheel(screen.getByRole("region", { name: "Skalierbare Beleg-Arbeitsfläche" }), { deltaY: 100 });
    expect(screen.getByLabelText("Skalierung der Belegansicht")).toHaveValue("105");
    const workspace = screen.getByRole("region", { name: "Skalierbare Beleg-Arbeitsfläche" });
    fireEvent.touchStart(workspace, { touches: [{ clientX: 0, clientY: 0 }, { clientX: 100, clientY: 0 }] });
    fireEvent.touchMove(workspace, { touches: [{ clientX: 0, clientY: 0 }, { clientX: 120, clientY: 0 }] });
    expect(screen.getByLabelText("Skalierung der Belegansicht")).toHaveValue("126");
    expect(fireEvent.wheel(fullscreenEditor, { deltaY: 100 })).toBe(false);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("fasst mehrere Bewegungen in einem Undo-Schritt zusammen", () => {
    const original = {
      ...createDefaultDocumentLayout(),
      objects: [{ id: "shape", type: "rect", x: 20, y: 20, width: 10, height: 10 }]
    };
    const onSave = vi.fn();
    function Layout() {
      const [layout, setLayout] = useState(original);
      return <DocumentLayoutEditor value={layout} onChange={setLayout}
        templateName="Angebot" onSave={() => onSave(layout)} />;
    }
    render(<GlobalKeybindings><Layout /></GlobalKeybindings>);

    const element = screen.getByRole("button", { name: "rect auswählen" });
    const canvas = element.parentElement;
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 210, height: 297 });
    fireEvent.pointerDown(element, { clientX: 20, clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 40, clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 60, clientY: 20, pointerId: 1 });
    fireEvent.pointerUp(canvas, { pointerId: 1 });
    fireEvent.keyDown(canvas, { key: "s", ctrlKey: true });
    const movedX = onSave.mock.lastCall[0].objects[0].x;
    expect(movedX).toBeGreaterThan(20);

    fireEvent.keyDown(canvas, { key: "z", ctrlKey: true });
    expect(screen.getByRole("button", { name: "Rückgängig" })).toBeDisabled();
    fireEvent.keyDown(canvas, { key: "s", ctrlKey: true });
    expect(onSave.mock.lastCall[0].objects[0].x).toBe(20);

    fireEvent.keyDown(canvas, { key: "y", ctrlKey: true });
    fireEvent.keyDown(canvas, { key: "s", ctrlKey: true });
    expect(onSave.mock.lastCall[0].objects[0].x).toBe(movedX);
  });
});
