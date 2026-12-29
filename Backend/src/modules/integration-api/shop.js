import { randomUUID } from "node:crypto";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { s3Upload } from "../../infrastructure/storage/s3.js";
import { lockProjectFiles } from "../projects/project-file-versions.js";
import { projectAccessWhere } from "../../middleware/resourceAuthorization.middleware.js";
import { materialShopEntries } from "../inventory/storage-shop.js";
import { lookupSku, readPatch, saveAssistantArticle } from "../purchasing/shop-assistant.controller.js";
import { persistPurchaseList, validateListPayload } from "../purchasing/shop.controller.js";
import { normalizeProcurementDocument } from "../../../../Engine/src/procurement/procurement.js";
import { checkVersion, target } from "./crm.js";
import { readBoundedStream } from "./documents.js";
import { hasFeature, invalidInput, missingResource, mutationConflict, pageRows, ServiceError } from "./input.js";

const articleFields = { id: true, sku: true, name: true, supplierId: true, unit: true, category: true, updatedAt: true };
const articleDto = ({ updatedAt, ...row }) => ({ ...row, version: updatedAt, untrusted: true });
const selectMaterials = {
  id: true, name: true, kind: true, quantity: true, minimumStorage: true, updatedAt: true,
  supplierId: true, edgeSupplierId: true, edgeMaterialId: true, plateArticleNumber: true, edgeArticleNumber: true, materialNumber: true
};

async function articleSearch(db, _context, args) {
  const criteria = { contains: args.search.trim(), mode: "insensitive" };
  const { rows, nextCursor } = await pageRows(db.shopArticle, {
    ...(args.supplierId && { supplierId: args.supplierId }),
    OR: [{ name: criteria }, { sku: criteria }, { supplier: { is: { name: criteria } } }]
  }, articleFields, args, [{ name: "asc" }, { id: "asc" }]);
  return { items: rows.map(articleDto), nextCursor };
}

async function articleDetails(db, _context, { id }) {
  const row = await db.shopArticle.findFirst({ where: { id }, select: { ...articleFields, description: true, groupId: true } });
  if (!row) missingResource();
  row.description = row.description?.slice(0, 1000) ?? null;
  return { article: articleDto(row) };
}

async function shopPrices(db, _context, { id }) {
  const article = await db.shopArticle.findFirst({
    where: { id }, select: { netPrice: true, unit: true, sku: true, supplierId: true, updatedAt: true,
      webLastCheckedAt: true, webSourceUrl: true }
  });
  if (!article) missingResource();
  const catalog = article.supplierId && article.sku ? await db.supplierCatalogArticle.findFirst({
    where: { supplierId: article.supplierId, sku: { equals: article.sku, mode: "insensitive" } },
    orderBy: { updatedAt: "desc" }, select: { id: true, netPrice: true, unit: true, updatedAt: true }
  }) : null;
  const history = await db.auditLog.findMany({
    where: { entityId: id, action: "shop.browser-capture" }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 12,
    select: { createdAt: true, metadata: true }
  });
  const price = String(article.netPrice);
  const known = article.webLastCheckedAt ?? null;
  return {
    id, price, priceType: "net", currency: "EUR", unit: article.unit, checkedAt: known, version: article.updatedAt,
    source: article.webSourceUrl ? "supplier-web" : "shop-catalog", stale: !known || Date.now() - +known > 30 * 86_400_000,
    priceTiers: [], leadTime: null,
    ...(catalog && { alternative: { id: catalog.id, source: "datanorm", price: catalog.netPrice?.toString() ?? null, unit: catalog.unit, updatedAt: catalog.updatedAt } }),
    history: history.map(({ createdAt, metadata }) => ({
      createdAt, previous: metadata?.price?.from ?? metadata?.old?.netPrice ?? null,
      price: metadata?.price?.to ?? metadata?.patch?.netPrice ?? null
    })).filter(entry => entry.price !== null)
  };
}

async function inventory(db, _context, args) {
  const search = args.search?.trim();
  const { rows, nextCursor } = await pageRows(db.material, {
    ...(args.kind && { kind: args.kind }),
    ...(search && { OR: ["name", "materialNumber", "plateArticleNumber", "edgeArticleNumber"].map(field => ({ [field]: { contains: search, mode: "insensitive" } })) })
  }, selectMaterials, args, [{ name: "asc" }, { id: "asc" }]);
  return { items: rows.map(row => ({ id: row.id, name: row.name, kind: row.kind, version: row.updatedAt,
    quantity: row.quantity, minimumStorage: row.minimumStorage, reserved: null,
    articles: materialShopEntries(row).map(({ id, sku, supplierId, unit, kind }) => ({ id, sku, supplierId, unit, kind }))
  })), nextCursor };
}

