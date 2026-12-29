import { runShopDataFetch } from "../../../../Engine/src/procurement/shop-data-fetch.js";
import prisma from "../../infrastructure/database/prisma.js";
import {
    changedMaterialShopEntries, persistStoragePrice, readStorageShopEntries, storagePriceUpdate
} from "../inventory/storage-shop.js";
import { isWuerthSupplier } from "./datanorm/datanorm-sku.js";
import { shopFetchPlugins } from "./shop-fetch/plugins/index.js";
import { shopWebUrl } from "./shop-web-url.js";

const normalizeKeyPart = value => String(value || "").trim().toLocaleLowerCase("de");
const normalizeSku = value => String(value || "").replace(/[^\p{L}\p{N}]/gu, "").toLocaleLowerCase("de");
const catalogKey = (supplierId, sku) => `${supplierId || ""}:${normalizeKeyPart(sku)}`;

const serializeEntry = entry => ({
    id: entry.id,
    sku: entry.sku || "",
    name: entry.name || "",
    supplierId: entry.supplierId,
    shopArticleId: entry.shopArticleId,
    origin: entry.origin || "manual"
});

const serializeSupplier = supplier => ({
    id: supplier.id,
    name: supplier.name,
    externalId: supplier.externalId || "",
    shopUrl: supplier.shopUrl || "",
    procurementType: supplier.procurementType || null
});

const syncInternalShopArticles = async transaction => {
    const [articles, entries] = await Promise.all([
        transaction.shopArticle.findMany({
            select: { id: true, sku: true, name: true, supplierId: true },
            orderBy: { createdAt: "asc" }
        }),
        transaction.shopCatalogEntry.findMany({
            select: { id: true, sku: true, supplierId: true, shopArticleId: true },
            orderBy: { createdAt: "asc" }
        })
    ]);
    const linkedArticleIds = new Set(entries.map(entry => entry.shopArticleId).filter(Boolean));
    const unlinkedByKey = new Map(
        entries
            .filter(entry => !entry.shopArticleId)
            .map(entry => [catalogKey(entry.supplierId, entry.sku), entry])
    );

    for (const article of articles) {
        if (linkedArticleIds.has(article.id)) continue;
        const matchingEntry = unlinkedByKey.get(catalogKey(article.supplierId, article.sku));
        if (matchingEntry) {
            await transaction.shopCatalogEntry.update({
                where: { id: matchingEntry.id },
                data: { shopArticleId: article.id }
            });
            linkedArticleIds.add(article.id);
            unlinkedByKey.delete(catalogKey(article.supplierId, article.sku));
            continue;
        }
        await transaction.shopCatalogEntry.create({
            data: {
                sku: article.sku || "",
                name: article.name,
                supplierId: article.supplierId,
                shopArticleId: article.id,
                origin: "shop"
            }
        });
        linkedArticleIds.add(article.id);
    }
};

const readEntries = transaction => transaction.shopCatalogEntry.findMany({
    orderBy: [{ name: "asc" }, { sku: "asc" }]
});

const catalogResponse = async (transaction, includeStorage) => {
    const [entries, storageEntries] = await Promise.all([
        readEntries(transaction),
        includeStorage ? readStorageShopEntries(transaction) : []
    ]);
    return { version: 1, entries: entries.map(serializeEntry), storageEntries };
};

export const readArticleCatalog = async (includeStorage = false) => prisma.$transaction(async transaction => {
    await syncInternalShopArticles(transaction);
    return catalogResponse(transaction, includeStorage);
});

export const saveArticleCatalogEntries = async (entries, includeStorage = false) => prisma.$transaction(async transaction => {
    await syncInternalShopArticles(transaction);
    const existing = await transaction.shopCatalogEntry.findMany();
    const existingById = new Map(existing.map(entry => [entry.id, entry]));

    for (const entry of entries) {
        const current = existingById.get(entry.id);
        const data = {
            sku: String(entry.sku || "").trim(),
            name: String(entry.name || "").trim(),
            supplierId: entry.supplierId || null
        };
        if (current) {
            await transaction.shopCatalogEntry.update({ where: { id: entry.id }, data });
        } else {
            await transaction.shopCatalogEntry.create({
                data: { id: entry.id, ...data, origin: "manual" }
            });
        }
    }

    const retainedIds = entries.map(entry => entry.id);
    await transaction.shopCatalogEntry.deleteMany({
        where: {
            shopArticleId: null,
            ...(retainedIds.length > 0 ? { id: { notIn: retainedIds } } : {})
        }
    });
    return catalogResponse(transaction, includeStorage);
});

