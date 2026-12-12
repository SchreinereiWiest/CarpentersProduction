import express from "express";
import prisma from "../../infrastructure/database/prisma.js";
import { authenticate, authorizeRoles, requireFeature } from "../../middleware/auth.middleware.js";
import { createPraxisService } from "./praxis.service.js";

const router = express.Router();
const praxis = createPraxisService(prisma);

router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
}, authenticate, requireFeature("work-preparation"), authorizeRoles("user", "manager", "admin"));

router.get("/", async (_req, res) => res.json({ jobs: await praxis.list() }));
router.get("/:id", async (req, res) => res.json({ job: await praxis.get(req.params.id) }));
router.post("/", async (req, res) => res.status(201).json({ job: await praxis.create(req.body ?? {}, req.user.id) }));
router.patch("/:id", async (req, res) => res.json({ job: await praxis.update(req.params.id, req.body ?? {}) }));
router.delete("/:id", async (req, res) => {
    await praxis.remove(req.params.id, req.body?.revision);
    res.sendStatus(204);
});

export default router;
