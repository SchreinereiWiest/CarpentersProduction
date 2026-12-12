import prisma from "../../infrastructure/database/prisma.js";
import { fillMaterialShopPrices } from "../purchasing/article-catalog.service.js";

export async function getMaterials(req, res) {

    try {

        const materials =
            await prisma.material.findMany({

                orderBy: {
                    name: "asc"
                }

            });


        res.status(200).json({
            materials
        });


    } catch (error) {

        console.error(
            "Fehler beim Laden der Materialien:",
            error
        );


        res.status(500).json({
            error: "Internal server error"
        });

    }

}


const materialData = body => {
    const {
        materialNumber, name, width, height, minimumStorage, maser, manufacturer, category,
        thickness, pricePerSquareMeter, plateArticleNumber, edgeArticleNumber, edgePricePerMeter,
        edgePurchaseLength, supplierId, edgeSupplierId
    } = body;
    return {
        materialNumber, name, width, height, minimumStorage, maser, manufacturer, category,
        thickness, pricePerSquareMeter, edgePricePerMeter, edgePurchaseLength, supplierId, edgeSupplierId,
        plateArticleNumber: plateArticleNumber === undefined ? undefined : plateArticleNumber?.trim() || null,
        edgeArticleNumber: edgeArticleNumber === undefined ? undefined : edgeArticleNumber?.trim() || null
    };
};

const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const saveMaterial = async (req, res) => {
    const { id } = req.params;
    const { plateArticleNumber, edgeArticleNumber, supplierId, edgeSupplierId } = req.body;
    if ([plateArticleNumber, edgeArticleNumber].some(value =>
        value != null && (typeof value !== "string" || value.trim().length > 120)
    )) {
        return res.status(400).json({ error: "Artikelnummer darf höchstens 120 Zeichen enthalten." });
    }
    const supplierIds = [...new Set([supplierId, edgeSupplierId].filter(value => value != null))];
    if (supplierIds.some(value => typeof value !== "string" || !UUID_PATTERN.test(value))) {
        return res.status(400).json({ error: "Ungültiger Lieferant." });
    }
    try {
        const material = await prisma.$transaction(async transaction => {
            const suppliers = supplierIds.length
                ? await transaction.supplier.findMany({ where: { id: { in: supplierIds } } })
                : [];
            if (suppliers.length !== supplierIds.length) return null;

            const hasShop = req.license?.features.includes("shop");
            const previous = hasShop && id
                ? await transaction.material.findFirst({ where: { id } })
                : null;
            const data = materialData(req.body);
            const saved = id
                ? await transaction.material.update({ where: { id }, data })
                : await transaction.material.create({ data });

            return hasShop ? fillMaterialShopPrices(transaction, saved, previous) : saved;
        });
        if (!material) return res.status(400).json({ error: "Lieferant wurde nicht gefunden." });
        return res.status(id ? 200 : 201).json({ material });
    } catch (error) {
        console.error("Fehler beim Speichern des Materials:", error);
        return res.status(500).json({ error: "Internal server error" });
    }
};

export const createMaterial = saveMaterial;
export const updateMaterial = saveMaterial;

export const updateMaterialQuantity = async (req, res) => {

    try {

        const { id } = req.params;
        const { quantity } = req.body;

        if (quantity < 0) {
            return res.status(400).json({
                error: "Quantity cannot be negative"
            });
        }

        const material = await prisma.material.update({

            where: {
                id: id
            },

            data: {
                quantity: quantity
            }

        });

        res.status(200).json({
            material
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: "Internal server error"
        });

    }

};
