import express from "express";
import prisma from "../../infrastructure/database/prisma.js";

import {createUpload, createDownloadUrl, deleteFile, streamFileContent} from "../../middleware/upload.middleware.js";
import { authenticate, authorizeRoles, requireFeature } from "../../middleware/auth.middleware.js";
import { authorizeFile, authorizeUploadTarget } from "../../middleware/resourceAuthorization.middleware.js";
import { subscribeToFileChanges } from "./file-change-events.service.js";

import multer from "multer";

const upload = multer({
    storage: multer.memoryStorage()
});

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const canManageCrmFiles = req => ["admin", "manager"].includes(req.user?.role) && req.license?.features?.includes("crm");
const CUSTOMER_FILE_LIMIT = 50 * 1024 * 1024;
const customerUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: CUSTOMER_FILE_LIMIT, files: 1 } });

const receiveUpload = (req, res, next) => {
    const parser = req.query.entity === "customer" ? customerUpload : upload;
    parser.single("file")(req, res, error => {
        if (error?.code === "LIMIT_FILE_SIZE") {
            return res.status(413).json({ message: "Kundendateien dürfen höchstens 50 MB groß sein." });
        }
        next(error);
    });
};

const validateCustomerUpload = (req, res, next) => {
    if (req.body?.entity !== "customer") return next();
    if (typeof req.body.entityId !== "string" || !uuid.test(req.body.entityId)) {
        return res.status(400).json({ message: "Ungültige Kunden-ID." });
    }
    if (!req.file?.size) return res.status(400).json({ message: "Bitte eine Datei auswählen, die Inhalt hat." });
    if (req.file.size > CUSTOMER_FILE_LIMIT) return res.status(413).json({ message: "Kundendateien dürfen höchstens 50 MB groß sein." });
    if (req.body.requestId !== undefined && (typeof req.body.requestId !== "string" || !uuid.test(req.body.requestId))) {
        return res.status(400).json({ message: "Ungültige Upload-ID." });
    }
    if (req.body.projectId !== undefined) return res.status(400).json({ message: "Kundendateien werden direkt dem Kunden zugeordnet." });
    const fileName = (typeof req.body.fileName === "string" ? req.body.fileName.trim() : "") || req.file.originalname;
    if (fileName.length > 240 || /[\u0000-\u001f\u007f/\\]/.test(fileName)) {
        return res.status(400).json({ message: "Der Anzeigename ist ungültig oder länger als 240 Zeichen." });
    }
    req.body.fileName = fileName;
    req.body.originalName = typeof req.body.originalName === "string" ? req.body.originalName.slice(0, 240) : req.file.originalname;
    req.body.mimeType = req.file.mimetype;
    next();
};

const shopImageUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, callback) => {
        const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
        callback(allowedTypes.has(file.mimetype) ? null : new Error("Unsupported shop image type"), allowedTypes.has(file.mimetype));
    }
});

const projectAttachmentUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, callback) => {
        const allowedTypes = new Set(["image/jpeg", "application/pdf"]);
        const allowed = allowedTypes.has(file.mimetype);
        callback(allowed ? null : new Error("Only JPEG and PDF attachments are supported"), allowed);
    }
});

const projectImportAssetUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, callback) => {
        const allowedTypes = new Set([
            "image/jpeg",
            "image/png",
            "image/webp",
            "application/pdf"
        ]);
        const allowed = allowedTypes.has(file.mimetype);
        callback(allowed ? null : new Error("Unsupported project import asset type"), allowed);
    }
});

const PROJECT_IMPORT_CATEGORIES = Object.freeze({
    home: "project-home-image",
    "measurement-image": "measurement-image",
    "measurement-plan": "measurement-plan"
});

const router = express.Router();

const requireUploadModule = (req, res, next) => {
    if (req.body?.entity === "customer" && canManageCrmFiles(req)) {
        return requireFeature("crm")(req, res, next);
    }
    const feature = req.body?.entity === "shop"
        ? "shop"
        : req.body?.entity === "management"
            ? "business-management"
            : "work-preparation";
    return requireFeature(feature)(req, res, next);
};

const requireAuthorizedFileModule = (req, res, next) => {
    const category = req.authorizedFile?.category;
    if (req.authorizedFile?.customer && !req.authorizedFile.project && !category && canManageCrmFiles(req)) {
        return requireFeature("crm")(req, res, next);
    }
    const feature = category === "management-document"
        ? "business-management"
        : category === "shop"
            ? "shop"
            : "work-preparation";
    return requireFeature(feature)(req, res, next);
};

router.get("/events", authenticate, subscribeToFileChanges);

router.post(
    '/management-document', authenticate, requireFeature("business-management"), authorizeRoles('admin', 'manager'),
    projectAttachmentUpload.single('file'),
    (req, _res, next) => { req.body.entity = 'management'; req.uploadCategory = 'management-document'; next(); },
    createUpload
);

router.post("/upload", authenticate, receiveUpload, requireUploadModule, validateCustomerUpload, authorizeUploadTarget, createUpload);

router.post(
    "/project-import-asset",
    authenticate,
    requireFeature("work-preparation"),
    authorizeRoles("admin", "manager"),
    projectImportAssetUpload.single("file"),
    (req, res, next) => {
        const category = PROJECT_IMPORT_CATEGORIES[req.body.target];
        if (!category) {
            return res.status(400).json({ message: "Invalid project import target" });
        }
        req.body.entity = "project";
        req.uploadCategory = category;
        next();
    },
    authorizeUploadTarget,
    createUpload
);

router.post(
    "/project-attachment",
    authenticate,
    requireFeature("work-preparation"),
    authorizeRoles("admin", "manager"),
    projectAttachmentUpload.single("file"),
    (req, _res, next) => {
        req.body.entity = "project";
        req.uploadCategory = "production-attachment";
        next();
    },
    authorizeUploadTarget,
    createUpload
);

router.post(
    "/shop-image",
    authenticate,
    requireFeature("shop"),
    authorizeRoles("admin", "manager"),
    shopImageUpload.single("file"),
    (req, _res, next) => {
        req.body.entity = "shop";
        next();
    },
    createUpload
);

router.get("/download/:id", authenticate, authorizeFile("id", { allowSharedShop: true }), requireAuthorizedFileModule, createDownloadUrl);
router.get("/content/:id", authenticate, authorizeFile("id", { allowSharedShop: true }), requireAuthorizedFileModule, streamFileContent);

router.delete(
    "/delete/:fileId",
    authenticate,
    authorizeFile("fileId"),
    requireAuthorizedFileModule,
    (req, res, next) => {
        const isProductionAttachment = req.authorizedFile.category === "production-attachment";
        const canEditAttachments = ["admin", "manager"].includes(req.user.role);
        if (isProductionAttachment && !canEditAttachments) {
            return res.status(403).json({ message: "Not authorized" });
        }
        next();
    },
    deleteFile
);

export default router;
