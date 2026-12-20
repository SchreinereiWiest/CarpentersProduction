import { canFit } from "../helper/helpers.js";
import { placeStrip } from "./placeStrip.js";
import { canPlaceIndividualPartInSpace, isIndividualPartIn1D } from "./manualStripPlacement.js";

export function createEmptyNestingPlate(defaultPlate, settings, id = 0) {
    // Neue manuelle Zielplatten starten mit der gesamten Innenfläche als Freiraum.
    const width = defaultPlate.width - settings.margin * 2;
    const height = defaultPlate.height - settings.margin * 2;

    return {
        id,
        width,
        height,
        placedWidth: defaultPlate.width,
        placedHeight: defaultPlate.height,
        strips: [],
        plates: [],
        cuts: [],
        freeSpaces: [{ sheet: id, x: 0, y: 0, width, height }]
    };
}

export function nestStrips(
    strips,
    defaultPlate,
    settings,
    sourcePlates = []
) {
    const nestingPlates = sourcePlates.map(plate => ({
        ...plate,
        ...createEmptyNestingPlate({
            width: plate.placedWidth ?? plate.width + settings.margin * 2,
            height: plate.placedHeight ?? plate.height + settings.margin * 2
        }, settings, plate.id)
    }));
    let currentPlate = nestingPlates.at(-1) ?? null;
    const freeSpaces = nestingPlates.flatMap(plate => plate.freeSpaces);
    let nextPlateId = Math.max(-1, ...nestingPlates.map(plate => plate.id)) + 1;
    const canUseSpace = (space, strip) => canFit(space, strip.placedWidth, strip.placedHeight)
        && (!(strip.mergedStrip || isIndividualPartIn1D(strip, settings)) || canPlaceIndividualPartInSpace(
            space, strip, space.x, space.y, Number(strip.cutGap ?? settings.cutGap) || 0
        ));

    for (
        const strip of strips
    ) {

        /*
        =====================================
        Neue Platte erzeugen
        =====================================
        */

        if (
            !currentPlate
        ) {
            currentPlate = createEmptyNestingPlate(defaultPlate, settings, nextPlateId++);
            nestingPlates.push(currentPlate);
            freeSpaces.push(...currentPlate.freeSpaces);
        }




        /*
        =====================================
        Beste freie Fläche suchen
        =====================================
        */

        let bestSpace = null;
        let bestWaste = Infinity;
        let bestShortSideFit = Infinity;

        for (const space of freeSpaces) {
            if (!canUseSpace(space, strip)) {
                continue;   
            }

            if (settings.nestingMode === "2d") {
                // 2D nutzt das kleinste passende Restrechteck für kompaktere Belegung.
                const waste =
                    space.width * space.height -
                    strip.placedWidth * strip.placedHeight;
                const shortSideFit = Math.min(
                    space.width - strip.placedWidth,
                    space.height - strip.placedHeight
                );

                if (
                    waste < bestWaste ||
                    (waste === bestWaste && shortSideFit < bestShortSideFit)
                ) {
                    bestWaste = waste;
                    bestShortSideFit = shortSideFit;
                    bestSpace = { x: space.x, y: space.y, space };
                }
            } else {
                // Der bisherige 1D-Auswahlpfad bleibt unverändert.
                bestSpace = { x: space.x, y: space.y, space };
            }
        }


        /*
        =====================================
        Wenn Strip nicht passt
        =====================================
        */

        if (
            !bestSpace
        ) {

            currentPlate = createEmptyNestingPlate(defaultPlate, settings, nextPlateId++);
            nestingPlates.push(
                currentPlate
            );

            freeSpaces.push(...currentPlate.freeSpaces);


            /*
            ---------------------------------
            Erneut versuchen
            ---------------------------------
            */

            let newBestSpace = null;

            for (const space of freeSpaces) {
            if (!canUseSpace(space, strip)) {
                continue;   
            }

            newBestSpace = {x: space.x, y:space.y, space: space};
        }

            if (
                !newBestSpace
            ) {

                console.warn(
                    "Strip passt nicht auf Zuschnittplatte",
                    strip
                );

                continue;
            }


            placeStrip(
                strip,
                newBestSpace,
                nestingPlates,
                freeSpaces,
                settings
            );

            continue;
        }


        /*
        =====================================
        Strip platzieren
        =====================================
        */

        placeStrip(
            strip,
            bestSpace,
            nestingPlates,
            freeSpaces,
            settings
        );

    }
    for (const nest of nestingPlates) {

    nest.freeSpaces = freeSpaces.filter(
        space =>
            space.sheet === nest.id
    );
}
    return nestingPlates;
}
