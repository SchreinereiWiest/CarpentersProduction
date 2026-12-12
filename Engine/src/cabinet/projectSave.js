import { buildPartList } from "./partList/buildPartList.js";
import { isPartGroup, isPartListMetadata, normalizePartIds, resizePartQuantity, visiblePartList } from "../shared/part-list.js";

const originFields = ["_sourceSystem", "_sourceId", "_sourcePid", "_generatedId", "_cabinetId", "PID", "Plattentyp", "Objektname"];
const productionFields = ["Objektname", "L", "B", "T", "Anzahl", "MID", "Maserung", "ELID", "ERID", "ETID", "EBID", "Kante", "materialId"];
const legacyGroupFields = [...productionFields, "Notiz", "EdgeMaterialId", "EdgeMaterialId2", "EdgeMaterialSlots"];
const memberIds = part => [...new Set((part?._partInstances ?? []).map(instance => instance.sourceId).filter(Boolean))];
const productionValues = part => Object.fromEntries(productionFields.map(field => [field, String(part[field] ?? "")]));

export const getManualPartOrigin = part => part?._manualOrigin ?? {
    ...Object.fromEntries(originFields.filter(field => part?.[field] != null).map(field => [field, part[field]])),
    ...(part && { values: productionValues(part), memberIds: memberIds(part) })
};

export const hasPartSource = part => Boolean(part && !part._manualAdded &&
    (part._sourceId || part._generatedId || part._cabinetId || part.Source || part._manualOrigin?._generatedId ||
        part._manualOrigin?._cabinetId || part._manualOrigin?._sourceId || (part.PID != null && (!part.manual || part._manualOrigin?.PID != null))));

const originOf = part => ({
    ...getManualPartOrigin(part),
    _sourceId: part._manualOrigin?._sourceId ?? part._sourceId,
    memberIds: part._manualOrigin?.memberIds ?? memberIds(part)
});

function sameSource(generated, origin, parentMatches) {
    if (generated._sourceSystem && origin._sourceSystem && generated._sourceSystem !== origin._sourceSystem) return false;
    if (generated._sourceId && origin._sourceId) return generated._sourceId === origin._sourceId;
    if (generated._generatedId && origin._generatedId) {
        return generated._generatedId === origin._generatedId && generated.Plattentyp === origin.Plattentyp &&
            (!origin._cabinetId || String(generated._cabinetId) === String(origin._cabinetId));
    }
    if (generated._sourceSystem === "cad") return String(generated._sourcePid ?? generated.PID) === String(origin._sourcePid ?? origin.PID);
    return Boolean((parentMatches || (origin._cabinetId && String(origin._cabinetId) === String(generated._cabinetId))) &&
        generated.Plattentyp === origin.Plattentyp && generated.Objektname === origin.Objektname);
}

function findSource(rows, origin, parent) {
    const candidates = rows.filter(row => !row.matched && sameSource(row.part, origin, Boolean(parent && row.parent === parent)));
    if (candidates.length === 1) return candidates[0];
    const inParent = candidates.filter(row => parent && row.parent === parent);
    return inParent.length === 1 ? inParent[0] : undefined;
}

function claimSourceMembers(rows, origin, parent) {
    if (!origin.memberIds?.length) return [];
    const ids = new Set(origin.memberIds);
    const matches = [];
    for (const row of rows) {
        if (row.matched || !row.part._partInstances?.some(instance => ids.has(instance.sourceId))) continue;
        matches.push({
            part: row.part,
            parent: row.parent,
            quantity: row.part._partInstances.reduce((sum, instance) => sum + (ids.has(instance.sourceId) ? Number(instance.quantity) : 0), 0)
        });
        const remaining = row.part._partInstances.filter(instance => !ids.has(instance.sourceId));
        if (!remaining.length) {
            row.deleted = row.matched = true;
            continue;
        }
        const first = remaining[0];
        const variants = row.part.CNC?.machiningVariants?.filter(variant => !ids.has(variant.sourceId));
        row.part = {
            ...row.part,
            _sourceId: first.sourceId,
            _generatedId: first.generatedId,
            _sourcePid: first.sourcePid ?? row.part._sourcePid,
            _cabinetId: first.cabinetId,
            _partInstances: remaining,
            Source: first.source ?? row.part.Source,
            Anzahl: remaining.reduce((sum, instance) => sum + Number(instance.quantity), 0),
            ...(variants?.length && { CNC: { ...row.part.CNC, ...variants[0].cnc, machiningVariants: variants } })
        };
    }
    return matches.sort((a, b) => Number(b.parent === parent) - Number(a.parent === parent));
}

export function deletePartListPosition(list, part, group = false, parent) {
    const deleted = (group ? [part, ...(part.Children ?? [])] : [part])
        .filter(hasPartSource)
        .map(row => ({ group: isPartGroup(row), origin: originOf(row), parentOrigin: group && row !== part ? originOf(part) : parent ? originOf(parent) : undefined }));
    if (!deleted.length) return list;
    const metadata = list.find(isPartListMetadata);
    return [...visiblePartList(list), {
        PID: metadata?.PID ?? "part-list-metadata",
        _partListMetadata: true,
        _partListType: "group",
        Plattentyp: "KO",
        Children: [],
        deleted: [...(metadata?.deleted ?? []), ...deleted]
    }];
}

