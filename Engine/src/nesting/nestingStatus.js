export function nestingStripPartsKey(strip) {
    return JSON.stringify((strip.plates ?? []).map(part => JSON.stringify([
        String(part.id), String(part.original?._cncBasePid ?? part.original?.PID ?? "")
    ])).sort());
}

export function getPlacedNestingStrips(sheet) {
    const placed = new Map();
    const byParts = new Map();
    for (const board of sheet?.nestingPlates ?? []) {
        for (const strip of board.strips ?? []) {
            if (strip.id == null || !strip.plates?.length) continue;
            const id = String(strip.id);
            const parts = nestingStripPartsKey(strip);
            placed.set(id, placed.has(id) || byParts.has(parts) ? null : strip);
            if (byParts.has(parts)) placed.set(byParts.get(parts), null);
            else byParts.set(parts, id);
        }
    }
    return placed;
}

function mapChanged(records, update) {
    if (!Array.isArray(records)) return records;
    const updated = records.map(update);
    return updated.some((entry, index) => entry !== records[index]) ? updated : records;
}

// Match the complete group of parts so a re-numbered strip in an undo step keeps its status.
export function setNestingStripsFinished(nesting, sheetIndex, selectedStrips, finished) {
    if (!selectedStrips.length) return nesting;
    const groups = new Set(selectedStrips.map(nestingStripPartsKey));
    const updateStrip = strip => groups.has(nestingStripPartsKey(strip)) && strip.nestingFinished !== finished
        ? { ...strip, nestingFinished: finished } : strip;
    const updateBoard = board => {
        const strips = mapChanged(board.strips, updateStrip);
        return strips === board.strips ? board : { ...board, strips };
    };
    return mapChanged(nesting, (sheet, index) => {
        if (index !== sheetIndex) return sheet;
        const strips = mapChanged(sheet.strips, updateStrip);
        const emptyStrips = mapChanged(sheet.emptyStrips, updateStrip);
        const nestingPlates = mapChanged(sheet.nestingPlates, updateBoard);
        return strips === sheet.strips && emptyStrips === sheet.emptyStrips && nestingPlates === sheet.nestingPlates
            ? sheet : { ...sheet, strips, ...(sheet.emptyStrips && { emptyStrips }), nestingPlates };
    });
}
