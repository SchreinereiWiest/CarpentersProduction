import prisma from "../../infrastructure/database/prisma.js";
import { fillMaterialShopPrices } from "../purchasing/article-catalog.service.js";
import { includeMaterialEdge, readMaterialCatalog, withEdgePurchaseData } from "./material-catalog.js";
import { materialPurchaseData } from "./storage-shop.js";

const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function getMaterials(_req, res) {
    try {
        res.json({ materials: await readMaterialCatalog(prisma) });
    } catch (error) {
        console.error("Fehler beim Laden der Materialien:", error);
        res.status(500).json({ error: "Internal server error" });
    }
}

const optionalText = value => value == null ? value : value.trim() || null;

const materialData = (body, kind) => {
    const {
        materialNumber, name, width, height, minimumStorage, maser, manufacturer, category,
        thickness, pricePerSquareMeter, plateArticleNumber, edgeArticleNumber, edgePricePerMeter,
        edgePurchaseLength, supplierId, edgeSupplierId
    } = body;
    const common = { kind, materialNumber: optionalText(materialNumber), name, minimumStorage, manufacturer, category };
    const edgeFields = { edgeArticleNumber: optionalText(edgeArticleNumber), edgePricePerMeter, edgePurchaseLength, edgeSupplierId };
    return kind === "edge"
        ? { ...common, ...edgeFields, width: 0, height: 0 }
        : {
            ...common, ...edgeFields, width, height, maser, thickness, pricePerSquareMeter,
            plateArticleNumber: optionalText(plateArticleNumber), supplierId
        };
};

class MaterialRequestError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

const saveMaterial = async (req, res) => {
    const { id } = req.params;
    const body = req.body ?? {};
    const { edge } = body;
    try {
        if (edge != null && (typeof edge !== "object" || Array.isArray(edge))) {
            throw new MaterialRequestError("Ungültige Kantendaten.");
        }
        const inputs = edge ? [body, edge] : [body];
        for (const input of inputs) {
            if ([input.plateArticleNumber, input.edgeArticleNumber].some(value =>
                value != null && (typeof value !== "string" || value.trim().length > 120)
            )) {
                throw new MaterialRequestError("Artikelnummer darf höchstens 120 Zeichen enthalten.");
            }
            if (input.materialNumber != null && typeof input.materialNumber !== "string") {
                throw new MaterialRequestError("Ungültige Materialnummer.");
            }
        }
        const supplierIds = [...new Set(inputs.flatMap(input => [input.supplierId, input.edgeSupplierId])
            .filter(value => value != null))];
        if (supplierIds.some(value => typeof value !== "string" || !UUID_PATTERN.test(value))) {
            throw new MaterialRequestError("Ungültiger Lieferant.");
        }

        const result = await prisma.$transaction(async transaction => {
            const previous = id ? await transaction.material.findFirst({ where: { id } }) : null;
            if (id && !previous) throw new MaterialRequestError("Material wurde nicht gefunden.", 404);
            const kind = body.kind ?? previous?.kind ?? "plate";
            if (!["plate", "edge"].includes(kind) || previous && previous.kind !== kind || kind === "edge" && edge) {
                throw new MaterialRequestError("Ungültige Materialart.");
            }
            if (edge && previous?.edgeMaterialId) {
                throw new MaterialRequestError("Der Platte ist bereits eine Kante zugeordnet.", 409);
            }
            if (supplierIds.length && await transaction.supplier.count({ where: { id: { in: supplierIds } } }) !== supplierIds.length) {
                throw new MaterialRequestError("Lieferant wurde nicht gefunden.");
            }

            const edgeInput = kind === "edge" ? body : edge;
            if (edgeInput) {
                const number = edgeInput.materialNumber === undefined ? previous?.materialNumber : edgeInput.materialNumber;
                if (!number?.trim()) throw new MaterialRequestError("Für Kanten ist eine Materialnummer erforderlich.");
                const length = edgeInput.edgePurchaseLength ?? (kind === "edge" ? previous?.edgePurchaseLength : null) ?? 75;
                if (!Number.isFinite(length) || length <= 0 || edgeInput.edgePurchaseLength === null) {
                    throw new MaterialRequestError("Die Rollenlänge muss größer als null sein.");
                }
            }

            const hasShop = req.license?.features?.includes("shop");
            const fillPrices = (material, previousMaterial) => hasShop
                ? fillMaterialShopPrices(transaction, material, previousMaterial)
                : material;
            const linkedEdge = edge
                ? await fillPrices(await transaction.material.create({ data: materialData(edge, "edge") }))
                : null;
            const data = materialData(body, kind);
            if (linkedEdge) data.edgeMaterialId = linkedEdge.id;

            const saved = id
                ? await transaction.material.update({ where: { id, ...(linkedEdge && { edgeMaterialId: null }) }, data })
                : await transaction.material.create({ data });
            const priced = await fillPrices(saved, previous);
            const material = priced.edgeMaterialId
                ? await transaction.material.findFirst({ where: { id: priced.id }, include: includeMaterialEdge })
                : priced;
            return { material: withEdgePurchaseData(material), ...(linkedEdge && { linkedEdge }) };
        });
        res.status(id ? 200 : 201).json(result);
    } catch (error) {
        if (error instanceof MaterialRequestError) return res.status(error.status).json({ error: error.message });
        if (error.code === "P2002") return res.status(409).json({ error: "Diese Kanten-Materialnummer ist bereits vergeben." });
        if (error.code === "P2025") return res.status(409).json({ error: "Das Material wurde zwischenzeitlich geändert." });
        console.error("Fehler beim Speichern des Materials:", error);
        res.status(500).json({ error: "Internal server error" });
    }
};

