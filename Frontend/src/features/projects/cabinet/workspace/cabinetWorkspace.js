import { createId } from "@Engine/shared/id.js";
import { createAvailableSection } from "@Engine/cabinet/cabinet.js";
import { getMiddleWallCenter } from "@Engine/cabinet/geometry/middleWall.js";
import { reconcileLockedMiddleWalls } from "@Engine/cabinet/sektions/interior/reconcileLockedMiddleWalls.js";
import { evaluateMeasurementExpression } from "../measurementExpressions.js";

export const DEFAULT_PAGE_ID = "cabinet-page-1";
export const DEFAULT_CABINET_GAP = 0;

const numberOr = (value, fallback = 0) => {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
};

export const ensureCabinetSections = cabinet => {
    if (!cabinet) return cabinet;
    if (Array.isArray(cabinet.sections) && cabinet.sections.length > 0) return cabinet;

    const initialSection = createAvailableSection(cabinet);
    return {
        ...cabinet,
        sections: initialSection ? [initialSection] : [],
        sectionLayout: cabinet.sectionLayout ?? {
            source: "split",
            spec: "1",
            direction: "vertical",
            gap: 0
        }
    };
};

export const createEmptyWorkspace = () => ({
    version: 2,
    activePageId: DEFAULT_PAGE_ID,
    pages: [{ id: DEFAULT_PAGE_ID, name: "Seite 1" }],
    placements: {},
    guides: {
        [DEFAULT_PAGE_ID]: { front: [], interior: [], dual: [] }
    }
});

export const normalizeWorkspace = (workspace, cabinets) => {
    const source = workspace && typeof workspace === "object"
        ? workspace
        : createEmptyWorkspace();
    const validPages = Array.isArray(source.pages)
        ? source.pages
            .filter(page => page?.id != null && page.id !== "")
            .map((page, index) => ({
                id: String(page.id),
                name: String(page.name || `Seite ${index + 1}`)
            }))
        : [];
    const pages = validPages.length > 0 ? validPages : createEmptyWorkspace().pages;
    const pageIds = new Set(pages.map(page => page.id));
    const fallbackPageId = pages[0].id;
    const placements = {};
    let nextX = 0;

    const placedCabinets = cabinets ?? Object.keys(source.placements ?? {}).map(id => ({ id }));
    placedCabinets.forEach(cabinet => {
        const current = source.placements?.[cabinet.id];
        const storedPageId = String(current?.pageId ?? "");
        const pageId = pageIds.has(storedPageId) ? storedPageId : fallbackPageId;
        placements[cabinet.id] = {
            pageId,
            x: numberOr(current?.x, nextX),
            y: numberOr(current?.y, 0),
            groupId: null,
            positionExpressions: current?.groupId
                ? { x: String(numberOr(current?.x, nextX)), y: String(numberOr(current?.y, 0)) }
                : current?.positionExpressions && typeof current.positionExpressions === "object"
                ? current.positionExpressions
                : undefined
        };
        if (!current) nextX += numberOr(cabinet.width, 600) + DEFAULT_CABINET_GAP;
    });

    const isLegacyTopOrigin = numberOr(source.version, 1) < 2;
    Object.values(placements).forEach(placement => {
        if (isLegacyTopOrigin) placement.y = -placement.y;
    });

    const guides = Object.fromEntries(pages.map(page => {
        const pageGuides = source.guides?.[page.id] ?? {};
        return [page.id, {
            front: Array.isArray(pageGuides.front) ? pageGuides.front : [],
            interior: Array.isArray(pageGuides.interior) ? pageGuides.interior : [],
            dual: Array.isArray(pageGuides.dual) ? pageGuides.dual : []
        }];
    }));

    const activePageId = String(source.activePageId ?? "");
    return {
        version: 2,
        activePageId: pageIds.has(activePageId) ? activePageId : fallbackPageId,
        pages,
        placements,
        guides
    };
};

export const getCabinetsOnPage = (cabinets, workspace, pageId = workspace?.activePageId) =>
    cabinets.filter(cabinet => workspace?.placements?.[cabinet.id]?.pageId === pageId);

