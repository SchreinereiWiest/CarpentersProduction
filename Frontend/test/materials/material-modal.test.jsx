import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import axios from "axios";
import { MaterialModal } from "../../src/features/inventory/materialModal.jsx";

vi.mock("axios", () => ({ default: { post: vi.fn(), put: vi.fn(), get: vi.fn() } }));

beforeEach(() => {
    HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
    HTMLDialogElement.prototype.close ??= function () { this.open = false; };
    axios.get.mockResolvedValue({ data: { suppliers: [{ id: "supplier", name: "Holzhandel" }] } });
});

const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it("übernimmt einen Kantenentwurf in die gemeinsame Speicherung mit der Platte", async () => {
    const linkedEdge = { id: "edge", kind: "edge" };
    const material = { id: "plate", edgeMaterialId: "edge" };
    axios.post.mockResolvedValueOnce({ data: { material, linkedEdge } });
    const onSaved = vi.fn();
    render(<MaterialModal onClose={vi.fn()} onSaved={onSaved} />);
    fill("Materialnummer", "P-52");
    fill("Bezeichnung", "Eiche");
    fill("Breite (mm)", "2500");
    fill("Höhe (mm)", "1200");
    fireEvent.click(screen.getByRole("button", { name: /Kante erstellen/ }));
    expect(screen.getByLabelText("Materialnummer")).toHaveValue("P-52-K");
    expect(screen.getByLabelText("Materialnummer")).toBeRequired();
    fill("Lieferantenartikelnummer", "K-123");
    fill("Nettopreis pro Meter", "1.25");
    fill("Rollenlänge (m)", "50");
    await screen.findByRole("option", { name: "Holzhandel" });
    fill("Lieferant", "supplier");
    fireEvent.click(screen.getByRole("button", { name: "Kante übernehmen" }));
    expect(screen.getByLabelText("Materialnummer")).toHaveValue("P-52");
    fireEvent.click(screen.getByRole("button", { name: "Kantendaten bearbeiten" }));
    expect(screen.getByLabelText("Lieferantenartikelnummer")).toHaveValue("K-123");
    fireEvent.click(screen.getByRole("button", { name: "Kante übernehmen" }));
    fireEvent.click(screen.getByRole("button", { name: "Material speichern" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(material, linkedEdge));
    expect(axios.post).toHaveBeenCalledWith("/api/materials/create", expect.objectContaining({
        kind: "plate", materialNumber: "P-52", edge: expect.objectContaining({
            materialNumber: "P-52-K", edgeArticleNumber: "K-123", edgePurchaseLength: 50,
            edgeSupplierId: "supplier", edgePricePerMeter: 1.25
        })
    }));
});

it("bietet einen eigenständigen Kantenartikel ohne Plattenmaße an", async () => {
    render(<MaterialModal onClose={vi.fn()} onSaved={vi.fn()} />);
    await screen.findByRole("option", { name: "Holzhandel" });
    fireEvent.click(screen.getByRole("button", { name: "Kante", exact: true }));
    expect(screen.getByLabelText("Materialnummer")).toBeRequired();
    expect(screen.getByLabelText("Rollenlänge (m)")).toHaveValue(75);
    expect(screen.queryByLabelText("Breite (mm)")).not.toBeInTheDocument();
});