export const createMaterial = saveMaterial;
export const updateMaterial = saveMaterial;

export const deleteMaterial = async (req, res) => {
    const { id } = req.params;
    if (!UUID_PATTERN.test(id)) return res.status(400).json({ error: "Ungültige Material-ID." });

    try {
        const updatedPlates = await prisma.$transaction(async transaction => {
            const plates = await transaction.material.updateManyAndReturn({
                where: { edgeMaterialId: id },
                data: {
                    edgeMaterialId: null,
                    edgeArticleNumber: null,
                    edgePricePerMeter: null,
                    edgePurchaseLength: 75,
                    edgeSupplierId: null
                }
            });
            await transaction.material.delete({ where: { id }, select: { id: true } });
            return plates;
        });
        res.json({ id, updatedPlates });
    } catch (error) {
        if (error.code === "P2025") return res.status(404).json({ error: "Material wurde nicht gefunden." });
        if (error.code === "P2003") return res.status(409).json({ error: "Das Material ist verknüpft. Lade das Lager neu und versuche es erneut." });
        console.error("Fehler beim Löschen des Materials:", error);
        res.status(500).json({ error: "Material konnte nicht gelöscht werden." });
    }
};

export const updateMaterialQuantity = async (req, res) => {
    try {
        const { id } = req.params;
        const { quantity } = req.body;
        if (quantity < 0) return res.status(400).json({ error: "Quantity cannot be negative" });
        const material = await prisma.material.update({ where: { id }, data: { quantity } });
        res.json({ material });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Internal server error" });
    }
};

export const releaseMaterial = async (req, res) => {
    const { id } = req.params;
    const { quantity } = req.body ?? {};
    if (!UUID_PATTERN.test(id) || !Number.isInteger(quantity) || quantity <= 0 || quantity > 999_999_999) {
        return res.status(400).json({ error: "Gib eine gültige Bestellmenge als ganze Zahl ein." });
    }

    try {
        const item = await prisma.$transaction(async transaction => {
            const material = await transaction.material.findFirst({ where: { id } });
            if (!material) throw new MaterialRequestError("Material wurde nicht gefunden.", 404);
            const data = materialPurchaseData(material, quantity);
            if (Number(data.netPrice) >= 10_000_000_000) {
                throw new MaterialRequestError("Der Nettopreis pro Bestelleinheit ist zu hoch.");
            }
            const supplier = data.supplierId
                ? await transaction.supplier.findFirst({ where: { id: data.supplierId }, select: { id: true, name: true } })
                : null;
            return transaction.nonProjectPurchase.create({
                data: { ...data, supplierId: supplier?.id ?? null, supplierName: supplier?.name ?? null }
            });
        });
        res.status(201).json({ id: item.id });
    } catch (error) {
        if (error instanceof MaterialRequestError) return res.status(error.status).json({ error: error.message });
        console.error("Lagerartikel konnte nicht freigegeben werden:", error);
        res.status(500).json({ error: "Lagerartikel konnte nicht freigegeben werden." });
    }
};