export const moveCabinetsToPage = (workspace, cabinetIds, pageId, measurementVariables = []) => {
    if (!workspace.pages.some(page => page.id === pageId)) return workspace;
    const ids = new Set(cabinetIds.map(String));
    const variables = getWorkspaceVariables(workspace, pageId, measurementVariables);
    let moved = false;
    const placements = Object.fromEntries(Object.entries(workspace.placements).map(([id, placement]) => {
        if (!ids.has(id) || placement.pageId === pageId) return [id, placement];
        moved = true;
        const next = { ...placement, pageId };
        // Older projects can have the same variable name on several pages.
        for (const axis of ["x", "y"]) {
            const expression = placement.positionExpressions?.[axis];
            if (!expression) continue;
            const result = evaluateMeasurementExpression(expression, variables);
            if (result.valid && result.value !== placement[axis]) {
                next.positionExpressions = { ...next.positionExpressions, [axis]: String(placement[axis]) };
            }
        }
        return [id, next];
    }));
    return moved ? { ...workspace, activePageId: pageId, placements } : workspace;
};

export const movePlacementSelection = ({
    workspace,
    activeCabinetId,
    selectedCabinetIds = [],
    axis,
    expression,
    value
}) => {
    const active = workspace?.placements?.[activeCabinetId];
    if (!active || !["x", "y"].includes(axis)) return workspace;
    const activeCoordinate = numberOr(active[axis]);
    const hasValue = Number.isFinite(Number(value));
    const delta = hasValue ? Number(value) - activeCoordinate : 0;
    const targetIds = new Set([
        activeCabinetId,
        ...selectedCabinetIds.filter(id => workspace.placements?.[id]?.pageId === active.pageId)
    ]);
    const placements = { ...workspace.placements };

    targetIds.forEach(id => {
        const placement = placements[id];
        if (!placement) return;
        const nextCoordinate = hasValue ? numberOr(placement[axis]) + delta : numberOr(placement[axis]);
        const positionExpressions = {
            ...(placement.positionExpressions ?? {})
        };
        if (id === activeCabinetId) positionExpressions[axis] = expression;
        else if (hasValue) positionExpressions[axis] = String(nextCoordinate);
        placements[id] = {
            ...placement,
            groupId: null,
            ...(hasValue ? { [axis]: nextCoordinate } : {}),
            positionExpressions
        };
    });

    return { ...workspace, placements };
};

export const resolveWorkspacePlacementExpressions = (workspace, variables = []) => {
    if (!workspace?.placements) return workspace;
    let changed = false;
    const placements = { ...workspace.placements };
    const variablesByPage = new Map(Object.keys(workspace.guides ?? {}).map(pageId => [
        pageId, getWorkspaceVariables(workspace, pageId, variables)
    ]));

    Object.keys(placements).forEach(cabinetId => {
        const reference = placements[cabinetId];
        const availableVariables = variablesByPage.get(reference.pageId) ?? variables;
        const expressions = reference?.positionExpressions ?? {};
        const resolved = {};
        ["x", "y"].forEach(axis => {
            if (!String(expressions[axis] ?? "").trim()) return;
            const result = evaluateMeasurementExpression(expressions[axis], availableVariables);
            if (result.valid) resolved[axis] = result.value;
        });
        const x = Object.hasOwn(resolved, "x") ? resolved.x : numberOr(reference.x);
        const y = Object.hasOwn(resolved, "y") ? resolved.y : numberOr(reference.y);
        if (x === numberOr(reference.x) && y === numberOr(reference.y)) return;
        placements[cabinetId] = { ...reference, x, y };
        changed = true;
    });

    return changed ? { ...workspace, placements } : workspace;
};

export const getPageGuides = (workspace, pageId) =>
    ["front", "interior", "dual"].flatMap(layer => workspace?.guides?.[pageId]?.[layer] ?? []);

const guideName = name => String(name).toLocaleUpperCase("de-DE");

const getGuidesByName = (workspace, pageId) => {
    const byName = new Map();
    for (const id of Object.keys(workspace?.guides ?? {})) {
        for (const guide of getPageGuides(workspace, id)) {
            const name = guideName(guide.name);
            if (!byName.has(name)) byName.set(name, guide);
        }
    }
    for (const guide of getPageGuides(workspace, pageId)) {
        byName.set(guideName(guide.name), guide);
    }
    return byName;
};

