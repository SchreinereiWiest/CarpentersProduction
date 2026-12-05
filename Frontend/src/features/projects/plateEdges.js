export const PLATE_EDGE_FIELDS = { left: "ELID", right: "ERID", top: "ETID", bottom: "EBID" };

export function readPlateEdges(part) {
    const combined = typeof part?.Kante === "string" ? part.Kante.split(":") : [];
    return Object.fromEntries(Object.values(PLATE_EDGE_FIELDS).map((field, index) => [
        field, part?.[field] ?? (combined.length === 4 ? combined[index] : "")
    ]));
}
