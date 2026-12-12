export function isPlacedCutPart(sheet, partId) {
    return sheet?.nestingPlates?.some(board =>
        board.strips?.some(strip => strip.plates?.some(part => part.id === partId))
    ) ?? false;
}

function updatePlateFinishedTag(value, plateId, finished) {
    if (Array.isArray(value)) return value.map(item => updatePlateFinishedTag(item, plateId, finished));
    if (!value || typeof value !== "object") return value;

    return Object.fromEntries(Object.entries(value).map(([key, child]) => {
        if (key === "plates" && Array.isArray(child)) {
            return [key, child.map(plate => plate?.id === plateId
                ? { ...plate, finished }
                : updatePlateFinishedTag(plate, plateId, finished))];
        }
        return [key, updatePlateFinishedTag(child, plateId, finished)];
    }));
}

export const setCutPartFinished = (nesting, sheetIndex, partId, finished) =>
    nesting.map((sheet, index) => index === sheetIndex ? updatePlateFinishedTag(sheet, partId, finished) : sheet);

export function countUnplacedParts(nesting) {
    if (!Array.isArray(nesting)) return 0;
    return nesting.reduce((sum, sheet) => {
        const placed = new Set((sheet.nestingPlates ?? []).flatMap(board =>
            (board.strips ?? []).flatMap(strip => (strip.plates ?? []).map(part => part.id))
        ));
        return sum + (sheet.plates ?? []).filter(part => !placed.has(part.id)).length;
    }, 0);
}