export const getGuideVariables = (workspace, pageId = workspace?.activePageId) =>
    [...getGuidesByName(workspace, pageId).values()].map(guide => ({
        name: guide.name,
        value: Math.round(numberOr(guide.position) * 1000) / 1000,
        unit: "mm",
        label: `${guide.layer === "front" ? "Frontlinie" : guide.layer === "interior" ? "Innenraumlinie" : "Dual-Linie"}: ${guide.name}`,
        status: "guide"
    }));

export const getWorkspaceVariables = (workspace, pageId, measurementVariables = []) =>
    [...new Map([...measurementVariables, ...getGuideVariables(workspace, pageId)]
        .filter(variable => variable?.name)
        .map(variable => [guideName(variable.name), variable])).values()];

export const resolveWorkspaceGuideExpressions = (workspace, externalVariables = []) => {
    if (!workspace?.guides) return workspace;
    const pageIds = Object.keys(workspace.guides);
    const guidesByPage = new Map(pageIds.map(pageId => [pageId, getGuidesByName(workspace, pageId)]));
    const pageByGuide = new Map(pageIds.flatMap(pageId => getPageGuides(workspace, pageId).map(guide => [guide, pageId])));
    const resolved = new Map();
    const cyclic = new Set();

    const resolve = (guide, path = []) => {
        if (guide.locked) return guide.position;
        if (resolved.has(guide)) return resolved.get(guide);
        const cycleIndex = path.indexOf(guide);
        if (cycleIndex >= 0) {
            path.slice(cycleIndex).forEach(item => cyclic.add(item));
            return guide.position;
        }

        const expression = String(guide.expression ?? "");
        const identifiers = new Set(expression.match(/[\p{L}_][\p{L}\p{N}_]*/gu) ?? []);
        const byName = guidesByPage.get(pageByGuide.get(guide));
        const variables = [...externalVariables];
        for (const name of identifiers) {
            const dependency = byName.get(guideName(name));
            if (dependency) {
                variables.push({ name, value: resolve(dependency, [...path, guide]) });
            }
        }

        const result = evaluateMeasurementExpression(expression, variables);
        const position = result.valid && !cyclic.has(guide) ? result.value : guide.position;
        resolved.set(guide, position);
        return position;
    };

    let changed = false;
    const guides = Object.fromEntries(Object.entries(workspace.guides).map(([pageId, pageGuides]) => [
        pageId,
        Object.fromEntries(Object.entries(pageGuides).map(([layer, entries]) => [layer, entries.map(guide => {
            const position = resolve(guide);
            if (Object.is(position, guide.position)) return guide;
            changed = true;
            return { ...guide, position };
        })]))
    ]));
    return changed ? { ...workspace, guides } : workspace;
};

const childrenOf = item => Array.isArray(item?.children) ? item.children : [];

const updateTree = (items, id, updater) => items.map(item => {
    if (item.id === id) return updater(item);
    const children = childrenOf(item);
    return children.length ? { ...item, children: updateTree(children, id, updater) } : item;
});

const leafItems = items => items.flatMap(item => {
    const children = childrenOf(item);
    return children.length ? leafItems(children) : [item];
});

