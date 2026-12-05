import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import MaterialSelect from "../../src/features/projects/cabinet/components/editor/properties/MaterialSelect.jsx";


const materials = Array.from({ length: 15 }, (_, index) => ({
    id: `material-${index + 1}`,
    materialNumber: `M-${String(index + 1).padStart(2, "0")}`,
    name: `Material ${index + 1}`,
    thickness: 19
}));


describe("MaterialSelect", () => {
    it("sortiert nach numerischer Stärke und dann Kategorie und lässt Trenner bei der Tastaturauswahl aus", () => {
        const onChange = vi.fn();
        render(
            <MaterialSelect
                label="Korpusmaterial"
                materials={[
                    { id: "missing", name: "Unbekannt", category: "Dekor", thickness: null },
                    { id: "thick", name: "Dicke Platte", category: "Dekor", thickness: 20 },
                    { id: "raw", name: "Rohplatte", category: "Roh", thickness: "9,5" },
                    { id: "decor", name: "Dekorplatte", category: "Dekor", thickness: 9.5 }
                ]}
                onChange={onChange}
            />
        );
        const input = screen.getByRole("combobox", { name: "Korpusmaterial" });
        fireEvent.focus(input);
        const listbox = screen.getByRole("listbox");
        const options = within(listbox).getAllByRole("option");
        expect(options.map(option => option.textContent)).toEqual([
            "Dekorplatte (9.5 mm)", "Rohplatte (9.5 mm)", "Dicke Platte (20 mm)", "Unbekannt"
        ]);
        expect(within(listbox).getByText("Roh")).toHaveAttribute("aria-hidden", "true");
        fireEvent.keyDown(input, { key: "ArrowDown" });
        fireEvent.keyDown(input, { key: "Enter" });
        expect(onChange).toHaveBeenCalledWith("raw");
    });

    it("shows at most ten suggestions and filters the material database", () => {
        const onChange = vi.fn();

        render(
            <MaterialSelect
                label="Korpusmaterial"
                value=""
                materials={materials}
                onChange={onChange}
            />
        );

        const input = screen.getByRole("combobox", {
            name: "Korpusmaterial"
        });

        fireEvent.focus(input);

        expect(
            within(screen.getByRole("listbox")).getAllByRole("option")
        ).toHaveLength(10);

        fireEvent.change(input, { target: { value: "M-12" } });

        const filteredOptions = within(
            screen.getByRole("listbox")
        ).getAllByRole("option");

        expect(filteredOptions).toHaveLength(1);
        expect(filteredOptions[0]).toHaveTextContent("Material 12");

        fireEvent.click(filteredOptions[0]);

        expect(onChange).toHaveBeenCalledWith("material-12");
    });
});
