import { Router } from "express";
import { authorizeProject } from "../../../middleware/resourceAuthorization.middleware.js";
import {
  changePreflightFinding, createPreflightRun, deletePreflightRun, getApprovedProductionDocuments, getPreflight, getPreflightProfileSuggestion, getPreflightRun,
  releasePreflightRun, restorePreflightSnapshot, savePreflightProfile
} from "./service.js";

const router = Router();
router.use("/:id/preflight", authorizeProject());

router.get("/:id/preflight", async (req, res) => {
  res.set("Cache-Control", "no-store").json(await getPreflight(req.params.id, req.user, req.query.view === "cabinet"));
});
router.get("/:id/preflight/profile-suggestion", async (req, res) => {
  res.set("Cache-Control", "no-store").json(await getPreflightProfileSuggestion(req.params.id, req.user));
});
router.put("/:id/preflight/profile", async (req, res) => {
  res.json(await savePreflightProfile(req.params.id, req.user, req.body, req.get("X-Preflight-Profile-Revision")));
});
router.post("/:id/preflight/runs", async (req, res) => {
  res.status(201).json(await createPreflightRun(req.params.id, req.user));
});
router.get("/:id/preflight/runs/:runId", async (req, res) => {
  res.set("Cache-Control", "no-store").json(await getPreflightRun(req.params.id, req.user, req.params.runId));
});
router.post("/:id/preflight/runs/:runId/findings/:index/confirmation", async (req, res) => {
  const index = /^\d+$/.test(req.params.index) ? Number(req.params.index) : -1;
  res.json(await changePreflightFinding(req.params.id, req.user, req.params.runId, index, req.body));
});
router.post("/:id/preflight/runs/:runId/release", async (req, res) => {
  res.json(await releasePreflightRun(req.params.id, req.user, req.params.runId, req.body?.reason));
});
router.post("/:id/preflight/runs/:runId/restore", async (req, res) => {
  await restorePreflightSnapshot(req.params.id, req.user, req.params.runId, req.body?.revision);
  res.sendStatus(204);
});
router.delete("/:id/preflight/runs/:runId", async (req, res) => {
  await deletePreflightRun(req.params.id, req.user, req.params.runId);
  res.sendStatus(204);
});
router.get("/:id/preflight/release", async (req, res) => {
  res.set("Cache-Control", "no-store").json(await getApprovedProductionDocuments(req.params.id, req.user));
});
export default router;
