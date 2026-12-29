import express from "express";

import { getMaterials, createMaterial, deleteMaterial, releaseMaterial, updateMaterial, updateMaterialQuantity } from "./storage.controller.js";
import { authenticate, authorizeRoles, requireFeature } from "../../middleware/auth.middleware.js";

const router = express.Router();
router.use(authenticate, requireFeature("work-preparation"));

router.post("/create", createMaterial);

router.get("/get", getMaterials);

router.post("/:id/release", requireFeature("shop"), releaseMaterial);

router.put("/:id", authorizeRoles("admin", "manager"), updateMaterial);

router.delete("/:id", authorizeRoles("admin", "manager"), deleteMaterial);

router.patch("/:id/quantity", authorizeRoles("admin", "manager"), updateMaterialQuantity);

export default router;