const validHttpUrl = value => {
    if (!value) return "";
    try {
        const url = new URL(String(value));
        return ["http:", "https:"].includes(url.protocol) ? url.toString() : "";
    } catch {
        return "";
    }
};

const priceUnitKey = value => {
    const unit = String(value || "").normalize("NFKC").toLowerCase().replace(/[.\s]/g, "");
    return ["st", "stk", "stück", "stueck", "pce", "c62"].includes(unit) ? "piece" : unit;
};
const haefeleSupplier = supplier => /(^|\.)(?:haefele\.de|haefele\.com|hafele\.com)$/
    .test(shopWebUrl(supplier?.shopUrl)?.hostname || "");

const fetchedArticleData = (entry, data, currentArticle) => {
    const price = Number(data?.netPrice);
    const hasPrice = data?.netPrice !== null && data?.netPrice !== undefined && Number.isFinite(price) && price >= 0;
    return {
        name: String(data?.name || currentArticle?.name || entry.name || entry.sku).trim(),
        sku: String(entry.sku).trim(),
        description: data?.description
            ? String(data.description).trim()
            : currentArticle?.description || null,
        unit: String(data?.unit || currentArticle?.unit || "Stk.").trim() || "Stk.",
        netPrice: hasPrice ? price : Number(currentArticle?.netPrice || 0),
        supplierId: entry.supplierId,
        imageUrl: validHttpUrl(data?.imageUrl) || currentArticle?.imageUrl || null
    };
};

const findShopArticle = async (transaction, entry) => {
    if (entry.shopArticleId) {
        const linked = await transaction.shopArticle.findFirst({ where: { id: entry.shopArticleId } });
        if (linked) return linked;
    }
    return transaction.shopArticle.findFirst({
        where: {
            supplierId: entry.supplierId,
            sku: { equals: entry.sku, mode: "insensitive" }
        }
    });
};

const persistFetchResults = async (results, storageEntries, requiredProcurementType = null) => {
    const completed = [];
    for (const result of results) {
        if (!result.ok) {
            completed.push(result);
            continue;
        }
        try {
            const persisted = await prisma.$transaction(async transaction => {
                const storageEntry = storageEntries.get(result.entryId);
                if (storageEntry) {
                    if (requiredProcurementType) {
                        const supplier = await transaction.supplier.findFirst({
                            where: { id: storageEntry.supplierId, procurementType: requiredProcurementType }
                        });
                        if (!supplier) throw new Error("Lagerartikel gehört nicht zum erwarteten Händler-Plugin");
                    }
                    return persistStoragePrice(transaction, storageEntry, result.data);
                }
                const entry = await transaction.shopCatalogEntry.findFirst({
                    where: { id: result.entryId },
                    include: { supplier: true }
                });
                if (!entry) throw new Error("Katalogeintrag wurde während des Fetches entfernt");
                if (requiredProcurementType && entry.supplier?.procurementType !== requiredProcurementType) {
                    throw new Error("Katalogeintrag gehört nicht zum erwarteten Händler-Plugin");
                }
                const currentArticle = await findShopArticle(transaction, entry);
                if (currentArticle && result.priceOnly) {
                    if (result.data.netPrice == null) throw new Error("Der Lieferant hat keinen Nettopreis geliefert");
                    if (result.data.unit && priceUnitKey(result.data.unit) !== priceUnitKey(currentArticle.unit)) {
                        throw new Error("Die Preiseinheit weicht vom Shopartikel ab. Bitte vor der Übernahme prüfen.");
                    }
                    await transaction.shopArticle.update({ where: { id: currentArticle.id }, data: { netPrice: result.data.netPrice } });
                    return { articleId: currentArticle.id, created: false };
                }
                const data = fetchedArticleData(entry, result.data, currentArticle);
                const article = currentArticle
                    ? await transaction.shopArticle.update({ where: { id: currentArticle.id }, data })
                    : await transaction.shopArticle.create({ data: { ...data, category: "Import" } });
                await transaction.shopCatalogEntry.update({
                    where: { id: entry.id },
                    data: { name: data.name, sku: data.sku, shopArticleId: article.id }
                });
                return { articleId: article.id, created: !currentArticle };
            });
            completed.push({ ...result, ...persisted });
        } catch (error) {
            completed.push({ ...result, ok: false, error: error.message });
        }
    }
    return completed;
};

