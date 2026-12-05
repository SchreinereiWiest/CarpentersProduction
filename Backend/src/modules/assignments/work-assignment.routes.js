import express from "express";
import { authenticate } from "../../middleware/auth.middleware.js";
import {
  createAssignment, getAssignment, listAssignments, assignmentOptions, updateAssignment
} from "./work-assignment.controller.js";

const router = express.Router();
router.use(authenticate);
router.get("/options", assignmentOptions);
router.get("/", listAssignments);
router.post("/", createAssignment);
router.get("/:id", getAssignment);
router.patch("/:id", updateAssignment);
export default router;
