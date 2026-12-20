import { isPartGroup } from "../shared/part-list.js";

const partKey = part => String(part._cncBasePid ?? part.PID);
const partRows = parts => parts.flatMap(root => isPartGroup(root) ? (root.Children ?? []) : [root]);

export function getPraxisPartNumbers(parts, nesting = []) {
    const rows = [...partRows(parts), ...nesting.flatMap(sheet => sheet.plates ?? []).map(plate => plate.original).filter(Boolean)];
    const numbers = new Map();
    const used = new Set();
    let last = 0;

    // Prefer the current parts list when both the list and an older layout have a number.
    for (const part of rows) {
        const number = part.praxisPartNumber;
        const key = partKey(part);
        if (!Number.isSafeInteger(number) || number < 1 || used.has(number) || numbers.has(key)) continue;
        numbers.set(key, number);
        used.add(number);
        last = Math.max(last, number);
    }

    for (const part of rows) {
        const key = partKey(part);
        if (!numbers.has(key)) numbers.set(key, ++last);
    }

    return numbers;
}

export function numberPraxisParts(parts, previous = parts, nesting = []) {
    const numbers = getPraxisPartNumbers(previous, nesting);
    let last = Math.max(0, ...numbers.values());
    const numberPart = part => {
        const key = partKey(part);
        if (!numbers.has(key)) numbers.set(key, ++last);
        return { ...part, praxisPartNumber: numbers.get(key) };
    };

    return parts.map(root => isPartGroup(root)
        ? { ...root, Children: (root.Children ?? []).map(numberPart) }
        : numberPart(root));
}

export function numberPraxisNesting(nesting, parts) {
    const numbers = getPraxisPartNumbers(parts, nesting);
    const numberPlate = plate => {
        if (!plate.original) return plate;
        return { ...plate, original: { ...plate.original, praxisPartNumber: numbers.get(partKey(plate.original)) } };
    };
    const numberStrips = strips => strips?.map(strip => ({ ...strip, plates: strip.plates?.map(numberPlate) }));

    return nesting.map(sheet => ({
        ...sheet,
        plates: sheet.plates?.map(numberPlate),
        strips: numberStrips(sheet.strips),
        nestingPlates: sheet.nestingPlates?.map(board => ({
            ...board, strips: numberStrips(board.strips),
            ...(board.plates && { plates: board.plates.map(numberPlate) })
        })),
        ...(sheet.emptyStrips && { emptyStrips: numberStrips(sheet.emptyStrips) })
    }));
}
