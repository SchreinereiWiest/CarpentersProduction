import cors from "cors";
import cookieParser from "cookie-parser";
import express from "express";

import { allowedOrigins } from "./config/security.js";
import { verifyCsrfToken, verifyRequestOrigin } from "./middleware/csrf.middleware.js";
import authRoutes from "./modules/auth/auth.routes.js";
import projectRoutes from "./modules/projects/project.routes.js";
import praxisRoutes from "./modules/praxis/praxis.routes.js";
import customerRoutes from "./modules/customers/customer.routes.js";
import fileRoutes from "./modules/files/file.routes.js";
import inventoryRoutes from "./modules/inventory/storage.routes.js";
import licenseRoutes from "./modules/licensing/license.routes.js";
import managementRoutes from "./modules/management/management.routes.js";
import purchasingRoutes from "./modules/purchasing/shop.routes.js";
import settingsRoutes from "./modules/settings/settings.routes.js";
import timeRoutes from "./modules/time-tracking/time.routes.js";
import userRoutes from "./modules/users/user.routes.js";
import storageAdminRoutes from "./modules/storage-admin/storage-admin.routes.js";
import measurementOcrRoutes from "./modules/measurement-ocr/measurement-ocr.routes.js";
import measurementOcrInternalRoutes from "./modules/measurement-ocr/measurement-ocr.internal.routes.js";
import calendarRoutes from "./modules/calendar/calendar.routes.js";
import paperlessRoutes from "./modules/paperless/paperless.routes.js";
import paperlessWebhookRoutes from "./modules/paperless/paperless-webhook.routes.js";
import paperlessInternalRoutes from "./modules/paperless/paperless-internal.routes.js";
import contactHistoryRoutes from "./modules/contact-history/contact-history.routes.js";
import freePbxWebhookRoutes from "./modules/contact-history/freepbx-webhook.routes.js";
import dashboardRoutes from "./modules/dashboard/dashboard.routes.js";
import workAssignmentRoutes from "./modules/assignments/work-assignment.routes.js";
import onboardingRoutes from "./modules/onboarding/onboarding.routes.js";
import eticketRoutes from "./modules/etickets/eticket.routes.js";
import commercialRoutes from "./modules/commercial/commercial.routes.js";
import { createServiceRouter } from "./modules/integration-api/service.router.js";
import { pairingAdminRouter } from "./modules/integration-api/pairing/admin.router.js";
import { integrationAdminRouter } from "./modules/integration-api/admin.router.js";

export function createApp() {
  const app = express();

  app.set("trust proxy", 1);
  app.use("/api/service/v1", createServiceRouter());
  app.use(["/api/pairing", "/api/identity"], (_req, res) => res.sendStatus(404));
  app.use((req, res, next) => {
    if (process.env.NODE_ENV === "production" && !req.secure) {
      return res.status(426).json({ message: "HTTPS required" });
    }
    return next();
  });
  app.use(cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true
  }));
  app.use(express.json({ limit: "20mb" }));
  app.use(express.urlencoded({ limit: "20mb", extended: true }));
  app.use(cookieParser());
  // Worker callbacks use a dedicated shared secret and do not carry browser
  // cookies, Origin or CSRF headers. Mount them before browser request guards.
  app.use("/api/internal/measurement-ocr", measurementOcrInternalRoutes);
  app.use("/api/internal/paperless", paperlessInternalRoutes);
  app.use("/api/integrations/paperless", paperlessWebhookRoutes);
  app.use("/api/integrations/freepbx", freePbxWebhookRoutes);
  app.use(verifyRequestOrigin);
  app.use(verifyCsrfToken);

  app.use("/api/auth", authRoutes);
  app.use("/api/customers", customerRoutes);
  app.use("/api/projects", projectRoutes);
  app.use("/api/praxis", praxisRoutes);
  app.use("/api/files", fileRoutes);
  app.use("/api/materials", inventoryRoutes);
  app.use("/api/time", timeRoutes);
  app.use("/api/user", userRoutes);
  app.use("/api/settings/integrations/pairings", pairingAdminRouter);
  app.use("/api/settings/integrations", integrationAdminRouter);
  app.use("/api/settings", settingsRoutes);
  app.use("/api/shop", purchasingRoutes);
  app.use("/api/management", managementRoutes);
  app.use("/api/license", licenseRoutes);
  app.use("/api/storage-admin", storageAdminRoutes);
  app.use("/api/measurement-ocr", measurementOcrRoutes);
  app.use("/api/calendar", calendarRoutes);
  app.use("/api/paperless", paperlessRoutes);
  app.use("/api/contact-history", contactHistoryRoutes);
  app.use("/api/dashboard", dashboardRoutes);
  app.use("/api/work-assignments", workAssignmentRoutes);
  app.use("/api/onboarding", onboardingRoutes);
  app.use("/api/etickets", eticketRoutes);
  app.use("/api/commercial", commercialRoutes);

  app.use((error, _req, res, _next) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const status = Number(error?.statusCode) || 500;
    if (status >= 500) console.error(error);
    res.status(status).json({
      error: error?.code || "INTERNAL_SERVER_ERROR",
      message: status >= 500 ? "Internal server error" : error.message
    });
  });

  return app;
}

export default createApp();
