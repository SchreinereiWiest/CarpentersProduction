export const nestingMaterialKey = sheet => JSON.stringify([String(sheet?.MID ?? ""), String(sheet?.T ?? "")]);
export const sameNestingId = (left, right) => left != null && right != null && String(left) === String(right);

export function resolveNestingSelection(sheet, selection) {
    if (!selection || nestingMaterialKey(sheet) !== selection.material) return null;
    const board = sheet?.nestingPlates?.find(entry => sameNestingId(entry.id, selection.boardId));
    if (!board || !Array.isArray(selection.entries)) return null;
    const groups = [];
    const referenced = new Set();

    for (const reference of selection.entries) {
        if (reference?.stripId == null || (reference.partIds !== null && !Array.isArray(reference.partIds))) return null;
        const key = String(reference.stripId);
        if (referenced.has(key)) return null;
        referenced.add(key);
        const strips = (board.strips ?? []).filter(strip => sameNestingId(strip.id, reference.stripId));
        if (strips.length !== 1 || !Array.isArray(strips[0].plates)) return null;
        const [strip] = strips;
        const partIds = reference.partIds === null ? null : new Set(reference.partIds.map(String));
        const parts = strip.plates.filter(part => partIds === null || partIds.has(String(part.id)));
        if (partIds && parts.length !== partIds.size) return null;
        groups.push({ strip, parts, whole: partIds === null });
    }

    return { board, groups };
}

/** A null partIds entry selects the entire placement. An array selects individual instances. */
export function toggleNestingSelection(selection, sheet, boardId, strip, part) {
    const material = nestingMaterialKey(sheet);
    const entries = selection?.material === material && sameNestingId(selection.boardId, boardId)
        ? selection.entries : [];
    const previous = entries.find(entry => sameNestingId(entry.stripId, strip.id));
    const partIds = previous?.partIds === null ? strip.plates.map(item => item.id) : previous?.partIds ?? [];
    const next = part
        ? (partIds.some(id => sameNestingId(id, part.id)) ? partIds.filter(id => !sameNestingId(id, part.id)) : [...partIds, part.id])
        : previous?.partIds === null ? [] : null;
    const updated = { stripId: strip.id, partIds: next };
    return { material, boardId, entries: previous ? entries.map(entry => entry === previous ? updated : entry) : [...entries, updated] };
}
