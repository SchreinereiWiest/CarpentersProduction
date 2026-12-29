import { createHash } from "node:crypto";
import prisma from "../../infrastructure/database/prisma.js";
import { shopWebUrl, supplierMatchesUrl } from "./shop-web-url.js";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const ACTION = "shop.browser-capture";
const FIELD_LIMITS = { name: 500, sku: 120, description: 20000, category: 250, unit: 50, imageUrl: 2048 };
const SOURCES = new Set(["manual", "generic", "haefele"]);
const text = (value, limit) => typeof value === "string" ? value.trim().slice(0, limit) : "";
export const skuKey = value => String(value ?? "").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
const reject = (statusCode, message) => Object.assign(new Error(message), { statusCode });

const serializeArticle = article => ({
    id: article.id, supplierId: article.supplierId, supplierName: article.supplier?.name || "",
    name: article.name, sku: article.sku || "", description: article.description || "",
    netPrice: Number(article.netPrice), unit: article.unit, category: article.category || "",
    groupId: article.groupId, groupName: article.group?.name || "",
    imageUrl: article.imageUrl || "", imageFileId: article.imageFileId,
    sourceUrl: article.webSourceUrl, checkedAt: article.webLastCheckedAt,
    revision: article.updatedAt.toISOString(), attachmentCount: article._count?.attachments ?? 0
});
const articleDetails = {
    supplier: { select: { name: true } }, group: { select: { name: true } },
    _count: { select: { attachments: true } }
};

export const assistantHandler = handler => async (req, res) => {
    try {
        res.json(await handler(req));
    } catch (error) {
        const conflict = ["P2002", "P2034"].includes(error.code);
        if (!conflict && !error.statusCode) console.error("Shop-Assistent:", error);
        res.status(conflict ? 409 : error.statusCode || 500).json({
            error: conflict ? "Der Artikel wurde parallel bearbeitet. Bitte erneut prüfen."
                : error.statusCode ? error.message : "Der Shop-Assistent konnte die Anfrage nicht abschließen."
        });
    }
};

export const assertAssistantScope = (req, scope) => {
    if (scope !== `${req.tenant.id}:${req.user.id}`) throw reject(409, "Die Carpenters-Sitzung hat gewechselt.");
};

export const searchAssistantArticles = assistantHandler(async req => {
    assertAssistantScope(req, req.query.scope);
    const query = text(req.query.q, 120);
    const page = Math.max(0, Math.min(1000, Number.parseInt(req.query.page, 10) || 0));
    const supplierId = req.query.supplierId;
    if (supplierId && !UUID.test(supplierId)) throw reject(400, "Ungültiger Lieferant.");
    const where = {
        ...(supplierId ? { supplierId } : {}),
        ...(query ? { OR: ["name", "sku"].map(field => ({ [field]: { contains: query, mode: "insensitive" } }))
            .concat({ supplier: { name: { contains: query, mode: "insensitive" } } }) } : {})
    };
    const articles = await prisma.shopArticle.findMany({
        where, include: articleDetails, orderBy: [{ name: "asc" }, { id: "asc" }], take: 21, skip: page * 20
    });
    return { items: articles.slice(0, 20).map(serializeArticle), hasMore: articles.length > 20 };
});

export async function lookupSku(db, tenantId, supplierId, sku) {
    // All reads, including the normalized lookup, are scoped to this tenant.
    // The existing data may contain duplicates. Report those as a choice.
    const normalized = skuKey(sku);
    const [articles, catalog] = await Promise.all([
        db.$queryRaw`
            SELECT id FROM shop_articles
            WHERE tenant_id = ${tenantId}::uuid AND supplier_id = ${supplierId}::uuid
              AND lower(regexp_replace(sku, '[^[:alnum:]]', '', 'g')) = ${normalized}
            LIMIT 21`,
        db.$queryRaw`
            SELECT id, shop_article_id AS "shopArticleId" FROM shop_catalog_entries
            WHERE tenant_id = ${tenantId}::uuid AND supplier_id = ${supplierId}::uuid
              AND lower(regexp_replace(sku, '[^[:alnum:]]', '', 'g')) = ${normalized}
            LIMIT 21`
    ]);
    const ids = [...new Set([...articles.map(item => item.id), ...catalog.map(item => item.shopArticleId)].filter(Boolean))];
    return { ids, catalog };
}

