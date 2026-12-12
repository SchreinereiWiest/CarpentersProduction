import { v5 as uuidV5 } from "uuid";

const articleFields = {
    plate: { sku: "plateArticleNumber", supplier: "supplierId", price: "pricePerSquareMeter", unit: "m²" },
    edge: { sku: "edgeArticleNumber", supplier: "edgeSupplierId", price: "edgePricePerMeter", unit: "m" }
};

const STORAGE_ENTRY_NAMESPACE = "8e10fd76-f055-47c2-9d6d-60dd812593b6";

// Keep fetch selections and browser mappings stable until the supplier or SKU changes.
const storageEntryId = (materialId, kind, supplierId, sku) =>
    uuidV5(JSON.stringify([materialId, kind, supplierId, sku]), STORAGE_ENTRY_NAMESPACE);

const hasArticleKind = (material, kind) => kind === "edge"
    ? !material.edgeMaterialId
    : material.kind !== "edge";

export const materialShopEntries = material => Object.entries(articleFields).flatMap(([kind, fields]) => {
    if (!hasArticleKind(material, kind)) return [];
    const sku = material[fields.sku]?.trim();
    const supplierId = material[fields.supplier];
    if (!sku || !supplierId) return [];
    return [{
        id: storageEntryId(material.id, kind, supplierId, sku),
        materialId: material.id,
        kind,
        sku,
        name: material.name,
        supplierId,
        origin: "storage",
        unit: fields.unit,
        netPrice: material[fields.price] == null ? null : Number(material[fields.price])
    }];
});

export const changedMaterialShopEntries = (material, previous) => {
    const entries = materialShopEntries(material);
    if (!previous) return entries;

    const previousIds = new Set(materialShopEntries(previous).map(entry => entry.id));
    return entries.filter(entry => !previousIds.has(entry.id) || (
        entry.kind === "plate"
            ? material.width !== previous.width || material.height !== previous.height
            : material.edgePurchaseLength !== previous.edgePurchaseLength
    ));
};

export const readStorageShopEntries = async transaction => {
    const materials = await transaction.material.findMany({
        where: {
            OR: [
                { supplierId: { not: null }, plateArticleNumber: { not: null } },
                { edgeSupplierId: { not: null }, edgeArticleNumber: { not: null } }
            ]
        },
        select: {
            id: true, name: true, kind: true, edgeMaterialId: true, supplierId: true, edgeSupplierId: true,
            plateArticleNumber: true, edgeArticleNumber: true, pricePerSquareMeter: true, edgePricePerMeter: true
        },
        orderBy: [{ name: "asc" }, { id: "asc" }]
    });
    return materials.flatMap(materialShopEntries);
};

const pieceUnits = new Set(["st", "stk", "stück", "stueck", "pce", "c62"]);
const areaUnits = new Set(["m2", "qm", "mtk"]);
const lengthUnits = new Set(["m", "lfm", "lfdm", "lfdmeter", "meter", "mtr"]);
const rollUnits = new Set(["rol", "roll", "rolle", "rollen"]);

export const storageNetPrice = (material, kind, data) => {
    const rawPrice = data?.netPrice;
    const price = Number(rawPrice);
    if (rawPrice == null || rawPrice === "" || !Number.isFinite(price) || price < 0) {
        throw new Error("Der Lieferant hat keinen Nettopreis geliefert");
    }

    const unit = String(data?.unit || "").normalize("NFKC").toLowerCase().replace(/[.\s]/g, "");
    let quantity;
    if (kind === "plate") {
        if (areaUnits.has(unit)) quantity = 1;
        if (pieceUnits.has(unit)) quantity = material.width * material.height / 1_000_000;
    } else {
        if (lengthUnits.has(unit)) quantity = 1;
        if (pieceUnits.has(unit) || rollUnits.has(unit)) quantity = material.edgePurchaseLength;
    }
    if (!(quantity > 0) || !Number.isFinite(quantity)) {
        throw new Error(`Lieferanteneinheit „${data?.unit || "unbekannt"}“ kann nicht in ${articleFields[kind].unit} umgerechnet werden`);
    }
    const converted = price / quantity;
    if (converted >= 99_999_999.995) throw new Error("Der umgerechnete Nettopreis liegt außerhalb des Preisbereichs");
    return converted.toFixed(2);
};

export const storagePriceUpdate = (material, kind, data) => ({
    [articleFields[kind].price]: storageNetPrice(material, kind, data)
});

export const persistStoragePrice = async (transaction, entry, data) => {
    const material = await transaction.material.findFirst({ where: { id: entry.materialId } });
    const fields = articleFields[entry.kind];
    if (!material || !hasArticleKind(material, entry.kind) || material[fields.sku]?.trim() !== entry.sku || material[fields.supplier] !== entry.supplierId) {
        throw new Error("Der Lagerartikel wurde während des Abrufs geändert");
    }
    const { count } = await transaction.material.updateMany({
        where: { id: material.id, updatedAt: material.updatedAt },
        data: storagePriceUpdate(material, entry.kind, data)
    });
    if (count === 0) throw new Error("Der Lagerartikel wurde während des Abrufs geändert");
    return { materialId: material.id, created: false };
};

export const materialPurchaseData = (material, quantity) => {
    const isEdge = material.kind === "edge";
    const fields = articleFields[isEdge ? "edge" : "plate"];
    const size = isEdge ? material.edgePurchaseLength : material.width * material.height / 1_000_000;
    const price = material[fields.price];
    return {
        listName: "Lagerbedarf",
        name: material.name,
        sku: material[fields.sku] || material.materialNumber,
        category: isEdge ? "Kanten" : "Platten",
        description: isEdge ? `${size} m pro Rolle` : `${material.width} × ${material.height} mm`,
        quantity,
        unit: isEdge ? "Rolle" : "Stk.",
        netPrice: price == null || !(size > 0) ? null : (Number(price) * size).toFixed(2),
        supplierId: material[fields.supplier],
        status: "released"
    };
};