const splitFrontAtGuide = ({ cabinet, guide, placement }) => {
    const orientation = guide.orientation === "vertical" ? "vertical" : "horizontal";
    const coordinate = orientation === "horizontal"
        ? numberOr(cabinet.height) + numberOr(placement?.y) - numberOr(guide.position)
        : numberOr(guide.position) - numberOr(placement?.x);
    const gap = Math.max(0, numberOr(cabinet.frontGap, 3));
    const currentFronts = Array.isArray(cabinet.fronts) && cabinet.fronts.length > 0
        ? cabinet.fronts
        : [{
            id: createId(),
            type: "front",
            name: "Front 1",
            materialId: cabinet.frontMaterialId,
            x: numberOr(cabinet.frontGapLeft),
            y: numberOr(cabinet.frontGapTop),
            width: Math.max(0, numberOr(cabinet.width) - numberOr(cabinet.frontGapLeft) - numberOr(cabinet.frontGapRight)),
            height: Math.max(0, numberOr(cabinet.height) - numberOr(cabinet.frontGapTop) - numberOr(cabinet.frontGapBottom)),
            children: []
        }];
    const leaf = leafItems(currentFronts).find(front => {
        const start = orientation === "horizontal" ? numberOr(front.y) : numberOr(front.x);
        const size = orientation === "horizontal" ? numberOr(front.height) : numberOr(front.width);
        return coordinate > start + gap / 2 && coordinate < start + size - gap / 2;
    });
    if (!leaf) return cabinet;

    const start = orientation === "horizontal" ? numberOr(leaf.y) : numberOr(leaf.x);
    const totalSize = orientation === "horizontal" ? numberOr(leaf.height) : numberOr(leaf.width);
    const firstSize = coordinate - start - gap / 2;
    const secondSize = totalSize - firstSize - gap;
    if (firstSize <= 0 || secondSize <= 0) return cabinet;

    const direction = orientation === "horizontal" ? "vertical" : "horizontal";
    const makeChild = (index, position, size) => ({
        ...leaf,
        id: createId(),
        parentId: leaf.id,
        name: `${leaf.name || "Front"}.${index + 1}`,
        x: direction === "vertical" ? leaf.x : numberOr(leaf.x) + position,
        y: direction === "vertical" ? numberOr(leaf.y) + position : leaf.y,
        width: direction === "vertical" ? leaf.width : size,
        height: direction === "vertical" ? size : leaf.height,
        gapTop: direction === "vertical" && index > 0 ? gap : 0,
        gapBottom: direction === "vertical" && index === 0 ? gap : 0,
        gapLeft: direction === "horizontal" && index > 0 ? gap : 0,
        gapRight: direction === "horizontal" && index === 0 ? gap : 0,
        children: []
    });
    const children = [
        makeChild(0, 0, firstSize),
        makeChild(1, firstSize + gap, secondSize)
    ];

    return {
        ...cabinet,
        fronts: updateTree(currentFronts, leaf.id, front => ({
            ...front,
            guideId: guide.id,
            splitDirection: direction,
            splitSpec: `${firstSize}mm:${secondSize}mm`,
            children
        }))
    };
};

const addInteriorWallAtGuide = ({ cabinet, guide, placement }) => {
    const orientation = guide.orientation === "vertical" ? "vertical" : "horizontal";
    const coordinate = orientation === "horizontal"
        ? numberOr(cabinet.height) + numberOr(placement?.y) - numberOr(guide.position)
        : numberOr(guide.position) - numberOr(placement?.x);
    const sections = Array.isArray(cabinet.sections) ? cabinet.sections : [];
    const targets = leafItems(sections).filter(section => {
        const start = orientation === "horizontal" ? numberOr(section.y) : numberOr(section.x);
        const size = orientation === "horizontal" ? numberOr(section.height) : numberOr(section.width);
        return coordinate >= start && coordinate <= start + size;
    });
    if (targets.length === 0) return cabinet;

    const nextSections = targets.reduce((result, section) => updateTree(result, section.id, current => {
        const functions = Array.isArray(current.functionConfig) ? current.functionConfig : [];
        const duplicate = functions.some(func => func.type === "middleWall" &&
            (func.orientation ?? "horizontal") === orientation &&
            Math.abs(getMiddleWallCenter({ wall: func, section: current, cabinet }) - coordinate) < 0.5);
        if (duplicate) return current;
        return {
            ...current,
            functionConfig: [...functions, {
                id: createId(),
                type: "middleWall",
                orientation,
                positionReference: orientation === "horizontal" ? "cabinetTop" : "cabinetLeft",
                positionOffset: coordinate,
                absoluteOffset: coordinate,
                guideId: guide.id
            }]
        };
    }), sections);

    return { ...cabinet, sections: nextSections };
};

