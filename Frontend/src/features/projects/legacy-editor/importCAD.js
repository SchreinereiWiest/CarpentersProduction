import { readPlateEdges } from "../plateEdges.js";

function detectPreset(plate) {

    switch (plate.Plattentyp) {

        case "Boden":
            return "Boden";

        case "Back":
        case "Rückwand":
            return "Back";

        case "Seite":
        case "Seite links":
        case "Seite rechts":
            return "Seite";

        case "Front":
            return "Front";

        default:
            return "def";

    }

}

function isManualGroup(item) {
    return Array.isArray(item?.Children) && (
        item.PID === "MANUAL000" ||
        item.Plattentyp === "MANUAL" ||
        (item.manual === true && item.tag === "manual")
    );
}

function hasDimension(value) {
    return value !== undefined && value !== null && value !== "";
}

export function importCadData(cadData, materials = []) {


    const getMaterialId = (materialNumber) => {
        if (materialNumber == null || materialNumber === "") return "";

        const material = materials.find(
            m => String(m.materialNumber) === String(materialNumber)
        );

        return material?.id ?? "";
    };

    const importEdges = part => {
        const resolveEdge = value => value == null ? "" : getMaterialId(value) || value;
        const fields = Object.fromEntries(Object.entries(readPlateEdges(part)).map(([key, value]) => [
            key, resolveEdge(value)
        ]));
        return {
            ...fields,
            ...(Object.hasOwn(part, "EdgeMaterialId") && { EdgeMaterialId: resolveEdge(part.EdgeMaterialId) }),
            ...(Object.hasOwn(part, "EdgeMaterialId2") && { EdgeMaterialId2: resolveEdge(part.EdgeMaterialId2) }),
            ...(part.EdgeMaterialSlots && { EdgeMaterialSlots: part.EdgeMaterialSlots })
        };
    };

    return cadData.map((item) => {

        const manualGroup = isManualGroup(item);
        const type = manualGroup ? "KO" : String(item.Plattentyp).toLowerCase() === "plate" ? "plate" : item.Plattentyp;
        const groupOnly = type === "KO" && (
            manualGroup ||
            !hasDimension(item.L) &&
            !hasDimension(item.B) &&
            !hasDimension(item.T)
        );

        return {

        id: item.PID ?? Date.now() + Math.random(),

        _source: item,

        manual: item.manual === true,

        name: item.Objektname,

        quantity: Number(item.Anzahl),

        width: item.B ? Number(item.B) : null,

        height: item.L ?Number(item.L) : null,

        depth: item.T ? Number(item.T) : null,

        MID: getMaterialId(item.MID),
        ...importEdges(item),

        preset: "def",

        type,

        ...(groupOnly ? { groupOnly: true } : {}),

        Children: (item.Children ?? []).map((child) => ({

            id: child.PID ?? Date.now() + Math.random(),

            _source: child,

            manual: child.manual === true,

            name: child.Objektname,

            quantity: Number(child.Anzahl),

            width: Number(child.B),

            height: Number(child.L),

            depth: Number(child.T),

            MID: getMaterialId(child.MID),

            preset: detectPreset(child),

            type: child.Plattentyp,

            ...importEdges(child),

            Maserung: child.Maserung ?? "",

            Notiz: child.Notiz ?? ""

        }))

        };
    });

}
