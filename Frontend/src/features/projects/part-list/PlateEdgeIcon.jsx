import { PLATE_EDGE_FIELDS, readPlateEdges } from "../plateEdges.js";

const sides = {
    left: { label: "links", position: "inset-y-0 -left-px w-[3px]" },
    right: { label: "rechts", position: "inset-y-0 -right-px w-[3px]" },
    top: { label: "oben", position: "inset-x-0 -top-px h-[3px]" },
    bottom: { label: "unten", position: "inset-x-0 -bottom-px h-[3px]" }
};

export default function PlateEdgeIcon({ part }) {
    const edges = readPlateEdges(part);
    const activeSides = Object.entries(sides).filter(([side]) => Boolean(edges[PLATE_EDGE_FIELDS[side]]));
    const description = activeSides.length
        ? `Kanten ${activeSides.map(([side, { label }]) => `${label} (${edges[PLATE_EDGE_FIELDS[side]]})`).join(", ")}`
        : "Keine Kanten";

    return (
        <span
            role="img"
            aria-label={description}
            title={description}
            className="relative inline-block size-7 shrink-0 align-middle rounded-[3px] border border-gray-500 bg-gray-950/50"
        >
            {activeSides.map(([side, { position }]) => (
                <span key={side} aria-hidden="true" className={`absolute rounded-full bg-cyan-300 ${position}`} />
            ))}
        </span>
    );
}
