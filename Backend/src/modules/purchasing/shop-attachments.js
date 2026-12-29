import { createHash } from "node:crypto";
import multer from "multer";
import unzipper from "unzipper";
import prisma from "../../infrastructure/database/prisma.js";
import { createUpload, deleteFile } from "../../middleware/upload.middleware.js";
import { collectUnusedProjectObjects } from "../projects/project-file-versions.js";
import { assistantHandler, assertAssistantScope } from "./shop-assistant.controller.js";
import { shopWebUrl } from "./shop-web-url.js";

const MB = 1024 * 1024;
const parser = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * MB, files: 1, fields: 7, fieldSize: 4096 } }).single("file");
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const error = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const first = (bytes, prefix) => bytes.subarray(0, prefix.length).equals(Buffer.from(prefix, "latin1"));

export async function checkedFormat(file, name) {
    const bytes = file.buffer;
    const start = bytes.subarray(0, 2048).toString("utf8").replace(/^\uFEFF/, "").trimStart();
    const extension = name.split(".").at(-1).toLowerCase();
    const formats = {
        jpg: ["image", "image/jpeg", 5, () => first(bytes, "\xff\xd8\xff")],
        png: ["image", "image/png", 5, () => first(bytes, "\x89PNG\r\n\x1a\n")],
        webp: ["image", "image/webp", 5, () => first(bytes, "RIFF") && bytes.subarray(8, 12).toString() === "WEBP"],
        gif: ["image", "image/gif", 5, () => first(bytes, "GIF87a") || first(bytes, "GIF89a")],
        pdf: ["pdf", "application/pdf", 15, () => first(bytes, "%PDF-")],
        step: ["cad", "model/step", 20, () => start.startsWith("ISO-10303-21;")],
        ifc: ["cad", "application/octet-stream", 20, () => start.startsWith("ISO-10303-21;") && /FILE_SCHEMA[^;]*IFC/i.test(start)],
        dxf: ["cad", "application/dxf", 20, () => /^0\s+SECTION\s+2\s+/i.test(start) || first(bytes, "AutoCAD Binary DXF\r\n\x1a\0")],
        dwg: ["cad", "application/acad", 20, () => /^AC10\d\d/.test(start)],
        iges: ["cad", "model/iges", 20, () => /^[^\n]{72}S\s*1\s*\r?\n/.test(start)],
        skp: ["cad", "application/octet-stream", 20, () => first(bytes, "\xff\xfe\xff\x0eS\0k\0e\0t\0c\0h\0U\0p\0")],
        stl: ["cad", "model/stl", 20, () => /^solid[^\r\n]*[\r\n]+\s*facet\s+normal\s/i.test(start) ||
            (bytes.length >= 134 && bytes.length === 84 + 50 * bytes.readUInt32LE(80))],
        zip: ["cad", "application/zip", 20, () => first(bytes, "PK\x03\x04")]
    };
    const format = formats[({ jpeg: "jpg", stp: "step", igs: "iges" })[extension] || extension];
    if (!format) throw error(415, "Dateityp wird nicht unterstützt.");
    const [type, mimeType, maxMB, matches] = format;
    if (bytes.length > maxMB * MB) throw error(413, `Die Datei darf höchstens ${maxMB} MB groß sein.`);
    const declaredMime = file.mimetype;
    if (!matches() || /^(?:text\/html|application\/(?:javascript|x-msdownload))$/i.test(declaredMime)) {
        throw error(415, "Dateiinhalt und Dateiendung passen nicht zusammen.");
    }
    if (extension === "zip") {
        let entries;
        try { entries = (await unzipper.Open.buffer(bytes)).files; } catch { throw error(415, "Ungültiges ZIP-Archiv."); }
        const allowed = /\.(?:stp|step|dxf|dwg|igs|iges|skp|ifc|stl|pdf|jpe?g|png|gif|webp)$/i;
        const files = entries.filter(entry => entry.type === "File");
        if (!files.length || entries.length > 200 ||
            entries.some(entry => /^(?:[\\/]|[a-z]:)|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(entry.path) ||
                (entry.flags & 1) || ((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000) ||
            files.some(entry => !allowed.test(entry.path)) ||
            files.reduce((total, entry) => total + entry.uncompressedSize, 0) > 100 * MB) {
            throw error(415, "ZIP darf nur unterstützte CAD-, Bild- und PDF-Dateien enthalten.");
        }
    }
    return { type, mimeType };
}

const attachmentDetails = { file: { select: { mimeType: true, fileSize: true } } };
const serialize = ({ file, ...item }) => ({ ...item, mimeType: file?.mimeType ?? null, size: file?.fileSize ?? null });

export async function collectShopAttachmentFiles(db, articleWhere) {
    const attachments = await db.shopArticleAttachment.findMany({
        where: { fileId: { not: null }, shopArticle: articleWhere },
        select: { file: { select: { id: true, storageObjectId: true } } }
    });
    const files = attachments.map(item => item.file).filter(Boolean);
    if (!files.length) return;
    await db.file.deleteMany({ where: { id: { in: files.map(file => file.id) } } });
    const objectIds = [...new Set(files.map(file => file.storageObjectId))];
    await collectUnusedProjectObjects(db, objectIds);
}

async function requireArticle(id) {
    if (!UUID.test(id)) throw error(400, "Ungültige Artikel-ID.");
    const article = await prisma.shopArticle.findFirst({ where: { id } });
    if (!article) throw error(404, "Shopartikel wurde nicht gefunden.");
    return article;
}

export const listShopAttachments = assistantHandler(async req => {
    await requireArticle(req.params.id);
    const attachments = await prisma.shopArticleAttachment.findMany({
        where: { shopArticleId: req.params.id }, include: attachmentDetails, orderBy: { importedAt: "asc" }
    });
    return attachments.map(serialize);
});

const attachmentKey = (shopArticleId, dedupeKey) => ({ tenantId_shopArticleId_dedupeKey: { shopArticleId, dedupeKey } });
const sha = value => createHash("sha256").update(value).digest("hex");
const safeName = value => String(value || "").trim().replace(/[\x00-\x1f\x7f/\\]/g, "_").slice(0, 240);

export function receiveShopAttachment(req, res, next) {
    if (!req.is("multipart/form-data")) return next();
    parser(req, res, failure => {
        if (failure?.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "Datei darf höchstens 20 MB groß sein." });
        if (failure) return res.status(400).json({ error: "Ungültiger Datei-Upload." });
        next();
    });
}

export async function addShopAttachment(req, res) {
    try {
        if (req.body?.scope !== undefined) assertAssistantScope(req, req.body.scope);
        const article = await requireArticle(req.params.id);
        const source = shopWebUrl(req.body?.sourceUrl, { stripQuery: true });
        if (req.body?.sourceUrl && !source) throw error(400, "Ungültige HTTPS-Quelle.");
        const displayName = safeName(req.file?.originalname || req.body?.displayName) || "Herstellerlink";
        const base = { shopArticleId: article.id, supplierId: article.supplierId,
            displayName, sourceUrl: source?.href || null, sourceDomain: source?.hostname || null };
        if (!req.file) {
            if (!source) throw error(400, "Datei oder HTTPS-Link fehlt.");
            const dedupeKey = `url:${sha(source.href)}`;
            const linked = await prisma.shopArticleAttachment.upsert({
                where: attachmentKey(article.id, dedupeKey), create: { ...base, dedupeKey, type: "link" }, update: {}
            });
            return res.json(serialize(linked));
        }

        const format = await checkedFormat(req.file, displayName);
        const { mimeType } = format;
        const type = format.type === "pdf" && req.body.type === "manual" ? "manual" : format.type;
        const checksum = sha(req.file.buffer);
        const dedupeKey = `file:${checksum}`;
        const key = attachmentKey(article.id, dedupeKey);
        const existing = await prisma.shopArticleAttachment.findUnique({ where: key, include: attachmentDetails });
        const cover = req.body.cover === "true";
        if (cover && type !== "image") throw error(400, "Nur ein Bild kann Artikelbild werden.");
        const setCover = (db, fileId) => cover && db.shopArticle.updateMany({
            where: { id: article.id, supplierId: article.supplierId }, data: { imageFileId: fileId, imageUrl: null }
        });
        if (existing) {
            await setCover(prisma, existing.fileId);
            return res.json(serialize(existing));
        }

        req.body = { entity: "shop", fileName: displayName, mimeType };
        req.attachShopFile = async (db, file) => {
            const current = await db.shopArticle.findFirst({ where: { id: article.id, supplierId: article.supplierId } });
            if (!current) throw error(409, "Der Shopartikel wurde während des Uploads geändert.");
            const item = await db.shopArticleAttachment.create({
                data: { ...base, type, checksum, dedupeKey, fileId: file.id }, include: attachmentDetails
            });
            await setCover(db, file.id);
            return serialize(item);
        };
        req.findExistingShopAttachment = async () => {
            const duplicate = await prisma.shopArticleAttachment.findUnique({ where: key, include: attachmentDetails });
            if (!duplicate) return null;
            await setCover(prisma, duplicate.fileId);
            return serialize(duplicate);
        };
        return createUpload(req, res);
    } catch (failure) {
        if (!failure.statusCode) console.error("Shop-Anhang:", failure);
        return res.status(failure.statusCode || 500).json({ error: failure.statusCode ? failure.message : "Der Anhang konnte nicht gespeichert werden." });
    }
}

export async function removeShopAttachment(req, res) {
    if (!UUID.test(req.params.id) || !UUID.test(req.params.attachmentId)) return res.status(400).json({ error: "Ungültige Anhang-ID." });
    try {
        const item = await prisma.shopArticleAttachment.findFirst({ where: { id: req.params.attachmentId, shopArticleId: req.params.id } });
        if (!item) return res.status(404).json({ error: "Der Anhang wurde nicht gefunden." });
        if (item.fileId) {
            req.params.fileId = item.fileId;
            return deleteFile(req, res);
        }
        await prisma.shopArticleAttachment.deleteMany({ where: { id: item.id, shopArticleId: req.params.id } });
        return res.json({ success: true });
    } catch (failure) {
        console.error("Shop-Anhang löschen:", failure);
        return res.status(500).json({ error: "Der Anhang konnte nicht entfernt werden." });
    }
}
