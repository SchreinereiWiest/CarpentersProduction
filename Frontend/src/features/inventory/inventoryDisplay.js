import {
    compareMaterialNumbers,
    compareMaterialText,
    getMaterialCategory,
    getMaterialCategoryKey,
    getMaterialThickness,
    readMaterialNumber
} from "../../shared/materials/material-utils.js";

export const getStock = material => readMaterialNumber(material.quantity) ?? 0;
const getPrice = material => readMaterialNumber(material.pricePerSquareMeter);

export const INVENTORY_SORT_FIELDS = {
    thickness: { label: "Materialstärke", read: getMaterialThickness, direction: "asc" },
    price: { label: "Preis pro m²", read: getPrice, direction: "asc" },
    stock: { label: "Lagerbestand", read: getStock, direction: "desc" }
};

export const DEFAULT_INVENTORY_DISPLAY = {
    sort: [{ field: "thickness", direction: "asc" }, { field: "stock", direction: "desc" }],
    showZeroStock: true,
    hiddenThicknesses: [],
    hiddenCategories: []
};

export const thicknessLabel = thickness => thickness === null ? "Ohne Stärke" : `${thickness} mm`;
const categoryLabel = material => getMaterialCategory(material) || "Ohne Kategorie";
const normalizeText = value => String(value ?? "").trim().toLocaleLowerCase("de-DE");

export function getInventoryFilterOptions(materials) {
    const categories = new Map();
    const thicknesses = new Set();
    for (const material of materials) {
        const key = getMaterialCategoryKey(material);
        if (!categories.has(key)) categories.set(key, categoryLabel(material));
        thicknesses.add(getMaterialThickness(material));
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
        if (hiddenCategories.has(category) || hiddenThicknesses.has(getMaterialThickness(material))) continue;
        if (!settings.showZeroStock && getStock(material) === 0) continue;
        if (normalizedQuery && ![
            material.name, material.materialNumber, material.plateArticleNumber, material.edgeArticleNumber,
            material.manufacturer, material.category, material.thickness
        ].some(value => normalizeText(value).includes(normalizedQuery))) continue;

        const group = groups.get(category) ?? { key: category, label: categoryLabel(material), materials: [] };
        group.materials.push(material);
        groups.set(category, group);
    }

    return [...groups.values()]
        .sort((a, b) => compareMaterialText(a.label, b.label))
        .map(group => ({ ...group, materials: group.materials.sort(compare) }));
}
