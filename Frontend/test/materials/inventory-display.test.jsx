import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import axios from "axios";
import InventoryPage from "../../src/features/inventory/home.jsx";

vi.mock("axios", () => ({ default: { get: vi.fn(), patch: vi.fn() } }));
vi.mock("../../src/shared/components/sideBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/features/inventory/materialModal.jsx", () => ({ MaterialModal: () => null }));

const materials = [
    { id: "thick", name: "Dekor dick", category: "Dekorplatte", thickness: 28, quantity: 15, pricePerSquareMeter: 30 },
    { id: "low", name: "Eiche A", category: "Dekorplatte", thickness: 18, quantity: 8, pricePerSquareMeter: 55 },
    { id: "thin", name: "Dekor dünn", category: "Dekorplatte", thickness: "8", quantity: 3, pricePerSquareMeter: 7 },
    { id: "zero", name: "Dekor leer", category: "Dekorplatte", thickness: "18", quantity: 0, pricePerSquareMeter: 0 },
    { id: "high", name: "Eiche Z", category: "dekorplatte", thickness: 18, quantity: 9, pricePerSquareMeter: 55 },
    { id: "raw", name: "MDF roh", category: "Rohplatte", thickness: 18, quantity: 4, pricePerSquareMeter: 20 }
];

const materialRows = () => screen.getAllByTitle("Material bearbeiten");
const materialNames = () => materialRows().map(row => row.cells[0].textContent);
const dialogMethods = Object.getOwnPropertyDescriptors(HTMLDialogElement.prototype);

function openFilters() {
    fireEvent.click(screen.getByRole("button", { name: "Filter und Sortierung" }));
    return within(screen.getByRole("dialog", { name: "Filter und Sortierung" }));
}

describe("Filter und Sortierung in der Lagerverwaltung", () => {
    beforeEach(() => {
        axios.get.mockResolvedValue({ data: { materials } });
        Object.defineProperties(HTMLDialogElement.prototype, {
            showModal: { configurable: true, value() { this.open = true; } },
            close: { configurable: true, value() { this.open = false; } }
        });
    });

    afterEach(() => {
        cleanup();
        for (const method of ["showModal", "close"]) {
            if (dialogMethods[method]) Object.defineProperty(HTMLDialogElement.prototype, method, dialogMethods[method]);
            else delete HTMLDialogElement.prototype[method];
        }
    });

    it("sortiert innerhalb der Kategorie nach Stärke und Bestand und aktualisiert die Reihenfolge nach einer Bestandsänderung", async () => {
        axios.patch.mockResolvedValue({ data: { material: { quantity: 9 } } });
        const { container } = render(<InventoryPage />);
        await screen.findByText("Dekor dünn");
        expect(materialNames()).toEqual(["Dekor dünn", "Eiche Z", "Eiche A", "Dekor leer", "Dekor dick", "MDF roh"]);
        expect([...container.querySelectorAll(".inventory-thickness-divider")].map(row => row.textContent))
            .toEqual(["8 mm", "18 mm", "28 mm"]);
        fireEvent.click(within(screen.getByText("Eiche A").closest("tr")).getByRole("button", { name: "+" }));
        await waitFor(() => expect(materialNames().slice(1, 3)).toEqual(["Eiche A", "Eiche Z"]));
        expect(axios.patch).toHaveBeenCalledWith("/api/materials/low/quantity", { quantity: 9 });
    });

    it("kombiniert Bestands-, Stärken- und Kategoriefilter mit zwei frei gewählten Sortierregeln", async () => {
        const { container } = render(<InventoryPage />);
        await screen.findByText("Dekor dünn");
        const modal = openFilters();
        fireEvent.click(modal.getByRole("checkbox", { name: "Materialien ohne Lagerbestand anzeigen" }));
        fireEvent.click(modal.getByRole("checkbox", { name: "8 mm" }));
        fireEvent.click(modal.getByRole("checkbox", { name: "Rohplatte" }));
        fireEvent.change(modal.getByLabelText("Erste Regel"), { target: { value: "price" } });
        fireEvent.change(modal.getByLabelText("Richtung der zweiten Regel"), { target: { value: "asc" } });
        expect(materialRows()).toHaveLength(6);
        fireEvent.click(modal.getByRole("button", { name: "Anwenden" }));
        expect(materialNames()).toEqual(["Dekor dick", "Eiche A", "Eiche Z"]);
        expect(container.querySelector(".inventory-thickness-change")).toHaveTextContent("Eiche A");

        const reopened = openFilters();
        expect(reopened.getByRole("checkbox", { name: "8 mm" })).not.toBeChecked();
        expect(reopened.getByLabelText("Erste Regel")).toHaveValue("price");
        fireEvent.click(reopened.getByRole("button", { name: "Zurücksetzen" }));
        fireEvent.click(reopened.getByRole("button", { name: "Anwenden" }));
        expect(materialNames()).toEqual(["Dekor dünn", "Eiche Z", "Eiche A", "Dekor leer", "Dekor dick", "MDF roh"]);
    });
});
