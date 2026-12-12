import { isPartGroup, visiblePartList } from "../shared/part-list.js";
import { expandCncMachiningVariants } from "../cnc/machiningVariants.js";

const fields = ["PID", "Objektname", "MID", "T", "L", "B", "Maserung", "ELID", "ERID", "ETID", "EBID"];
const key = part => JSON.stringify(fields.map(field => String(part[field] ?? "")));

export function isNestingStale(parts, nesting) {
    if (!Array.isArray(parts) || !Array.isArray(nesting) ||
        nesting.some(sheet => !Array.isArray(sheet.plates) || sheet.plates.some(plate => !plate.original))) return false;

    const quantities = new Map();
    const rows = visiblePartList(parts).flatMap(root => isPartGroup(root) ? (root.Children ?? []) : [root]);
    for (const row of rows) {
        for (const part of expandCncMachiningVariants(row)) {
            const id = key(part);
            quantities.set(id, (quantities.get(id) ?? 0) + Number(part.Anzahl));
        }
    }
    for (const sheet of nesting) {
        for (const { original } of sheet.plates) {
            const id = key(original);
            quantities.set(id, (quantities.get(id) ?? 0) - 1);
        }
    }
    return [...quantities.values()].some(quantity => quantity !== 0);
}