export const previewAssistantArticle = assistantHandler(async req => {
    assertAssistantScope(req, req.body?.scope);
    const { supplierId, sku, articleId } = req.body;
    if (!UUID.test(supplierId) || !skuKey(text(sku, 120)) || (articleId && !UUID.test(articleId))) {
        throw reject(400, "Lieferant und Artikelnummer werden benötigt.");
    }
    return prisma.$transaction(async db => {
        const { ids, catalog } = await lookupSku(db, req.tenant.id, supplierId, sku);
        if (articleId) ids.push(articleId);
        const articles = await db.shopArticle.findMany({
            where: { id: { in: ids }, supplierId }, include: articleDetails, orderBy: { name: "asc" }
        });
        const groups = await db.shopArticleGroup.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } });
        return { items: articles.map(serializeArticle), groups, catalogCount: catalog.filter(item => !item.shopArticleId).length };
    });
});

export function readPatch(value) {
    if (!value || Array.isArray(value) || typeof value !== "object") throw reject(400, "Freigegebene Felder fehlen.");
    const patch = {};
    for (const [field, raw] of Object.entries(value)) {
        if (field === "netPrice") {
            if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 9999999999.99) {
                throw reject(400, "Der freigegebene Nettopreis ist ungültig.");
            }
            patch.netPrice = Math.round(raw * 100) / 100;
        } else if (field === "groupId" && typeof raw === "string" && UUID.test(raw)) {
            patch.groupId = raw;
        } else if (Object.hasOwn(FIELD_LIMITS, field)) {
            const cleaned = text(raw, FIELD_LIMITS[field]);
            if (!cleaned) throw reject(400, "Leere Vorschläge können keine vorhandenen Werte ersetzen.");
            patch[field] = cleaned;
            if (field === "imageUrl") {
                const url = shopWebUrl(cleaned);
                if (!url || url.search) throw reject(400, "Das Artikelbild benötigt einen öffentlichen HTTPS-Link ohne Zugangsdaten.");
                patch.imageUrl = url.href;
                patch.imageFileId = null;
            }
        } else throw reject(400, "Das Feld kann nicht über den Shop-Assistenten geändert werden.");
    }
    return patch;
}

const receipt = async (db, id, userId, signature) => {
    const saved = await db.auditLog.findFirst({ where: { id, action: ACTION, actorUserId: userId } });
    if (saved && saved.metadata?.signature !== signature) throw reject(409, "Diese Freigabe wurde bereits mit anderen Angaben verarbeitet.");
    return saved?.metadata?.result;
};

