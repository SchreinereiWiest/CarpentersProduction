import { splitRect } from "../guillotineSplit.js";
import { getStripLayout, isIndividualPartIn1D } from "./manualStripPlacement.js";

function partsOnBoard(strip, layout) {
    return layout.items.map(({ plate: part, x, y, width, height, rotation, footprint }) => ({
        ...part,
        originalWidth: Number(part.originalWidth ?? part.width),
        originalHeight: Number(part.originalHeight ?? part.height),
        width, height, placedWidth: width, placedHeight: height, rotation, nestingRotation: rotation,
        x: strip.x + x, y: strip.y + y,
        nestingX: strip.x + footprint.x, nestingY: strip.y + footprint.y,
        nestingFootprintX: strip.x + footprint.x, nestingFootprintY: strip.y + footprint.y,
        nestingFootprintWidth: footprint.width, nestingFootprintHeight: footprint.height,
        sheet: strip.sheet, placementId: strip.id
    }));
}

function completeMixedPlateParts(nestingPlate, settings) {
    // Older 1D plates only store the parts inside their grouped strips.
    const recorded = new Set(nestingPlate.plates.map(part => String(part.placementId)));
    for (const strip of nestingPlate.strips) {
        if (strip.packingMode === "2d" || recorded.has(String(strip.id))) continue;
        const layout = getStripLayout(strip, { partGap: strip.partGap ?? settings.gap, cutGap: strip.cutGap ?? settings.cutGap });
        nestingPlate.plates.push(...partsOnBoard(strip, layout));
    }
}

export function placeStrip(
    strip,
    bestSpace,
    nestingPlates,
    freeSpaces,
    settings
) {
    // Übernimmt den Strip, erzeugt Guillotine-Schnitte und aktualisiert Freiflächen.
    strip.x =
        bestSpace.x;

    strip.y =
        bestSpace.y;

    strip.sheet = bestSpace.space.sheet;

    const nestingPlate = nestingPlates.find(
        (plate) => plate.id === bestSpace.space.sheet
    );
    nestingPlate.strips.push(strip);

    // 2D hält die tatsächlichen Bauteile zusätzlich direkt an ihrer Nesting-Platte fest.
    const placedParts = strip.packingMode === "2d" ? partsOnBoard(strip, getStripLayout(strip)) : [];
    nestingPlate.plates = [...(nestingPlate.plates ?? []), ...placedParts];

    const exactKerf = settings.strictPlacementKerf || strip.mergedStrip || isIndividualPartIn1D(strip, settings);
    const cutGap = bestSpace.cutGap ?? (exactKerf ? strip.cutGap ?? settings.cutGap : settings.cutGap);
    const split = splitRect(bestSpace.space, strip, { ...settings, cutGap, ...(exactKerf && { cutKerfRemainders: true }) });

    const newSpaces = split.freeRects;
    const ownedCuts = (split.cuts ?? []).map((cut) => ({
        ...cut,
        stripId: strip.id,
        placementId: strip.id
    }));

    nestingPlate.cuts ??= [];
    nestingPlate.cuts.push(...ownedCuts);
    if (settings.strictPlacementKerf || nestingPlate.strips.some(entry => entry.mergedStrip || isIndividualPartIn1D(entry, settings))) {
        completeMixedPlateParts(nestingPlate, settings);
    }

    const spaceIndex =
        freeSpaces.indexOf(
            bestSpace.space
        );


    freeSpaces.splice(
        spaceIndex,
        1
    );

    freeSpaces.push(
        ...newSpaces
    );


};
