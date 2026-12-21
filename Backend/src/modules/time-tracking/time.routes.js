import { authenticate, requireFeature } from "../../middleware/auth.middleware.js";
import express from "express";
import employeeTimeRoutes from "./employee-time.routes.js";
import {
    assignTimeEntry,
    createGeneratedTimeData,
    deleteTimeEntry,
    getDayEntrys,
    getGeneratedTimeData,
    getOpenEntrys,
    newTime,
    updateTimeEntry
} from "./time.controller.js";
import { authorizeProject, authorizeProjectBody, authorizeTimeEntry, authorizeUserResource } from "../../middleware/resourceAuthorization.middleware.js";

const router = express.Router();
router.use(authenticate);
router.use("/work", (req, res, next) => {
    if (["manager", "admin"].includes(req.user.role) && req.license?.features?.includes("business-management")) return next();
    return requireFeature("work-preparation")(req, res, next);
}, employeeTimeRoutes);
router.use(requireFeature("work-preparation"));

router.get("/day/:date", getDayEntrys);

router.get("/open", getOpenEntrys);

router.post("/new/:id", authorizeProject(), newTime);
router.post("/new", authorizeProjectBody("projectId", { optional: true }), newTime);

router.patch("/:id/assign", authorizeTimeEntry(), assignTimeEntry);

router.patch("/:id", authorizeTimeEntry(), authorizeProjectBody("projectId", { optional: true }), updateTimeEntry);
router.delete("/:id", authorizeTimeEntry(), deleteTimeEntry);

router.post("/uploadWeek/:id/:date", authorizeUserResource(), createGeneratedTimeData);

router.get("/downloadWeek/:id/:date", authorizeUserResource(), getGeneratedTimeData)

export default router;