export const applyGuideToCabinet = ({ cabinet, guide, placement }) => {
    if (!cabinet || !guide) return cabinet;
    if (guide.layer === "dual") {
        return addInteriorWallAtGuide({
            cabinet: splitFrontAtGuide({ cabinet, guide, placement }),
            guide,
            placement
        });
    }
    return guide.layer === "front"
        ? splitFrontAtGuide({ cabinet, guide, placement })
        : addInteriorWallAtGuide({ cabinet, guide, placement });
};

export const syncCabinetToGuides = ({ cabinet, placement, guides = [] }) => {
    const guidesById = new Map(guides.map(guide => [guide.id, guide]));
    let sectionsChanged = false;
    let frontsChanged = false;

    const syncSections = sections => sections.map(section => {
        let sectionChanged = false;
        const functionConfig = (section.functionConfig ?? []).map(func => {
            const guide = guidesById.get(func.guideId);
            if (!guide || func.type !== "middleWall") return func;
            const orientation = guide.orientation === "vertical" ? "vertical" : "horizontal";
            const coordinate = orientation === "horizontal"
                ? numberOr(cabinet.height) + numberOr(placement?.y) - numberOr(guide.position)
                : numberOr(guide.position) - numberOr(placement?.x);
            if (func.orientation === orientation && numberOr(func.positionOffset) === coordinate) return func;
            sectionChanged = true;
            return {
                ...func,
                orientation,
                positionReference: orientation === "horizontal" ? "cabinetTop" : "cabinetLeft",
                positionOffset: coordinate,
                absoluteOffset: coordinate
            };
        });
        const previousChildren = section.children ?? [];
        const children = syncSections(previousChildren);
        const childrenChanged = children.some((child, index) => child !== previousChildren[index]);
        if (!sectionChanged && !childrenChanged) return section;
        sectionsChanged = true;
        return { ...section, functionConfig, children };
    });

    const syncFronts = fronts => fronts.map(front => {
        let next = front;
        const guide = guidesById.get(front.guideId);
        const children = front.children ?? [];
        if (guide && children.length === 2) {
            const horizontal = guide.orientation === "horizontal";
            const coordinate = horizontal
                ? numberOr(cabinet.height) + numberOr(placement?.y) - numberOr(guide.position)
                : numberOr(guide.position) - numberOr(placement?.x);
            const start = horizontal ? numberOr(front.y) : numberOr(front.x);
            const total = horizontal ? numberOr(front.height) : numberOr(front.width);
            const gap = Math.max(0, numberOr(cabinet.frontGap, 3));
            const firstSize = coordinate - start - gap / 2;
            const secondSize = total - firstSize - gap;
            if (firstSize > 0 && secondSize > 0) {
                const direction = horizontal ? "vertical" : "horizontal";
                const updatedChildren = children.map((child, index) => ({
                    ...child,
                    x: direction === "vertical" ? front.x : numberOr(front.x) + (index === 0 ? 0 : firstSize + gap),
                    y: direction === "vertical" ? numberOr(front.y) + (index === 0 ? 0 : firstSize + gap) : front.y,
                    width: direction === "vertical" ? front.width : (index === 0 ? firstSize : secondSize),
                    height: direction === "vertical" ? (index === 0 ? firstSize : secondSize) : front.height
                }));
                const geometryChanged = updatedChildren.some((child, index) =>
                    child.x !== children[index].x || child.y !== children[index].y ||
                    child.width !== children[index].width || child.height !== children[index].height
                );
                if (geometryChanged) {
                    next = { ...front, children: updatedChildren };
                    frontsChanged = true;
                }
            }
        }
        const previousChildren = next.children ?? [];
        const syncedChildren = syncFronts(previousChildren);
        if (syncedChildren.some((child, index) => child !== previousChildren[index])) {
            next = { ...next, children: syncedChildren };
            frontsChanged = true;
        }
        return next;
    });

    const sections = syncSections(cabinet.sections ?? []);
    const fronts = syncFronts(cabinet.fronts ?? []);
    const synced = sectionsChanged || frontsChanged ? { ...cabinet, sections, fronts } : cabinet;
    const reconciled = reconcileLockedMiddleWalls(synced);
    return JSON.stringify(reconciled) === JSON.stringify(cabinet) ? cabinet : reconciled;
};