async function readProject(db, context, id) {
  if (!hasFeature(context, "work-preparation")) missingResource();
  const project = await db.project.findFirst({ where: { id, deletedAt: null, ...projectAccessWhere(context.actor) },
    select: { id: true, updatedAt: true, title: true } });
  if (!project) missingResource();
  return project;
}

async function projectNeeds(db, context, project, limit = 20) {
  const file = await db.file.findFirst({
    where: { projectId: project.id, fileName: "procurement.json", deletedAt: null },
    orderBy: [{ serverVersion: "desc" }, { id: "asc" }],
    select: { id: true, fileSize: true, serverVersion: true, updatedAt: true, storageObject: { select: { objectKey: true, bucketName: true } } }
  });
  if (!file) return { status: "missing", projectId: project.id };
  const version = { id: file.id, version: file.serverVersion, updatedAt: file.updatedAt };
  const maxBytes = 256 * 1024;
  if (file.fileSize > maxBytes) return { status: "unavailable", source: version };
  try {
    const signal = AbortSignal.any([context.signal, AbortSignal.timeout(1500)]);
    const response = await s3Upload.send(new GetObjectCommand({
      Bucket: file.storageObject.bucketName, Key: file.storageObject.objectKey
    }), { abortSignal: signal });
    const raw = JSON.parse((await readBoundedStream(response.Body, maxBytes, signal)).toString("utf8"));
    if (!Array.isArray(raw?.items)) return { status: "unavailable", source: version };
    const { items } = normalizeProcurementDocument(raw);
    const open = items.filter(item => !item.purchasedAt && !item.rejectedAt);
    const visible = open.slice(0, limit);
    const skus = [...new Set(visible.map(item => item.sku ?? item.articleNumber).filter(value => typeof value === "string" && value))];
    const stock = context.can("inventory.read") && skus.length ? await db.material.findMany({
      where: { OR: [{ plateArticleNumber: { in: skus } }, { edgeArticleNumber: { in: skus } }] }, take: 100, select: selectMaterials
    }) : [];
    return {
      status: "available", projectId: project.id, source: version, openCount: open.length, untrusted: true,
      items: visible.map(row => {
        const sku = row.sku ?? row.articleNumber ?? null;
        const matches = stock.flatMap(material => materialShopEntries(material).filter(match => match.sku === sku && match.supplierId === row.supplierId)
          .map(match => ({ materialId: material.id, quantity: material.quantity, unit: match.kind === "plate" ? "Stk." : "Rolle" })));
        // Stock uses physical inventory units. Only compare counts to piece demand for plates.
        const quantity = Number(row.quantity);
        const available = matches.length === 1 ? matches[0] : null;
        const numeric = row.quantity != null && Number.isFinite(quantity) && quantity > 0;
        const comparable = available?.unit === "m²" && ["stk.", "stück", "st"].includes(String(row.unit || "").toLowerCase());
        return { id: String(row.id), sku, name: String(row.name ?? "").slice(0, 140), quantity: numeric ? quantity : null,
          unit: row.unit ?? null, supplierId: row.supplierId ?? null, available,
          missingQuantity: comparable && numeric && available.quantity != null ? Math.max(0, quantity - available.quantity) : null };
      })
    };
  } catch {
    return { status: "unavailable", source: version };
  }
}

async function purchaseLists(db, context, args) {
  if (args.projectId && args.listId) invalidInput();
  if (args.projectId) return { needs: await projectNeeds(db, context, await readProject(db, context, args.projectId), args.limit) };
  const projectWhere = hasFeature(context, "work-preparation") ? [{ project: { is: { deletedAt: null, ...projectAccessWhere(context.actor) } } }] : [];
  const allowed = { OR: [{ projectId: null }, ...projectWhere] };
  if (args.listId) {
    const list = await db.purchaseList.findFirst({ where: { id: args.listId, ...allowed },
      select: { id: true, name: true, projectId: true, updatedAt: true } });
    if (!list) missingResource();
    const { rows, nextCursor } = await pageRows(db.purchaseListItem, { listId: list.id }, { id: true, articleId: true, quantity: true }, args);
    return { list, items: rows.map(row => ({ ...row, quantity: row.quantity.toString() })), nextCursor };
  }
  const { rows, nextCursor } = await pageRows(db.purchaseList, allowed, { id: true, name: true, projectId: true, updatedAt: true }, args);
  return { items: rows, nextCursor };
}