const summarizeResults = (completed, groups = []) => ({
    groups,
    total: completed.length,
    updated: completed.filter(result => result.ok && !result.created).length,
    created: completed.filter(result => result.ok && result.created).length,
    failed: completed.filter(result => !result.ok).length,
    results: completed
});

export const persistBrowserArticleCatalogResults = async (results, includeStorage = false, scoped = false) => {
    const [entries, storageEntries] = await Promise.all([
        prisma.shopCatalogEntry.findMany({
            where: { id: { in: results.map(result => result.entryId) } },
            include: { supplier: true }
        }),
        includeStorage ? readStorageShopEntries(prisma) : []
    ]);
    const storageById = new Map(storageEntries.map(entry => [entry.id, entry]));
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    const supplierIds = [...new Set(results
        .map(result => storageById.get(result.entryId)?.supplierId || result.supplierId)
        .filter(Boolean))];
    const suppliers = supplierIds.length > 0
        ? await prisma.supplier.findMany({ where: { id: { in: supplierIds } } })
        : [];
    const suppliersById = new Map(suppliers.map(supplier => [supplier.id, supplier]));
    const verified = [];

    for (const result of results) {
        const storageEntry = storageById.get(result.entryId);
        if (storageEntry) {
            const supplier = suppliersById.get(storageEntry.supplierId);
            if (supplier?.procurementType !== "av-firefox-extension") {
                verified.push({ ...result, ok: false, error: "Lagerartikel gehört nicht zur AV Firefox-Erweiterung" });
            } else {
                verified.push({ ...result, supplierId: storageEntry.supplierId, sku: storageEntry.sku });
            }
            continue;
        }
        let entry = byId.get(result.entryId);
        if (!entry && result.newEntry) {
            const supplier = suppliersById.get(result.supplierId);
            if (supplier?.procurementType === "av-firefox-extension" && result.sku && result.data?.name &&
                (!scoped || haefeleSupplier(supplier))) {
                entry = await prisma.shopCatalogEntry.findFirst({
                    where: {
                        supplierId: supplier.id,
                        sku: { equals: result.sku, mode: "insensitive" }
                    },
                    include: { supplier: true }
                });
                entry ||= await prisma.shopCatalogEntry.create({
                    data: {
                        id: result.entryId,
                        sku: result.sku,
                        name: result.data.name,
                        supplierId: supplier.id,
                        origin: "extension"
                    },
                    include: { supplier: true }
                });
                byId.set(entry.id, entry);
            }
        }
        if (!entry || entry.supplier?.procurementType !== "av-firefox-extension") {
            verified.push({ ...result, ok: false, error: "Katalogeintrag gehört nicht zur AV Firefox-Erweiterung" });
            continue;
        }
        if (scoped && !haefeleSupplier(entry.supplier)) {
            verified.push({ ...result, ok: false, error: "Bitte die Felder dieses Shopartikels in der Prüfliste freigeben" });
            continue;
        }
        verified.push({ ...result, entryId: entry.id, supplierId: entry.supplierId, sku: entry.sku });
    }
    return summarizeResults(await persistFetchResults(verified, storageById, "av-firefox-extension"));
};