export async function saveAssistantArticle(req, database = prisma, { integration = false } = {}) {
    const { scope, submissionId, supplierId, articleId, revision, extractor, intent } = req.body ?? {};
    assertAssistantScope(req, scope);
    const sku = text(req.body.sku, 120);
    if (!UUID.test(submissionId) || !UUID.test(supplierId) || !skuKey(sku) ||
        (articleId && (!UUID.test(articleId) || typeof revision !== "string")) ||
        !SOURCES.has(extractor) || !["catalog", "shop"].includes(intent)) {
        throw reject(400, "Artikel, Lieferant und Freigabe müssen eindeutig sein.");
    }
    const patch = readPatch(req.body.patch);
    const source = shopWebUrl(req.body.sourceUrl, { stripQuery: true });
    const signature = createHash("sha256").update(JSON.stringify([
        supplierId, sku, articleId || null, revision || null, intent, extractor, source?.href || null,
        Object.entries(patch).sort(([left], [right]) => left.localeCompare(right))
    ])).digest("hex");
    try {
        return await database.$transaction(async db => {
            const lock = `shop-article:${req.tenant.id}:${supplierId}`;
            await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
            const previousReceipt = await receipt(db, submissionId, req.user.id, signature);
            if (previousReceipt) return previousReceipt;
            const supplier = await db.supplier.findFirst({ where: { id: supplierId } });
            if (!supplier) throw reject(404, "Lieferant wurde nicht gefunden.");
            if (extractor !== "manual") {
                const suppliers = await db.supplier.findMany();
                const matches = source && suppliers.filter(candidate => supplierMatchesUrl(candidate, source));
                if (!matches || matches.length !== 1 || matches[0].id !== supplierId) {
                    throw reject(409, "Die Shopdomain ist dem Lieferanten nicht mehr eindeutig zugeordnet.");
                }
            }

            const { ids, catalog } = await lookupSku(db, req.tenant.id, supplierId, sku);
            if (!articleId && ids.length > 0) throw reject(409, "Ein Artikel mit dieser Nummer existiert bereits. Bitte neu abgleichen.");
            const current = articleId && await db.shopArticle.findFirst({ where: { id: articleId, supplierId } });
            if (articleId && (!current || current.updatedAt.toISOString() !== revision || intent !== "shop")) {
                throw reject(409, "Der Artikel hat sich seit der Prüfung geändert. Bitte neu abgleichen.");
            }
            if (patch.sku && skuKey(patch.sku) !== skuKey(current?.sku)) {
                const target = await lookupSku(db, req.tenant.id, supplierId, patch.sku);
                if (!skuKey(patch.sku) || target.ids.some(id => id !== current?.id) ||
                    (!current && skuKey(patch.sku) !== skuKey(sku))) {
                    throw reject(409, "Die freigegebene Artikelnummer ist bereits belegt oder passt nicht zum Entwurf.");
                }
            }

            const stamp = integration
                ? (patch.netPrice === undefined ? {} : { webLastCheckedAt: null, webSourceUrl: null })
                : { webLastCheckedAt: new Date(), ...(source ? { webSourceUrl: source.href } : {}) };
            let article = null;
            if (intent === "shop") {
                if (patch.groupId && !await db.shopArticleGroup.findFirst({ where: { id: patch.groupId } })) {
                    throw reject(400, "Die gewählte Artikelgruppe gehört nicht zu diesem Unternehmen.");
                }
                if (!current && (!patch.name || patch.netPrice === undefined)) {
                    throw reject(400, "Für einen neuen Shopartikel sind Bezeichnung und ein bestätigter Nettopreis erforderlich.");
                }
                if (current) {
                    const written = await db.shopArticle.updateMany({
                        where: { id: current.id, updatedAt: current.updatedAt }, data: { ...patch, ...stamp }
                    });
                    if (!written.count) throw reject(409, "Der Artikel wurde parallel bearbeitet. Bitte erneut prüfen.");
                    article = await db.shopArticle.findFirst({ where: { id: current.id } });
                } else {
                    article = await db.shopArticle.create({ data: { supplierId, sku, ...patch, ...stamp } });
                }
            }

            const linked = article && await db.shopCatalogEntry.findFirst({ where: { shopArticleId: article.id } });
            const candidates = catalog.filter(item => !item.shopArticleId);
            if (!linked && candidates.length > 1) throw reject(409, "Es gibt mehrere Vormerkungen zu dieser Artikelnummer.");
            let entry = linked || candidates[0];
            if (entry && article) {
                entry = await db.shopCatalogEntry.update({
                    where: { id: entry.id }, data: { shopArticleId: article.id, name: article.name, sku: article.sku || sku }
                });
            } else if (!entry) {
                if (!patch.name && !article) throw reject(400, "Für die Vormerkung ist eine Bezeichnung erforderlich.");
                entry = await db.shopCatalogEntry.create({
                    data: { supplierId, sku: article?.sku || sku, name: article?.name || patch.name, shopArticleId: article?.id, origin: integration ? "integration" : "extension" }
                });
            }

            const result = {
                catalogId: entry.id, articleId: article?.id || null,
                status: !article ? "catalog" : current ? "updated" : "created"
            };
            const old = Object.fromEntries(Object.keys(patch).map(field => [
                field, field === "netPrice" && current ? Number(current.netPrice) : current?.[field] ?? null
            ]));
            await db.auditLog.create({ data: {
                id: submissionId, actorUserId: req.user.id, action: ACTION, entityType: article ? "ShopArticle" : "ShopCatalogEntry",
                entityId: article?.id || entry.id,
                metadata: integration ? {
                    signature, supplierId, extractor, result,
                    ...(patch.netPrice !== undefined && { price: { from: old.netPrice, to: patch.netPrice, unit: article?.unit } })
                } : { signature, supplierId, sku, sourceUrl: source?.href || null, extractor, old, patch, result }
            } });
            return result;
        }, { isolationLevel: "Serializable" });
    } catch (error) {
        if (["P2002", "P2034"].includes(error.code)) {
            const previousReceipt = await receipt(database, submissionId, req.user.id, signature);
            if (previousReceipt) return previousReceipt;
        }
        throw error;
    }
}

export const applyAssistantArticle = assistantHandler(req => saveAssistantArticle(req));
