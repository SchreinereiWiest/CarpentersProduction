import { readPlateEdges } from "../plateEdges.js";

const childSignature = child => ({
    L: child.L,
    B: child.B,
    T: child.T,
    MID: child.MID,
    materialId: child.materialId,
    edges: readPlateEdges(child),
    Maserung: child.Maserung
});

function getRandomHexColor() {
    return (
        "#" +
        Math.floor(
            Math.random() * 16777215
        )
            .toString(16)
            .padStart(6, "0")
    );
}

export function processContent(content) {

        const duplicates = new Map();

        content.forEach(item => {

            const color = getRandomHexColor();

            item.color = color;

            // Nur Bauteile mit BPID behalten
            const filteredChildren = (item.Children || [])
                .filter(child => child.BPID !== "");

            // ===== Children innerhalb eines Objekts zusammenfassen =====

            const mergedChildrenMap = new Map();

            filteredChildren.forEach(child => {

                const childKey = JSON.stringify(childSignature(child));

                if (!mergedChildrenMap.has(childKey)) {

                    mergedChildrenMap.set(childKey, {
                        ...child,
                        Anzahl: Number(child.Anzahl),
                        color: color
                    });

                } else {

                    mergedChildrenMap.get(childKey).Anzahl += Number(child.Anzahl);

                }

            });

            const mergedChildren = [...mergedChildrenMap.values()];

            // ===== Vergleichsschlüssel der Oberobjekte =====

            const normalizedChildren = mergedChildren
                .map(child => JSON.stringify({ ...childSignature(child), Anzahl: child.Anzahl }))
                .sort();

            const key = JSON.stringify({
                L: item.L,
                B: item.B,
                T: item.T,
                children: normalizedChildren,
                plate: String(item.Plattentyp).toLowerCase() === "plate" ? childSignature(item) : undefined
            });

            // ===== Oberobjekte zusammenfassen =====

            if (!duplicates.has(key)) {

                duplicates.set(key, {
                    ...item,
                    Anzahl: Number(item.Anzahl),
                    Children: mergedChildren
                });

            } else {

                duplicates.get(key).Anzahl += Number(item.Anzahl);

            }

        });

        return [...duplicates.values()].map(item => ({
        ...item,
        Children: item.Children.map(child => ({
            ...child,
            Anzahl: Number(child.Anzahl) * Number(item.Anzahl)
        }))
    }));
    };
