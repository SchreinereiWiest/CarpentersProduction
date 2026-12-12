import MaterialSelect from "../cabinet/components/editor/properties/MaterialSelect.jsx";
import { getEdgeMaterials } from "../../../shared/materials/material-utils.js";
import { PLATE_EDGE_FIELDS } from "../plateEdges.js";
import { formatPlateMaterial, readPlateEdgeConfiguration, writePlateEdgeConfiguration } from "./plateEdgeConfiguration.js";

const sides = {
    top: ["Oben", "O", "col-start-2 row-start-1"],
    left: ["Links", "L", "col-start-1 row-start-2"],
    right: ["Rechts", "R", "col-start-3 row-start-2"],
    bottom: ["Unten", "U", "col-start-2 row-start-3"]
};
const slotClasses = {
    "": "bg-gray-800 border-gray-700 text-gray-300 hover:bg-gray-700",
    primary: "bg-orange-600 border-orange-400 text-white",
    secondary: "bg-green-600 border-green-400 text-white",
    custom: "bg-blue-700 border-blue-400 text-white"
};
const nextSlot = { "": "primary", primary: "secondary", secondary: "", custom: "primary" };
const slotLabels = { primary: "Standard", secondary: "Material 2", custom: "Weitere Kante" };

export default function PlateEdgeEditor({ plate, materials, onChange, disabled = false }) {
    const { materials: edgeMaterials, slots } = readPlateEdgeConfiguration(plate);
    const availableEdges = getEdgeMaterials(materials);
    const getMaterial = id => materials.find(material => String(material.id) === String(id));

    const optionsForSlot = id => id === "" || availableEdges.some(material => String(material.id) === String(id))
        ? availableEdges
        : [...availableEdges, getMaterial(id) ?? { id, materialNumber: id }];

    return (
        <div className="mt-2 rounded-lg border border-gray-700 bg-gray-900 p-4" onClick={event => event.stopPropagation()}>
            <div className="mb-3 text-sm font-semibold text-gray-300">Kanten</div>
            <div className="grid items-start gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
                <div className="space-y-3">
                    {[["primary", "Kantenmaterial Standard"], ["secondary", "Kantenmaterial 2"]].map(([slot, label]) => (
                        <MaterialSelect
                            key={slot}
                            label={label}
                            value={edgeMaterials[slot]}
                            includeEdges
                            materials={optionsForSlot(edgeMaterials[slot])}
                            emptyLabel="Kantenmaterial auswählen..."
                            getOptionLabel={formatPlateMaterial}
                            loading={disabled}
                            onChange={value => onChange(writePlateEdgeConfiguration(plate, { ...edgeMaterials, [slot]: value }, slots))}
                        />
                    ))}
                    <div className="space-y-1 pt-1 text-xs text-gray-500">
                        <div><span className="text-orange-400">Orange</span> = Kantenmaterial Standard</div>
                        <div><span className="text-green-400">Grün</span> = Kantenmaterial 2</div>
                        <div>Grau = keine Kante</div>
                        {Object.values(slots).includes("custom") && (
                            <div><span className="text-blue-400">Blau</span> = weiteres Kantenmaterial</div>
                        )}
                    </div>
                </div>
                <div className="grid grid-cols-3 grid-rows-3 justify-self-center gap-2 self-center">
                    <div className="col-start-2 row-start-2 flex items-center justify-center text-sm text-gray-500">Platte</div>
                    {Object.entries(sides).map(([side, [label, letter, position]]) => {
                        const slot = slots[side];
                        const id = slot === "custom" ? plate?.[PLATE_EDGE_FIELDS[side]] : edgeMaterials[slot];
                        const material = getMaterial(id)?.materialNumber ?? (id || "Kein Material");
                        const title = slot ? `${label} – ${slotLabels[slot]} (${material})` : `${label} – Keine Kante`;
                        return (
                            <button
                                key={side}
                                type="button"
                                disabled={disabled}
                                className={`h-10 w-10 rounded-lg border transition ${position} ${slotClasses[slot]} disabled:opacity-50`}
                                title={title}
                                aria-label={title}
                                onClick={() => onChange(writePlateEdgeConfiguration(plate, edgeMaterials, { ...slots, [side]: nextSlot[slot] }))}
                            >
                                {letter}
                            </button>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
