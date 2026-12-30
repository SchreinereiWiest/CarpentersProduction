import { readFile } from "node:fs/promises";
import { createServer } from "node:https";
import express from "express";
import { createServiceRouter } from "../service.router.js";
import { membershipPath, pairingEnabled, pairingPath } from "./protocol.js";
import { createMembershipRouter, createPairingRouter } from "./service.router.js";

export function createPrivateApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(pairingPath, createPairingRouter(pairingPath));
  app.use(membershipPath, createMembershipRouter(membershipPath));
  app.use("/api/service/v1", createServiceRouter({ privateTransport: true }));
  app.use((_req, res) => res.sendStatus(404));
  return app;
}

export async function startPrivateIntegrationListener(browserPort) {
  if (!pairingEnabled() && process.env.SERVICE_API_REQUIRE_PRIVATE !== "true") return null;
  const port = Number(process.env.SERVICE_PRIVATE_PORT ?? 5444);
  const files = [process.env.SERVICE_PRIVATE_TLS_KEY_FILE, process.env.SERVICE_PRIVATE_TLS_CERT_FILE,
    process.env.SERVICE_PRIVATE_CLIENT_CA_FILE];
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === browserPort || files.some(value => !value)) {
    throw new Error("Private integrations require a separate port, TLS certificate, key and client CA files");
  }
  const settings = { requestCert: true, rejectUnauthorized: true, minVersion: "TLSv1.2",
    requestTimeout: 7000, headersTimeout: 5000, handshakeTimeout: 5000, maxHeaderSize: 12_288 };
  const load = async () => {
    const [key, cert, ca] = await Promise.all(files.map(path => readFile(path)));
    return { ...settings, key, cert, ca };
  };
  let current = await load();
  const server = createServer(current, createPrivateApp());
  server.maxConnections = 128;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, process.env.SERVICE_PRIVATE_HOST || "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  let reloading = false;
  const timer = setInterval(async () => {
    if (reloading) return;
    reloading = true;
    try {
      const next = await load();
      if (["key", "cert", "ca"].some(key => !next[key].equals(current[key]))) {
        server.setSecureContext(next);
        current = next;
      }
    } catch {
      console.error("Private integration TLS reload failed");
    } finally { reloading = false; }
  }, 30_000).unref();
  server.once("close", () => clearInterval(timer));
  return server;
}
