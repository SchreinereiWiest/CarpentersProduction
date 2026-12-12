import { deletePartListPosition, getManualPartOrigin, hasPartSource } from "@Engine/cabinet/projectSave.js";
import { isPartGroup, isPartListMetadata, resizePartQuantity, visiblePartList } from "@Engine/shared/part-list.js";
import { createUuid } from "../../../shared/utils/uuid.js";

export function newPart(group) {
    return {
        PID: createUuid(),
        BPID: group ? "Nein" : "",
        Plattentyp: "plate",
        _partListType: "part",
        Objektname: "Neue Platte",
        Anzahl: group?.Anzahl || 1,
        L: 600, B: 400, T: 19,
        MID: "", Maserung: "",
        ELID: "", ERID: "", ETID: "", EBID: "", Kante: ":::",
        Notiz: "", color: group?.color ?? "#64748b", Children: [],
        manual: true, _manualAdded: true
    };
}

export const newGroup = () => ({
    PID: createUuid(), BPID: "", Plattentyp: "KO", _partListType: "group",
    Objektname: "Neue Gruppe", Anzahl: 1, Notiz: "", Children: [], manual: true, _manualAdded: true,
    color: "#64748b"
});

export const protectPart = part => ({ ...part, manual: true, _manualOrigin: getManualPartOrigin(part) });

export function saveGroup(group, changes) {
    const fields = Object.keys(changes).filter(field => field === "Anzahl"
        ? changes.Anzahl !== Number(group.Anzahl) : changes[field] !== (group[field] ?? ""));
    if (!fields.length) return group;
    const factor = changes.Anzahl / (Number(group.Anzahl) || 1);
    const children = factor === 1 ? group.Children : (group.Children ?? []).map(part => {
        const quantity = Number(part.Anzahl) * factor;
        if (!Number.isSafeInteger(quantity) || quantity <= 0) {
            throw new Error("Die neue Gruppenanzahl ergibt keine ganzen Bauteilmengen. Passe zuerst die Mengen der Bauteile an.");
        }
        return resizePartQuantity(protectPart(part), quantity);
    });
    return {
        ...protectPart(group), ...changes, Children: children,
        ...(group._manualGroupFields || !group.manual || group._manualAdded
            ? { _manualGroupFields: [...new Set([...(group._manualGroupFields ?? []), ...fields])] }
            : {})
    };
}

export const updatePosition = (list, parent, part, replacement) => {
    const replace = rows => rows.flatMap(row => row.PID === part.PID ? (replacement ? [replacement] : []) : [row]);
    return parent ? list.map(root => root.PID === parent.PID
        ? { ...root, Children: replace(root.Children ?? []) } : root) : replace(list);
};

export const addPosition = (list, parent, part) => parent
    ? list.map(root => root.PID === parent.PID ? { ...root, Children: [...(root.Children ?? []), part] } : root)
    : [...visiblePartList(list), part, ...list.filter(isPartListMetadata)];

export const removePosition = (list, parent, part) =>
    deletePartListPosition(updatePosition(list, parent, part, null), part, isPartGroup(part), parent);

export function duplicatePart(part, parent) {
    const copy = { ...part };
    for (const field of [
        "_sourcePid", "_sourceId", "_sourceSystem", "_generatedId", "_cabinetId", "_manualOrigin", "_manualPlacement",
        "_assemblyType", "_partInstances", "Source", "source", "cabinetName", "cabinetPID", "Herkunftsobjekt"
    ]) delete copy[field];
    const pid = createUuid();
    const variants = copy.CNC?.machiningVariants;
    const machiningVariants = variants?.map(variant => ({
        ...variant, partId: pid, partKey: `pid:${pid}`, cabinetId: null, generatedId: null, sourceId: null
    }));
    return {
        ...copy, PID: pid, BPID: parent ? part.BPID || "Nein" : "", Children: [],
        Objektname: `${part.Objektname || "Bauteil"} (Kopie)`,
        ...(variants && { CNC: { ...copy.CNC, machiningVariants } }),
        manual: true, _manualAdded: true, _manualOrigin: {}
    };
}

export function movePosition(list, from, to, part) {
    const moved = {
        ...protectPart(part), BPID: to ? part.BPID || "Nein" : "",
        ...(hasPartSource(part) && { _manualPlacement: true })
    };
    return addPosition(updatePosition(list, from, part, null), to, moved);
}

export function reorderPosition(list, parent, part, offset) {
    const siblings = parent?.Children ?? visiblePartList(list);
    const index = siblings.findIndex(item => item.PID === part.PID);
    if (!siblings[index + offset]) return list;
    const next = [...siblings];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    return parent ? updatePosition(list, null, parent, { ...parent, Children: next }) : [...next, ...list.filter(isPartListMetadata)];
}
