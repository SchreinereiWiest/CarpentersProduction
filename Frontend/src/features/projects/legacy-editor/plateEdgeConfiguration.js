import { PLATE_EDGE_FIELDS, readPlateEdges } from "../plateEdges.js";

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

export const formatPlateMaterial = material => [
    material.materialNumber || material.name || "Material",
    material.thickness == null ? "" : `(${material.thickness} mm)`
].filter(Boolean).join(" ");

export function changePlateMaterial(plate, materialId) {
    const { materials, slots } = readPlateEdgeConfiguration(plate);
    if (!materials.primary || sameMaterial(materials.primary, plate.MID)) materials.primary = materialId;
    if (materials.secondary && sameMaterial(materials.secondary, plate.MID)) materials.secondary = materialId;
    return { MID: materialId, ...writePlateEdgeConfiguration(plate, materials, slots) };
}

export function importPlateEdges(part, resolveMaterial) {
    return {
        ...Object.fromEntries(Object.entries(readPlateEdges(part)).map(([key, value]) => [key, resolveMaterial(value)])),
        ...(Object.hasOwn(part, "EdgeMaterialId") && { EdgeMaterialId: resolveMaterial(part.EdgeMaterialId) }),
        ...(Object.hasOwn(part, "EdgeMaterialId2") && { EdgeMaterialId2: resolveMaterial(part.EdgeMaterialId2) }),
        ...(part.EdgeMaterialSlots && { EdgeMaterialSlots: part.EdgeMaterialSlots })
    };
}

export function exportPlateEdges(part, source, resolveMaterial) {
    const fields = Object.fromEntries(Object.entries(readPlateEdges(source)).map(([key, original]) => [
        key, part[key] == null ? original : resolveMaterial(part[key])
    ]));
    return {
        ...fields,
        Kante: Object.values(fields).join(":"),
        ...(Object.hasOwn(part, "EdgeMaterialId") && { EdgeMaterialId: resolveMaterial(part.EdgeMaterialId) }),
        ...(Object.hasOwn(part, "EdgeMaterialId2") && { EdgeMaterialId2: resolveMaterial(part.EdgeMaterialId2) }),
        ...(part.EdgeMaterialSlots && { EdgeMaterialSlots: part.EdgeMaterialSlots })
    };
}
