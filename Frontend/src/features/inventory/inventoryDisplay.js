import { getMetadata, setMetadata } from "../../shared/cache/indexed-db.js";
import {
    compareMaterialNumbers,
    compareMaterialText,
    getMaterialCategory,
    getMaterialCategoryKey,
    getMaterialThickness,
    readMaterialNumber
} from "../../shared/materials/material-utils.js";

export const getStock = material => readMaterialNumber(material.quantity) ?? 0;
const getPrice = material => readMaterialNumber(material.kind === "edge" ? material.edgePricePerMeter : material.pricePerSquareMeter);

export const INVENTORY_SORT_FIELDS = {
    thickness: { label: "Materialstärke", read: getMaterialThickness, direction: "asc" },
    price: { label: "Nettopreis", read: getPrice, direction: "asc" },
    stock: { label: "Lagerbestand", read: getStock, direction: "desc" }
};

export const DEFAULT_INVENTORY_DISPLAY = {
    sort: [{ field: "thickness", direction: "asc" }, { field: "stock", direction: "desc" }],
    showZeroStock: true,
    showEdges: true,
    hiddenThicknesses: [],
    hiddenCategories: []
};

const displayKey = tenantId => tenantId ? `inventory:display:${tenantId}` : "inventory:display";
const deviceSettings = new Map();

export async function loadInventoryDisplay(tenantId) {
    const key = displayKey(tenantId);
    try {
        return { ...DEFAULT_INVENTORY_DISPLAY, ...await getMetadata(key) };
    } catch {
        return deviceSettings.get(key) ?? DEFAULT_INVENTORY_DISPLAY;
    }
}

export async function saveInventoryDisplay(settings, tenantId) {
    const key = displayKey(tenantId);
    deviceSettings.set(key, settings);
    await setMetadata(key, settings).catch(() => {});
}

export const thicknessLabel = thickness => thickness === null ? "Ohne Stärke" : `${thickness} mm`;
const categoryLabel = material => getMaterialCategory(material) || "Ohne Kategorie";
const normalizeText = value => String(value ?? "").trim().toLocaleLowerCase("de-DE");

export function getInventoryFilterOptions(materials) {
    const categories = new Map();
    const thicknesses = new Set();
    for (const material of materials) {
        const key = getMaterialCategoryKey(material);
        if (!categories.has(key)) categories.set(key, categoryLabel(material));
        if (material.kind !== "edge") thicknesses.add(getMaterialThickness(material));
    }

    return {
        categories: [...categories].sort((a, b) => compareMaterialText(a[1], b[1])),
        thicknesses: [...thicknesses].sort((a, b) => compareMaterialNumbers(a, b))
    };
}

export function groupInventoryMaterials(materials, query, settings) {
    const normalizedQuery = normalizeText(query);
    const groups = new Map();
    const hiddenThicknesses = new Set(settings.hiddenThicknesses);
    const hiddenCategories = new Set(settings.hiddenCategories);
    const sortRules = settings.sort.filter(rule => rule.field);
    const compare = (a, b) => {
        for (const { field, direction } of sortRules) {
            const read = INVENTORY_SORT_FIELDS[field].read;
            const order = compareMaterialNumbers(read(a), read(b), direction);
            if (order) return order;
        }
        return compareMaterialText(a.name, b.name);
    };

    for (const material of materials) {
        const category = getMaterialCategoryKey(material);
        const isEdge = material.kind === "edge";
        if (isEdge && settings.showEdges === false) continue;
        if (hiddenCategories.has(category) || !isEdge && hiddenThicknesses.has(getMaterialThickness(material))) continue;
        if (!settings.showZeroStock && getStock(material) === 0) continue;
        if (normalizedQuery && ![
            material.name, material.materialNumber, material.plateArticleNumber,
            material.edgeMaterialId ? null : material.edgeArticleNumber,
            material.manufacturer, material.category, material.thickness
        ].some(value => normalizeText(value).includes(normalizedQuery))) continue;

        const key = isEdge ? "edge" : `plate:${category}`;
        const group = groups.get(key) ?? { key, label: isEdge ? "Kanten" : categoryLabel(material), materials: [] };
        group.materials.push(material);
        groups.set(key, group);
    }

    return [...groups.values()]
        .sort((a, b) => compareMaterialText(a.label, b.label))
        .map(group => ({ ...group, materials: group.materials.sort(compare) }));
}
