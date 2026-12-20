import { resolveNestingSelection } from "../selection.js";
import { canPlaceStrip, getStripLayout, PLACEMENT_EPSILON as EPSILON } from "./manualStripPlacement.js";
import { createIndividualPartPlacement, createPlacementIdAllocator } from "./individualPartPlacement.js";
import { rebuildStripsAtSavedPositions, saveStripPositions } from "./rebuildStripPositions.js";

const failure = reason => ({ ok: false, reason });
const near = (a, b) => Math.abs(a - b) <= EPSILON;
const overlaps = (a, b) => a.x < b.x + b.width - EPSILON && b.x < a.x + a.width - EPSILON &&
    a.y < b.y + b.height - EPSILON && b.y < a.y + a.height - EPSILON;
const positive = value => Number.isFinite(value) && value > EPSILON;
const kerf = settings => Number(settings.cutGap ?? 0);

function locateParts(strip, settings) {
    return getStripLayout(strip, { partGap: strip.partGap ?? settings.gap, cutGap: strip.cutGap ?? settings.cutGap })
        .items.map(item => ({
            ...item, strip,
            x: strip.x + item.x, y: strip.y + item.y,
            footprint: { ...item.footprint, x: strip.x + item.footprint.x, y: strip.y + item.footprint.y }
        }));
}

function rowGeometry(parts, horizontal) {
    const axis = horizontal ? "x" : "y";
    const cross = horizontal ? "y" : "x";
    const length = horizontal ? "width" : "height";
    const crossLength = horizontal ? "height" : "width";
    if (!parts.every(part => near(part[cross], parts[0][cross]) && near(part[crossLength], parts[0][crossLength]) &&
        near(part.footprint[cross], parts[0].footprint[cross]) && near(part.footprint[crossLength], parts[0].footprint[crossLength]))) return null;

    return { axis, length, ordered: [...parts].sort((a, b) => a.footprint[axis] - b.footprint[axis]) };
}

function sameGeometry(before, after) {
    return after && before.rotation === after.rotation && ["x", "y", "width", "height"].every(dimension =>
        near(before[dimension], after[dimension]) && near(before.footprint[dimension], after.footprint[dimension])
    );
}

function groupStrip(row, id, horizontal, gap) {
    const { ordered, axis, length } = row;
    const first = ordered[0].footprint;
    const last = ordered.at(-1).footprint;
    const total = last[axis] + last[length] - first[axis];
    const layoutType = horizontal ? "horizontal" : "vertical";
    const width = horizontal ? total : first.width;
    const height = horizontal ? first.height : total;
    const cuts = ordered.slice(0, -1).map(({ footprint }) => horizontal
        ? { x: footprint.x + footprint.width - first.x, y: 0, width: gap, height, direction: "vertical" }
        : { x: 0, y: footprint.y + footprint.height - first.y, width, height: gap, direction: "horizontal" });

    return {
        id, x: first.x, y: first.y, width, height, placedWidth: width, placedHeight: height,
        type: layoutType, layoutType, cutOrientation: layoutType, rotation: 0,
        packingMode: "2d", mergedStrip: true, individualPart: false, cutGap: gap, remainingHeight: 0,
        plates: ordered.map(({ plate, footprint, rotation, x, y, width, height }) => ({
            ...plate, width, height, placedWidth: width, placedHeight: height, rotation, nestingRotation: rotation,
            x: x - first.x, y: y - first.y,
            originalWidth: Number(plate.originalWidth ?? plate.width),
            originalHeight: Number(plate.originalHeight ?? plate.height),
            nestingX: footprint.x - first.x, nestingY: footprint.y - first.y,
            nestingFootprintX: footprint.x - first.x, nestingFootprintY: footprint.y - first.y,
            nestingFootprintWidth: footprint.width, nestingFootprintHeight: footprint.height
        })),
        cuts
    };
}

