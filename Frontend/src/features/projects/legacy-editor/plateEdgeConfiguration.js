import { PLATE_EDGE_FIELDS } from "../plateEdges.js";

const sameMaterial = (left, right) => String(left ?? "") === String(right ?? "");
const edgeEntries = Object.entries(PLATE_EDGE_FIELDS);

export function readPlateEdgeConfiguration(plate) {
    // Older plans used the bottom edge as the standard material when available.
    const used = [plate?.EBID, plate?.ETID, plate?.ELID, plate?.ERID].filter(value => !sameMaterial(value, ""));
    const primary = plate?.EdgeMaterialId ?? used[0] ?? "";
    const secondary = plate?.EdgeMaterialId2 ?? used.find(value => !sameMaterial(value, primary)) ?? "";
    const slots = Object.fromEntries(edgeEntries.map(([side, field]) => {
        const savedSlot = plate?.EdgeMaterialSlots?.[side];
        if (savedSlot === "primary" || savedSlot === "secondary") return [side, savedSlot];
        const material = plate?.[field];
        if (sameMaterial(material, "")) return [side, ""];
        if (savedSlot === "custom") return [side, "custom"];
        if (sameMaterial(material, primary)) return [side, "primary"];
        if (sameMaterial(material, secondary)) return [side, "secondary"];
        return [side, "custom"];
    }));
    return { materials: { primary, secondary }, slots };
}

export function writePlateEdgeConfiguration(plate, materials, slots) {
    const fields = Object.fromEntries(edgeEntries.map(([side, field]) => [
        field, slots[side] === "custom" ? plate[field] : materials[slots[side]] ?? ""
    ]));
    return {
        ...fields,
        EdgeMaterialId: materials.primary,
        EdgeMaterialId2: materials.secondary,
        EdgeMaterialSlots: slots
    };
}