export async function planShop(db, context, operation, args) {
  const creating = operation === "shop.create";
  const current = creating ? null : await db.shopArticle.findFirst({ where: { id: args.id } });
  if (!creating) checkVersion(current, args.expectedVersion);
  const supplierId = current?.supplierId ?? args.supplierId;
  const sku = current?.sku ?? args.sku;
  if (!supplierId || !sku) invalidInput();
  const patch = readPatch(args.patch);
  const pricing = patch.netPrice !== undefined;
  if (current && !pricing && ((patch.unit && patch.unit !== current.unit) || (patch.sku && patch.sku !== current.sku))) invalidInput();
  if (!Object.keys(patch).length) invalidInput();
  if (pricing && !context.can("shop.read.prices")) throw new ServiceError(403, "OPERATION_FORBIDDEN");
  const supplier = await db.supplier.findFirst({ where: { id: supplierId }, select: { id: true, updatedAt: true } });
  if (!supplier) missingResource();
  if (patch.groupId && !await db.shopArticleGroup.findFirst({ where: { id: patch.groupId }, select: { id: true } })) missingResource();
  const found = await lookupSku(db, context.service.tenantId, supplierId, patch.sku ?? sku);
  if (found.ids.some(id => id !== current?.id) || found.catalog.filter(item => !item.shopArticleId).length > 1) mutationConflict("SHOP_DUPLICATE");
  const before = current ? Object.fromEntries(Object.keys(patch).map(key => [key, key === "netPrice" ? Number(current[key]) : current[key]])) : {};
  const request = { tenant: { id: context.service.tenantId }, user: context.actor, body: {
    scope: `${context.service.tenantId}:${context.actor.id}`, submissionId: randomUUID(), supplierId, sku,
    articleId: current?.id, revision: current?.updatedAt.toISOString(), extractor: "manual", intent: "shop", patch
  } };
  return {
    targets: [target("supplier", supplier), ...(current ? [target("shopArticle", current)] : [])],
    before, after: { ...patch, supplierId, source: "manual", confidence: "human-review" },
    apply: async () => ({ id: (await saveAssistantArticle(request, db, { integration: true })).articleId, href: "/Purchasing" })
  };
}

export async function planPurchase(db, context, operation, args, { executing }) {
  const editing = operation === "purchasing.update";
  const row = editing ? await db.purchaseList.findFirst({ where: { id: args.id },
    include: { items: { orderBy: { articleId: "asc" }, select: { articleId: true, quantity: true } } } }) : null;
  if (editing) checkVersion(row, args.expectedVersion);
  const projectId = args.projectId === undefined ? row?.projectId ?? null : args.projectId;
  if (executing) {
    for (const id of [...new Set([row?.projectId, projectId].filter(Boolean))].sort()) await lockProjectFiles(db, id);
  }
  if (row?.projectId && row.projectId !== projectId) await readProject(db, context, row.projectId);
  const project = projectId ? await readProject(db, context, projectId) : null;
  const payload = validateListPayload({
    name: args.name ?? row?.name, category: row?.category ?? "Sonstiges", description: row?.description, items: args.items ?? row?.items
  });
  if (!payload || payload.items.length > 50 || (args.items && payload.items.length !== args.items.length)) invalidInput();
  const articles = await db.shopArticle.findMany({ where: { id: { in: payload.items.map(item => item.articleId) } },
    select: { id: true, updatedAt: true, name: true, unit: true } });
  if (articles.length !== payload.items.length) missingResource();
  const summary = new Map(articles.map(item => [item.id, item]));
  return {
    targets: [
      ...(row ? [target("purchaseList", row)] : []), ...(project ? [target("project", project)] : []),
      ...articles.sort((left, right) => left.id.localeCompare(right.id)).map(article => target("shopArticle", article))
    ],
    before: row ? { name: row.name, projectId: row.projectId, items: row.items } : {},
    after: { name: payload.name, projectId, items: payload.items.map(item => ({ ...item, name: summary.get(item.articleId).name, unit: summary.get(item.articleId).unit })) },
    apply: async () => ({ id: (await persistPurchaseList(db, payload, { id: row?.id, expectedVersion: row?.updatedAt, projectId })).id, href: "/Purchasing" })
  };
}

export const shopReads = {
  "shop.search": articleSearch, "shop.read": articleDetails, "shop.read.prices": shopPrices,
  "shop.suppliers.read": async (db, _context, args) => {
    const where = args.search ? { name: { contains: args.search.trim(), mode: "insensitive" } } : {};
    const { rows, nextCursor } = await pageRows(db.supplier, where, { id: true, name: true }, args);
    return { items: rows, nextCursor };
  },
  "inventory.read": inventory, "purchasing.read": purchaseLists
};