export const fetchArticleCatalogData = async ({ supplierIds = null, entryIds = null, includeStorage = false } = {}) => {
    const { entries, suppliers, storageEntries } = await prisma.$transaction(async transaction => {
        await syncInternalShopArticles(transaction);
        const [{ entries, storageEntries }, configuredSuppliers] = await Promise.all([
            catalogResponse(transaction, includeStorage),
            transaction.supplier.findMany({ orderBy: { name: "asc" } })
        ]);
        return {
            entries: [...entries, ...storageEntries],
            storageEntries,
            suppliers: configuredSuppliers.map(serializeSupplier)
        };
    });
    const selectedSupplierIds = Array.isArray(supplierIds) ? new Set(supplierIds) : null;
    const selectedEntryIds = Array.isArray(entryIds) ? new Set(entryIds) : null;
    const selectedEntries = entries.filter(entry => (
        (!selectedSupplierIds || selectedSupplierIds.has(entry.supplierId)) &&
        (!selectedEntryIds || selectedEntryIds.has(entry.id))
    ));
    const browserSupplierIds = new Set(
        suppliers.filter(supplier => supplier.procurementType === "av-firefox-extension").map(supplier => supplier.id)
    );
    const serverEntries = selectedEntries.filter(entry => !browserSupplierIds.has(entry.supplierId));
    const execution = await fetchServerArticles(prisma, serverEntries, suppliers);
    const storageById = new Map(storageEntries.map(entry => [entry.id, entry]));
    const completed = await persistFetchResults(execution.results, storageById);
    return {
        ...summarizeResults(completed, execution.groups),
        browserExtensionEntries: selectedEntries.filter(entry => browserSupplierIds.has(entry.supplierId)).length
    };
};

const fetchServerArticles = async (database, entries, suppliers) => {
    const datanormSuppliers = suppliers.filter(supplier => supplier.procurementType === "datanorm");
    const datanormArticleConditions = datanormSuppliers.flatMap(supplier => {
        const normalizedSkus = [...new Set(entries
            .filter(entry => entry.supplierId === supplier.id)
            .map(entry => normalizeSku(entry.sku))
            .filter(Boolean))];
        if (normalizedSkus.length === 0) return [];
        if (isWuerthSupplier(supplier)) {
            return normalizedSkus.map(normalizedSku => ({
                supplierId: supplier.id,
                normalizedSku: normalizedSku.length >= 5
                    ? { startsWith: normalizedSku }
                    : normalizedSku
            }));
        }
        return [{ supplierId: supplier.id, normalizedSku: { in: normalizedSkus } }];
    });
    const datanormArticles = datanormArticleConditions.length === 0
        ? []
        : await database.supplierCatalogArticle.findMany({ where: { OR: datanormArticleConditions } });
    const suppliersWithCatalog = suppliers.map(supplier => ({
        ...supplier,
        datanormArticles: datanormArticles.filter(article => article.supplierId === supplier.id)
    }));
    return runShopDataFetch({ entries, suppliers: suppliersWithCatalog, plugins: shopFetchPlugins });
};

export const fillMaterialShopPrices = async (transaction, material, previous) => {
    const changedEntries = changedMaterialShopEntries(material, previous);
    if (changedEntries.length === 0) return material;
    const suppliers = await transaction.supplier.findMany({
        where: {
            id: { in: changedEntries.map(entry => entry.supplierId) },
            procurementType: { in: Object.keys(shopFetchPlugins) }
        }
    });
    const supplierIds = new Set(suppliers.map(supplier => supplier.id));
    const entries = changedEntries.filter(entry => supplierIds.has(entry.supplierId));
    if (entries.length === 0) return material;

    const { results } = await fetchServerArticles(transaction, entries, suppliers.map(serializeSupplier));
    const entriesById = new Map(entries.map(entry => [entry.id, entry]));
    const prices = {};
    for (const result of results) {
        if (!result.ok) continue;
        try {
            const entry = entriesById.get(result.entryId);
            Object.assign(prices, storagePriceUpdate(material, entry.kind, result.data));
        } catch {
            // The saved manual price stays available when the supplier has no usable price.
        }
    }
    if (Object.keys(prices).length === 0) return material;
    return transaction.material.update({ where: { id: material.id }, data: prices });
};