export function reconcilePartList(generatedData = [], existingData = []) {
    const previous = Array.isArray(existingData) ? existingData : [];
    const metadata = previous.find(isPartListMetadata);
    const roots = visiblePartList(generatedData).map(part => ({ part, children: [], quantity: Number(part.Anzahl) || 1 }));
    const rows = roots.flatMap(root => isPartGroup(root.part)
        ? (root.part.Children ?? []).map(part => ({ part, parent: root }))
        : [root]);
    const groups = roots.filter(root => isPartGroup(root.part));
    const extraRoots = [];
    const conflicts = [];
    const preferred = new Set();

    const keepPid = (part, existing) => {
        if (existing.PID == null || existing.PID === "") return part;
        preferred.add(String(existing.PID));
        return { ...part, PID: existing.PID, _keepPartListPid: true };
    };
    const report = (part, generated) => {
        const baseline = part._manualOrigin?.values ?? productionValues(part);
        const changed = generated && Object.entries(baseline)
            .some(([field, value]) => value !== String(generated[field] ?? ""));
        if (!generated || changed) conflicts.push({ name: part.Objektname || part.PID, missing: !generated });
    };

    for (const deletion of metadata?.deleted ?? []) {
        const parent = deletion.parentOrigin && groups.find(root => sameSource(root.part, deletion.parentOrigin, false));
        if (!deletion.group && claimSourceMembers(rows, deletion.origin, parent).length) continue;
        const row = findSource(deletion.group ? groups : rows, deletion.origin, parent);
        if (row) row.deleted = row.matched = true;
    }

    const parents = new Map();
    const savedGroups = visiblePartList(previous).filter(isPartGroup);
    for (const existing of savedGroups) {
        const row = hasPartSource(existing) && findSource(groups, originOf(existing));
        const manualFields = existing._manualGroupFields ?? (existing.manual ? legacyGroupFields.filter(field => Object.hasOwn(existing, field)) : []);
        if (row) {
            row.matched = true;
            if (existing.manual) report(existing, row.part);
            row.part = keepPid({
                ...row.part,
                ...Object.fromEntries(manualFields.map(field => [field, existing[field]])),
                ...(existing.manual && { manual: true, _manualOrigin: getManualPartOrigin(existing), _manualGroupFields: manualFields })
            }, existing);
            parents.set(existing, row);
        } else {
            const retained = { part: keepPid(existing, existing), children: [], keep: Boolean(existing.manual) };
            parents.set(existing, retained);
            extraRoots.push(retained);
            if (existing.manual && hasPartSource(existing)) report(existing);
        }
    }

    const insert = (part, parent) => {
        if (parent) parent.children.push(part);
        else extraRoots.push({ part });
    };
    // Process locked rows first so an ambiguous legacy generated row cannot claim their source.
    const savedRows = visiblePartList(previous).flatMap(root => isPartGroup(root)
        ? (root.Children ?? []).map(part => ({ part, parent: parents.get(root), lockedGroup: root.manual && !root._manualGroupFields }))
        : [{ part: root }]);
    savedRows.sort((left, right) => Number(Boolean(right.part.manual || right.lockedGroup)) - Number(Boolean(left.part.manual || left.lockedGroup)));
    for (const { part, parent, lockedGroup } of savedRows) {
        const source = hasPartSource(part) ? originOf(part) : null;
        const claimed = source && (part.manual || lockedGroup) ? claimSourceMembers(rows, source, parent) : [];
        if (claimed.length) {
            const [best] = claimed;
            const comparable = { ...best.part, Anzahl: claimed.reduce((sum, match) => sum + match.quantity, 0) };
            report(part, comparable);
            insert(keepPid(part, part), part._manualPlacement ? parent : (best.parent ?? parent));
            continue;
        }
        const row = source && findSource(rows, source, parent);
        if (row) row.matched = true;
        if (!part.manual && !lockedGroup) {
            if (row) row.part = keepPid(row.part, part);
            continue;
        }
        if (hasPartSource(part)) report(part, row?.part);
        if (row) {
            if (part._manualPlacement) {
                row.deleted = true;
                insert(keepPid(part, part), parent);
            } else {
                row.part = keepPid(part, part);
                row.locked = true;
            }
        } else {
            insert(keepPid(part, part), parent);
        }
    }

    for (const { part, parent, deleted, locked } of rows) {
        if (deleted || !parent || parent.deleted) continue;
        const factor = (Number(parent.part.Anzahl) || 1) / parent.quantity;
        const amount = Number(part.Anzahl) * factor;
        if (!locked && factor !== 1 && Number.isSafeInteger(amount) && amount > 0) {
            parent.children.push(resizePartQuantity(part, amount));
        } else {
            parent.children.push(part);
        }
    }
    const orderByPid = new Map(visiblePartList(previous).flatMap(root =>
        [root, ...(root.Children ?? [])]).map((part, index) => [String(part.PID), index]));
    const order = part => part._keepPartListPid ? orderByPid.get(String(part.PID)) ?? Infinity : Infinity;
    const parts = [...roots, ...extraRoots].sort((a, b) => order(a.part) - order(b.part)).flatMap(root => {
        if (root.deleted || (root.keep === false && !root.children.length)) return [];
        return [root.children && isPartGroup(root.part) ? { ...root.part, Children: root.children.sort((a, b) => order(a) - order(b)) } : root.part];
    });
    if (metadata) parts.push(metadata);
    return { parts: normalizePartIds(parts, preferred), conflicts };
}

export const mergeManualPartList = (generated, existing) => reconcilePartList(generated, existing).parts;

export async function prepareProjectPartList({
    cabinets = [],
    materials = [],
    defaultConfig = {},
    existingData = [],
    overwriteManual = false
} = {}) {
    const generated = await buildPartList(cabinets, materials, defaultConfig);
    return overwriteManual ? generated : mergeManualPartList(generated, existingData);
}
