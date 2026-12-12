const hasValue = value => value !== null && value !== undefined && value !== "";

const materialCollator = new Intl.Collator("de-DE", { sensitivity: "base", numeric: true });

export function readMaterialNumber(value) {
    if (typeof value !== "number" && typeof value !== "string") return null;
    if (typeof value === "string" && !value.trim()) return null;
    const number = typeof value === "string" ? Number(value.replace(",", ".")) : value;
    return Number.isFinite(number) ? number : null;
}

export const getMaterialThickness = material => readMaterialNumber(material?.thickness);
export const getMaterialCategory = material => String(material?.category ?? "").trim();
export const getMaterialCategoryKey = material => getMaterialCategory(material).toLocaleLowerCase("de-DE");
export const compareMaterialText = (a, b) => materialCollator.compare(a, b);

export function compareMaterialNumbers(a, b, direction = "asc") {
    if (a === null) return b === null ? 0 : 1;
    if (b === null) return -1;
    return direction === "desc" ? b - a : a - b;
}

export const compareMaterialsByThicknessAndCategory = (a, b) =>
    compareMaterialNumbers(getMaterialThickness(a), getMaterialThickness(b)) ||
    compareMaterialText(getMaterialCategory(a), getMaterialCategory(b));


export function hasEdgeMaterialData(material) {
    const articleNumber = String(material?.edgeArticleNumber ?? "").trim();
    const purchaseLength = material?.edgePurchaseLength;
    const hasCustomPurchaseLength = hasValue(purchaseLength) && Number(purchaseLength) !== 75;

    return material?.kind === "edge" || Boolean(articleNumber) ||
        hasValue(material?.edgePricePerMeter) ||
        hasCustomPurchaseLength;
}


export function getEdgeMaterials(materials = [], selectedIds = []) {
    return materials.filter(material =>
        selectedIds.includes(material.id) || !material.edgeMaterialId && hasEdgeMaterialData(material)
    );
}
