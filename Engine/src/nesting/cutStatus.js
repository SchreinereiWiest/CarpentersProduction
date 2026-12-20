/** Index only unambiguous physical instances from the authoritative board placements. */
export function getPlacedCutParts(sheet) {
    const parts = new Map();
    for (const board of sheet?.nestingPlates ?? []) {
        for (const strip of board.strips ?? []) {
            for (const part of strip.plates ?? []) {
                if (part?.id == null) continue;
                const id = String(part.id);
                parts.set(id, parts.has(id) ? null : part);
            }
        }
    }
    return parts;
}

export const isPlacedCutPart = (sheet, partId) => partId != null && Boolean(getPlacedCutParts(sheet).get(String(partId)));

function mapChanged(records, update) {
    if (!Array.isArray(records)) return records;
    const updated = records.map(update);
    return updated.some((entry, index) => entry !== records[index]) ? updated : records;
}

export function setCutPartsFinished(nesting, sheetIndex, partIds, finished) {
    const ids = new Set(partIds.map(String));
    const updatePart = part => part?.id != null && ids.has(String(part.id)) && part.finished !== finished ? { ...part, finished } : part;
    const update = (record, field, operation) => {
        const updated = mapChanged(record[field], operation);
        return updated === record[field] ? record : { ...record, [field]: updated };
    };
    const updateStrip = strip => update(strip, "plates", updatePart);
    const updateBoard = board => update(updateStrip(board), "strips", updateStrip);
    return mapChanged(nesting, (sheet, index) => {
        if (index !== sheetIndex) return sheet;
        const withStrips = update(updateStrip(sheet), "strips", updateStrip);
        return update(update(withStrips, "emptyStrips", updateStrip), "nestingPlates", updateBoard);
    });
}

export const setCutPartFinished = (nesting, sheetIndex, partId, finished) =>
    setCutPartsFinished(nesting, sheetIndex, [partId], finished);

export function countUnplacedParts(nesting) {
    if (!Array.isArray(nesting)) return 0;
    return nesting.reduce((sum, sheet) => {
        const placed = new Set((sheet.nestingPlates ?? []).flatMap(board =>
            (board.strips ?? []).flatMap(strip => (strip.plates ?? []).map(part => part.id))
        ));
        return sum + (sheet.plates ?? []).filter(part => !placed.has(part.id)).length;
    }, 0);
}
