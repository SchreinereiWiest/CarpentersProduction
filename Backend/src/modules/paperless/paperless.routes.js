import express from "express";
import multer from "multer";

import { authorizeCustomer } from "../../middleware/resourceAuthorization.middleware.js";
import { authenticate, authorizeRoles, requireFeature } from "../../middleware/auth.middleware.js";
import {
  authorizePaperlessDocument,
  createAssignmentQr,
  deletePaperlessDocument,
  dismissPaperlessDocument,
  getAssignmentOptions,
  getGarageFileDownload,
  getPaperlessStatus,
  importLibraryDocument,
  linkLibraryDocument,
  listLocalDocuments,
  listPaperlessDocuments,
  proxyLibraryDocument,
  proxyLinkedDocument,
  remoteDocumentMetadata,
  saveGaragePdf,
  searchGarageLibrary,
  searchPaperlessLibrary,
  syncPaperlessNow,
  uploadPaperlessDocument,
  dismissLocalDocument,
  unlinkLocalDocument,
  unlinkPaperlessDocument,
  updateLocalDocumentAssignment,
  updatePaperlessAssignee,
  updatePaperlessAssignment
} from "./paperless.controller.js";
import {
  deletePaperlessApiToken,
  getPaperlessSettings,
  rotatePaperlessWebhookSecret,
  savePaperlessSettings,
  testPaperlessConnection
} from "./paperless-settings.controller.js";

import {
  checkCustomerPaperlessAvailability, listCustomerPaperlessUploads, PAPERLESS_UPLOAD_UUID,
  presentCustomerPaperlessUpload, retryCustomerPaperlessUpload, submitCustomerPaperlessUpload
} from "./paperless-customer-upload.service.js";

const router = express.Router();

function customerContext(req, res, next) {
  const id = req.params.customerId;
  if (!PAPERLESS_UPLOAD_UUID.test(id || "")) return res.status(400).json({ message: "Ungültige Kunden-ID." });
  return authorizeCustomer("customerId")(req, res, next);
}

const checkCustomerUploadFeature = (req, res, next) => req.query.customerId === undefined
  ? next()
  : requireFeature("crm")(req, res, next);

function prepareCustomerUpload(req, res, next) {
  if (req.query.customerId === undefined) return next();
  if (typeof req.query.customerId !== "string") return res.status(400).json({ message: "Ungültige Kunden-ID." });
  req.params.customerId = req.query.customerId;
  return customerContext(req, res, next);
}

async function uploadDocument(req, res) {
  if (!req.authorizedCustomer) return uploadPaperlessDocument(req, res);
  const result = await submitCustomerPaperlessUpload(req.file, req.user, req.authorizedCustomer.id, req.body);
  return res.status(result.status === "linked" ? 201 : 202).json({ upload: presentCustomerPaperlessUpload(result) });
}
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    const supported = new Set(["application/pdf", "image/jpeg"]).has(file.mimetype);
    callback(supported ? null : new Error("Nur PDF- und JPEG-Dateien werden unterstützt."), supported);
  }
});
const receiveUpload = (req, res, next) => upload.single("document")(req, res, error => {
  if (!error) return next();
  error.statusCode = error.code === "LIMIT_FILE_SIZE" ? 413 : 415;
  error.code = error.code === "LIMIT_FILE_SIZE" ? "PAPERLESS_UPLOAD_TOO_LARGE" : "PAPERLESS_UPLOAD_TYPE_INVALID";
  return next(error);
});
const receivePdfEdit = (req, res, next) => upload.single("pdf")(req, res, error => {
  if (!error) return next();
  error.statusCode = error.code === "LIMIT_FILE_SIZE" ? 413 : 415;
  error.code = error.code === "LIMIT_FILE_SIZE" ? "GARAGE_PDF_TOO_LARGE" : "GARAGE_PDF_INVALID";
  return next(error);
});
router.use(authenticate);

router.get("/documents/:documentId/content", authorizePaperlessDocument, (req, _res, next) => { req.params.action = "content"; next(); }, proxyLinkedDocument);
router.get("/documents/:documentId/thumbnail", authorizePaperlessDocument, (req, _res, next) => { req.params.action = "thumbnail"; next(); }, proxyLinkedDocument);

router.get("/settings", authorizeRoles("admin"), getPaperlessSettings);
router.put("/settings", authorizeRoles("admin"), savePaperlessSettings);
router.post("/settings/test", authorizeRoles("admin"), testPaperlessConnection);
router.post("/settings/webhook-secret", authorizeRoles("admin"), rotatePaperlessWebhookSecret);
router.delete("/settings/token", authorizeRoles("admin"), deletePaperlessApiToken);

router.use(requireFeature("business-management"), authorizeRoles("admin", "manager"));
router.get("/status", getPaperlessStatus);
router.get("/documents", listPaperlessDocuments);
router.get("/local-documents", listLocalDocuments);
router.post("/sync", syncPaperlessNow);
router.post("/upload", checkCustomerUploadFeature, prepareCustomerUpload, receiveUpload, uploadDocument);
router.get("/customer-uploads/availability", requireFeature("crm"), async (_req, res) => {
  await checkCustomerPaperlessAvailability();
  res.json({ connected: true });
});
router.get("/customer-uploads/:customerId", requireFeature("crm"), customerContext, async (req, res) => {
  res.json({ uploads: await listCustomerPaperlessUploads(req.authorizedCustomer.id) });
});
router.post("/customer-uploads/:customerId/:id/retry", requireFeature("crm"), customerContext, async (req, res) => {
  if (!PAPERLESS_UPLOAD_UUID.test(req.params.id)) return res.status(400).json({ message: "Ungültige Upload-ID." });
  const upload = await retryCustomerPaperlessUpload(req.authorizedCustomer.id, req.params.id);
  return res.json({ upload: presentCustomerPaperlessUpload(upload) });
});
router.get("/assignment-options", getAssignmentOptions);
router.put("/documents/:documentId/assignment", updatePaperlessAssignment);
router.put("/documents/:documentId/assignee", updatePaperlessAssignee);
router.delete("/documents/:documentId/assignment", unlinkPaperlessDocument);
router.post("/documents/:documentId/dismiss", dismissPaperlessDocument);
router.delete("/documents/:documentId", deletePaperlessDocument);
router.put("/local-documents/:fileId/assignment", updateLocalDocumentAssignment);
router.delete("/local-documents/:fileId/assignment", unlinkLocalDocument);
router.post("/local-documents/:fileId/dismiss", dismissLocalDocument);
router.get("/garage-library", searchGarageLibrary);
router.get("/garage-library/:fileId/download", getGarageFileDownload);
router.put("/garage-library/:fileId/content", receivePdfEdit, saveGaragePdf);
router.get("/library", searchPaperlessLibrary);
router.get("/library/:remoteDocumentId/metadata", remoteDocumentMetadata);
router.get("/library/:remoteDocumentId/content", (req, _res, next) => { req.params.action = "content"; next(); }, proxyLibraryDocument);
router.get("/library/:remoteDocumentId/thumbnail", (req, _res, next) => { req.params.action = "thumbnail"; next(); }, proxyLibraryDocument);
router.post("/library/:remoteDocumentId/link", linkLibraryDocument);
router.post("/library/:remoteDocumentId/import", importLibraryDocument);
router.post("/qr", createAssignmentQr);

export default router;
