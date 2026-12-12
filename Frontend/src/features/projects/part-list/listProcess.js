import { isPartGroup, normalizePartIds } from "@Engine/shared/part-list.js";
import { readPlateEdges } from "../plateEdges.js";

const signature = part => JSON.stringify([
    part.Plattentyp, part.L, part.B, part.T, part.MID, part.materialId,
    part.Maserung, readPlateEdges(part), part.CNC
]);

const fromCad = (part, color) => ({
    ...part,
    color: part.color ?? color,
    Anzahl: Number(part.Anzahl ?? 1),
    ...(!part.manual && {
        _sourceSystem: "cad",
        _sourceId: part.PID == null ? undefined : `cad:${part.PID}`,
        _sourcePid: part.PID
    })
});

export function processContent(content) {
    // Only raw CAD input uses per-group child counts. Stored list.json already has totals.
    return normalizePartIds(content.map(root => {
        const color = root.color ?? "#64748b";
        const group = isPartGroup(root);
        const item = fromCad(root, color);
        if (!group) return { ...item, Children: [] };

        const children = [];
        const byGeometry = new Map();
        for (const raw of root.Children ?? []) {
            if (raw.BPID === "" && !raw.manual) continue;
            const part = fromCad(raw, color);
            const key = signature(part);
            const quantity = part.Anzahl * item.Anzahl;
            const source = part._sourceId && { sourceId: part._sourceId, sourcePid: part._sourcePid, quantity };
            const previous = !part.manual && byGeometry.get(key);
            if (previous) {
                previous.Anzahl += quantity;
                if (source) previous._partInstances.push(source);
            } else {
                if (!part.manual) {
                    part.Anzahl = quantity;
                    part._partInstances = source ? [source] : [];
                    byGeometry.set(key, part);
                }
                children.push(part);
            }
        }
        return {
            ...item,
            _partListType: "group",
            Children: children
        };
    }));
}
