export const isPartListMetadata = part => part?._partListMetadata === true;
export const visiblePartList = parts => (parts ?? []).filter(part => part && !isPartListMetadata(part));

export const isPartGroup = part => {
    if (part?._partListType) return part._partListType === "group";
    const type = String(part?.Plattentyp ?? "").toLowerCase();
    return type === "ko" || type === "group" || type === "manual" || part?.PID === "MANUAL000" || Boolean(part?.Children?.length);
};

export function normalizePartIds(parts, preferred = new Set()) {
    const ids = parts.flatMap(root => [root.PID, ...(root.Children ?? []).map(part => part.PID)]);
    const reserved = new Set(ids.filter(id => id != null && id !== "").map(String));
    const used = new Set();
    let next = 0;
    const normalize = part => {
        let pid = part.PID;
        if (pid == null || pid === "" || used.has(String(pid)) ||
            (preferred.has(String(pid)) && !part._keepPartListPid)) {
            do {
                pid = `M${String(++next).padStart(6, "0")}`;
            } while (reserved.has(pid) || used.has(pid));
        }
        used.add(String(pid));
        const { _keepPartListPid, ...fields } = part;
        return {
            ...fields,
            PID: pid,
            ...(Array.isArray(part.Children) && { Children: part.Children.map(normalize) })
        };
    };
    return parts.map(normalize);
}

function distributeQuantity(entries, quantity) {
    const weights = entries?.map(entry => Number(entry._partListBaseQuantity ?? entry.quantity ?? 1));
    const total = weights?.reduce((sum, weight) => sum + weight, 0);
    if (!total) return entries;

    const exact = weights.map(weight => weight * quantity / total);
    const counts = exact.map(Math.floor);
    const remainder = quantity - counts.reduce((sum, count) => sum + count, 0);
    exact.map((amount, index) => ({ index, fraction: amount - counts[index] }))
        .sort((left, right) => right.fraction - left.fraction)
        .slice(0, remainder).forEach(({ index }) => { counts[index] += 1; });

    return entries.map((entry, index) => ({ ...entry, quantity: counts[index], _partListBaseQuantity: weights[index] }));
}

export function resizePartQuantity(part, quantity) {
    if (Number(part.Anzahl) === quantity) return part;
    const variants = part.CNC?.machiningVariants;
    return {
        ...part,
        Anzahl: quantity,
        ...(part._partInstances && { _partInstances: distributeQuantity(part._partInstances, quantity) }),
        ...(variants && { CNC: { ...part.CNC, machiningVariants: distributeQuantity(variants, quantity) } })
    };
}