function rebuildBoard(board, replacements, affected, settings) {
    const positions = saveStripPositions([{ ...board, strips: board.strips.flatMap(strip =>
        replacements.get(strip) ?? (affected.has(strip) ? [] : [strip])
    ) }]);
    // Validate the new footprints against every remaining placement before partitioning.
    const { margin = 0 } = settings;
    const bounds = {
        width: Number(board.width ?? board.placedWidth - 2 * margin),
        height: Number(board.height ?? board.placedHeight - 2 * margin),
        strips: []
    };
    for (const { strip, x, y } of positions) {
        if (!canPlaceStrip(bounds, strip, x, y, kerf(settings))) return null;
        bounds.strips.push({ ...strip, x, y });
    }

    try {
        const { nestingPlates: [next], strips } = rebuildStripsAtSavedPositions(
            [board], positions, { ...settings, strictPlacementKerf: true }
        );
        return { ...next, strips };
    } catch {
        return null;
    }
}

/** Plans the replacement in memory, including the cut partition. The original sheet stays untouched. */
export function validateStripMerge(sheet, selection, settings = sheet?.settings ?? {}) {
    const resolved = resolveNestingSelection(sheet, selection);
    if (!resolved) return failure("Wähle platzierte Bauteile auf derselben Masterplatte und im selben Material.");
    const { board, groups } = resolved;
    const selected = groups.flatMap(({ parts }) => parts);
    if (selected.length < 2) return failure("Wähle mindestens zwei Bauteile aus.");
    if (selected.some(part => part.id == null) || new Set(selected.map(part => String(part.id))).size !== selected.length) {
        return failure("Die ausgewählten Bauteile sind nicht eindeutig zugeordnet.");
    }
    const gap = kerf(settings);
    if (!positive(gap)) return failure("Für den neuen Strip muss eine positive Sägefuge eingestellt sein.");
    if (selected.some(part => {
        const material = part.material ?? part.original?.MID;
        const thickness = part.thickness ?? part.original?.T;
        return (material != null && String(material) !== String(sheet.MID))
            || (thickness != null && !near(Number(thickness), Number(sheet.T)));
    })) return failure("Die Auswahl enthält unterschiedliche Materialien oder Stärken.");

    const affected = new Map(groups.filter(({ parts }) => parts.length).map(({ strip, parts }) =>
        [strip, new Set(parts.map(part => String(part.id)))]));
    const boardStripIds = new Set(board.strips.map(strip => String(strip.id)));
    if (boardStripIds.size !== board.strips.length || sheet.nestingPlates.some(other => other !== board &&
        other.strips?.some(strip => boardStripIds.has(String(strip.id))))) {
        return failure("Die Strip-IDs sind nicht eindeutig der Masterplatte zugeordnet.");
    }
    if (board.strips.some(strip => strip.id == null || !Number.isFinite(strip.x) || !Number.isFinite(strip.y) ||
        (sheet.strips ?? []).filter(entry => String(entry.id) === String(strip.id)).length !== 1)) {
        return failure("Die platzierten Strips sind nicht eindeutig in der Hauptplatte gespeichert.");
    }

    const allParts = board.strips.flatMap(strip => locateParts(strip, settings));
    const members = allParts.filter(item => affected.get(item.strip)?.has(String(item.plate.id)));
    if (members.length !== selected.length || members.some(({ x, y, width, height, footprint }) =>
        ![x, y, footprint.x, footprint.y].every(Number.isFinite)
        || ![footprint.width, footprint.height, width, height].every(positive)
        || footprint.width < width - EPSILON || footprint.height < height - EPSILON
    )) return failure("Die Maße oder Positionen der Auswahl sind ungültig.");
    if (new Set(allParts.map(({ plate }) => String(plate.id))).size !== allParts.length) {
        return failure("Mindestens ein Bauteil ist auf der Masterplatte doppelt zugeordnet.");
    }
    if ((sheet.storageMaterialHasGrain || settings.allowRotation === false) &&
        members.some(item => item.rotation !== 90)) {
        return failure("Mindestens ein Bauteil liegt entgegen der festen Maserungsrichtung.");
    }
    if (members.some((item, index) => members.slice(index + 1).some(other => overlaps(item.footprint, other.footprint)))) {
        return failure("Die ausgewählten Bauteile überlappen sich.");
    }

    const horizontal = rowGeometry(members, true);
    const row = horizontal ?? rowGeometry(members, false);
    if (!row) return failure("Die Bauteile bilden keine gerade Reihe mit gleicher Außenbreite.");
    const { axis, length, ordered } = row;
    if (ordered.some((item, index) => index > 0 &&
        !near(item.footprint[axis] - ordered[index - 1].footprint[axis] - ordered[index - 1].footprint[length], gap))) {
        return failure("Zwischen den Bauteilen passt keine durchgehende Sägefuge in der eingestellten Stärke.");
    }

    const allocateId = createPlacementIdAllocator(sheet);
    const merged = groupStrip(row, allocateId(`merged:${ordered[0].plate.id}`), Boolean(horizontal), gap);
    const envelope = { x: merged.x, y: merged.y, width: merged.placedWidth, height: merged.placedHeight };
    if (allParts.some(item => !affected.get(item.strip)?.has(String(item.plate.id)) && overlaps(envelope, item.footprint))) {
        return failure("Ein nicht ausgewähltes Bauteil liegt im neuen Strip.");
    }
    if ((board.cuts ?? []).some(cut => positive(cut.width) && positive(cut.height) &&
        members.some(member => overlaps(cut, member.footprint)))) {
        return failure("Ein vorhandener Guillotine-Schnitt kreuzt ein ausgewähltes Bauteil.");
    }

    const remainders = new Map();
    for (const item of allParts) {
        if (!affected.has(item.strip) || affected.get(item.strip).has(String(item.plate.id))) continue;
        const { plate, rotation, footprint } = item;
        const remainder = createIndividualPartPlacement(plate, {
            id: allocateId(`individual:${plate.id}`), rotation, width: footprint.width, height: footprint.height,
            cutOrientation: item.strip.cutOrientation ?? item.strip.type ?? "vertical",
            partGap: item.strip.partGap ?? settings.gap, cutGap: gap
        });
        if (!remainders.has(item.strip)) remainders.set(item.strip, []);
        remainders.get(item.strip).push({ ...remainder, x: footprint.x, y: footprint.y });
    }

    const firstSource = board.strips.find(strip => affected.has(strip));
    remainders.set(firstSource, [merged, ...(remainders.get(firstSource) ?? [])]);
    const rebuilt = rebuildBoard(board, remainders, affected, settings);
    if (!rebuilt) {
        return failure(allParts.some(item => affected.has(item.strip) && !affected.get(item.strip).has(String(item.plate.id)))
            ? "Die nicht ausgewählten Teile des Ursprungsstrips lassen sich in ihrer Lage nicht separat schneiden."
            : "Für diese Lage lässt sich kein Guillotine-Schnittplan erzeugen.");
    }

    const rebuiltParts = new Map(rebuilt.strips.flatMap(strip => locateParts(strip, settings))
        .map(part => [String(part.plate.id), part]));
    if (rebuiltParts.size !== allParts.length || allParts.some(part => !sameGeometry(part, rebuiltParts.get(String(part.plate.id))))) {
        return failure("Die ursprüngliche Lage aller Bauteile lässt sich nicht erhalten.");
    }

    const rebuiltById = new Map(rebuilt.strips.map(strip => [String(strip.id), strip]));
    const sourceById = new Map(board.strips.map(strip => [String(strip.id), strip]));
    const strips = sheet.strips.flatMap(strip => {
        const source = sourceById.get(String(strip.id));
        if (!source) return [strip];
        if (!affected.has(source)) return [rebuiltById.get(String(strip.id))];
        return (remainders.get(source) ?? []).map(entry => rebuiltById.get(String(entry.id)));
    });
    return {
        ok: true, strip: rebuiltById.get(String(merged.id)),
        sheet: { ...sheet, strips, nestingPlates: sheet.nestingPlates.map(entry => entry === board ? rebuilt : entry) }
    };
}
