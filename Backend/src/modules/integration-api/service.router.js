import { randomUUID } from "node:crypto";
import express from "express";
import prisma from "../../infrastructure/database/prisma.js";
import { runWithTenant } from "../../infrastructure/database/tenant-context.js";
import { assertActiveLicense, LicenseError } from "../licensing/services/index.js";
import { writeIntegrationAudit } from "./audit.js";
import { getPrivatePeer } from "./pairing/protocol.js";
import { pairedTransportAllows } from "./pairing/store.js";
import { digest, parseCredential, verifyCredential, verifyDelegation } from "./credentials.js";
import { dispatchBusinessOperation } from "./business.js";
import { ARTIFACT_HEADER_BYTES, MAX_ARTIFACT_BYTES } from "./artifacts.js";
import { MUTATION_OPERATIONS } from "./contracts.js";
import { cancelRunDrafts, validateMutationRequest } from "./mutations.js";
import { ServiceError, validInput } from "./input.js";
import {
  classifyOutput, DEADLINE_MS, evaluateScope, MAX_BODY_BYTES, OPERATIONS, POLICY_VERSION,
  serviceAudience, serviceEnabled, SERVICE_FEATURE
} from "./policy.js";

const RUN_CANCELLATION_TTL_MS = 90 * 86_400_000;
const paths = new Map(Object.entries(OPERATIONS).map(([id, op]) => [`${op.method} ${op.path}`, id]));
const forbiddenHeaders = ["cookie", "origin", "sec-fetch-site", "x-user-id", "x-tenant-id", "x-role", "x-run-id", "x-step-id"];
const isEmptyObject = value => Boolean(value && typeof value === "object" && !Array.isArray(value) && !Object.keys(value).length);
const denied = (status, code) => ({ status, code });

async function consumeTokenRequest(db, token, now, markUsed = true) {
  const newWindow = !token.windowStartedAt || now - token.windowStartedAt >= 60_000;
  const count = newWindow ? 1 : token.windowCount + 1;
  if (count > token.requestsPerMinute + 1) return { limited: true, log: false };
  await db.apiToken.update({
    where: { id: token.id },
    data: {
      windowStartedAt: newWindow ? now : token.windowStartedAt,
      windowCount: count,
      lastUsedAt: markUsed ? now : undefined
    },
    select: { id: true }
  });
  return { limited: count > token.requestsPerMinute, log: true, newWindow };
}

async function resolveActor(db, { service, token, proof, operation, bodyHash, now }) {
  const claims = verifyDelegation(proof, { service, token, operation, bodyHash, now });
  if (!claims) return { reason: "DELEGATION_INVALID" };
  const binding = await db.externalIdentityBinding.findFirst({
    where: { serviceAccountId: service.id, subject: claims.sub, revokedAt: null },
    select: { id: true, memberUserId: true }
  });
  if (!binding) return { claims, reason: "DELEGATION_INVALID" };

  // Serialize cancellations and execution across all tokens using this identity.
  await db.$queryRaw`
    SELECT id FROM external_identity_bindings
    WHERE tenant_id = ${service.tenantId}::uuid AND id = ${binding.id}::uuid FOR UPDATE
  `;
  const member = await db.tenantMembership.findFirst({
    where: {
      tenantId: service.tenantId, userId: binding.memberUserId,
      isActive: true, user: { isActive: true, deletedAt: null }
    },
    select: { id: true, userId: true, role: true }
  });
  if (!member) return { claims, reason: "DELEGATION_INVALID" };
  const actor = { id: member.userId, membershipId: member.id, role: member.role };

  const currentTime = new Date();
  const expiresAt = new Date(claims.exp * 1000);
  if (expiresAt <= currentTime) return { claims, actor, reason: "DELEGATION_INVALID" };

  await db.serviceDelegationNonce.deleteMany({ where: { tokenId: token.id, expiresAt: { lte: currentTime } } });
  const nonce = await db.serviceDelegationNonce.createMany({
    data: { tokenId: token.id, nonce: claims.jti, expiresAt }, skipDuplicates: true
  });
  if (!nonce.count) return { claims, actor, reason: "DELEGATION_REPLAY" };

  const cancelled = await db.serviceCancelledRun.findFirst({
    where: { bindingId: binding.id, runId: claims.run, expiresAt: { gt: currentTime } }, select: { runId: true }
  });
  if (cancelled) return { claims, actor, bindingId: binding.id, reason: "RUN_CANCELLED" };
  return { claims, actor, bindingId: binding.id };
}

async function execute(db, { credentials, operation, proof, bodyHash, body, signal, requestId, privatePeer }) {
  const lookup = await db.apiToken.findUnique({
    where: { id: credentials.id }, select: { verifier: true, serviceAccountId: true }
  });
  if (!verifyCredential(credentials.raw, lookup?.verifier)) return denied(401, "INVALID_CREDENTIALS");

  // Always lock the account before the token. Administrative changes take the same locks.
  await db.$queryRaw`
    SELECT id FROM service_accounts
    WHERE tenant_id = ${credentials.tenantId}::uuid AND id = ${lookup.serviceAccountId}::uuid FOR SHARE
  `;
  await db.$queryRaw`
    SELECT id FROM api_tokens
    WHERE tenant_id = ${credentials.tenantId}::uuid AND id = ${credentials.id}::uuid FOR UPDATE
  `;
  const service = await db.serviceAccount.findUnique({ where: { id: lookup.serviceAccountId } });
  const token = await db.apiToken.findUnique({
    where: { id: credentials.id },
    select: { id: true, scopes: true, grantVersion: true, revokedAt: true, expiresAt: true,
      requestsPerMinute: true, windowStartedAt: true, windowCount: true, pairingId: true, peerFingerprint: true }
  });
  const now = new Date();
  let context = {};
  const audit = (result, reason) => writeIntegrationAudit(db, {
    action: "access", serviceId: lookup.serviceAccountId, tokenId: credentials.id, operation, requestId,
    actorId: context.actor?.id, runId: context.claims?.run, stepId: context.claims?.step, result, reason
  });
  if (!service || !token || !service.active || service.audience !== serviceAudience()
      || token.revokedAt || token.expiresAt <= now) {
    if (token && (await consumeTokenRequest(db, token, now, false)).newWindow) await audit("denied", "CREDENTIAL_INACTIVE");
    return denied(401, "INVALID_CREDENTIALS");
  }

  if (token.pairingId) {
    const pairing = privatePeer && await db.servicePairing.findUnique({ where: { id: token.pairingId } });
    if (pairing?.target !== "harness" || !pairedTransportAllows(pairing, service, token, privatePeer, now)) {
      return denied(401, "INVALID_CREDENTIALS");
    }
  }

  const rate = await consumeTokenRequest(db, token, now);
  if (rate.limited) {
    if (rate.log) await audit("denied", "RATE_LIMITED");
    return denied(429, "RATE_LIMITED");
  }

  const tenant = await db.tenant.findUnique({ where: { id: credentials.tenantId } });
  if (tenant?.status !== "active") {
    await audit("denied", "TENANT_INACTIVE");
    return denied(401, "INVALID_CREDENTIALS");
  }

  let license;
  try {
    license = await assertActiveLicense(tenant, { refresh: true, signal, database: db, strictStatus: true });
  } catch (error) {
    if (!(error instanceof LicenseError)) throw error;
    await audit("denied", "LICENSE_REQUIRED");
    return denied(error.statusCode >= 500 ? 503 : 403, "LICENSE_REQUIRED");
  }
  if (!license.features.includes(SERVICE_FEATURE)) {
    await audit("denied", "LICENSE_REQUIRED");
    return denied(403, "LICENSE_REQUIRED");
  }
  signal.throwIfAborted();

  if (service.mode === "delegated") {
    context = await resolveActor(db, { service, token, proof, operation, bodyHash, now: new Date() });
    if (context.reason && !(context.reason === "RUN_CANCELLED" && operation === "integration.mutation.status")) {
      await audit("denied", context.reason);
      return denied(context.reason === "DELEGATION_INVALID" ? 401 : 409, context.reason);
    }
  } else if (proof !== undefined) {
    await audit("denied", "DELEGATION_UNEXPECTED");
    return denied(400, "DELEGATION_UNEXPECTED");
  }

  const evaluation = { service, token, license, actor: context.actor, now: new Date() };
  const reason = evaluateScope(operation, evaluation);
  if (reason) {
    await audit("denied", reason);
    return denied(403, "OPERATION_FORBIDDEN");
  }
  signal.throwIfAborted();

  return runWithTenant({
    tenantId: credentials.tenantId, userId: context.actor?.id, membershipId: context.actor?.membershipId,
    role: context.actor?.role, serviceId: service.id,
    tokenId: token.id, runId: context.claims?.run, stepId: context.claims?.step, requestId
  }, async () => {
    let payload;
    if (operation === "integration.capabilities.read") {
      const operations = Object.entries(OPERATIONS)
        .filter(([id]) => !evaluateScope(id, evaluation))
        .map(([id, descriptor]) => ({
          id, method: descriptor.method, path: descriptor.path, delegationRequired: service.mode === "delegated"
        }));
      payload = { version: "1", policyVersion: POLICY_VERSION, operations };
      if (!evaluateScope("integration.mutation.prepare", evaluation)) {
        payload.mutations = Object.entries(MUTATION_OPERATIONS).filter(([id]) => !evaluateScope(id, evaluation))
          .map(([id, descriptor]) => ({ id, risk: descriptor.risk }));
      }
    } else if (operation === "integration.connection.verify") {
      const verifiedAt = new Date();
      await db.apiToken.update({ where: { id: token.id }, data: { lastVerifiedAt: verifiedAt }, select: { id: true } });
      payload = { version: "1", status: "verified", mode: service.mode, verifiedAt };
    } else if (operation === "integration.run.cancel") {
      await db.serviceCancelledRun.deleteMany({ where: { bindingId: context.bindingId, expiresAt: { lte: new Date() } } });
      await db.serviceCancelledRun.create({
        data: { bindingId: context.bindingId, runId: context.claims.run,
          expiresAt: new Date(now.getTime() + RUN_CANCELLATION_TTL_MS) },
        select: { runId: true }
      });
      await cancelRunDrafts(db, context);
      payload = { version: "1", status: "cancelled" };
    } else {
      try {
        payload = await dispatchBusinessOperation(db, {
          ...context, service, token, license, requestId, signal,
          can: id => !evaluateScope(id, { ...evaluation, now: new Date() })
        }, operation, body);
      } catch (error) {
        const status = error.status ?? error.statusCode;
        if (!(error instanceof ServiceError) && ![400, 403, 404, 409, 413, 415, 424, 503].includes(status)) throw error;
        const code = error instanceof ServiceError ? error.code
          : ({ 400: "INVALID_INPUT", 403: "OPERATION_FORBIDDEN", 404: "RESOURCE_NOT_FOUND", 409: "VERSION_CONFLICT", 413: "PAYLOAD_TOO_LARGE", 415: "UNSUPPORTED_MEDIA_TYPE", 424: "DOCUMENT_SOURCE_UNAVAILABLE", 503: "BUSY" })[status];
        await audit("denied", code);
        return denied(status, code);
      }
    }
    const response = { ...payload, dataPolicy: classifyOutput(OPERATIONS[operation].dataClass ?? "INTERNAL", operation) };
    if (Buffer.byteLength(JSON.stringify(response)) > 128 * 1024) {
      await audit("denied", "RESULT_TOO_LARGE");
      return denied(413, "RESULT_TOO_LARGE");
    }
    await audit("allowed");
    return { status: 200, payload: response };
  });
}

export function createServiceRouter({ privateTransport = false } = {}) {
  const router = express.Router();
  const parseJson = express.json({
    limit: MAX_BODY_BYTES, inflate: false,
    verify(req, _res, buffer) { req.serviceBodyHash = digest(buffer); }
  });
  const parseBinary = express.raw({
    limit: MAX_ARTIFACT_BYTES + ARTIFACT_HEADER_BYTES, inflate: false,
    verify(req, _res, buffer) { req.serviceBodyHash = digest(buffer); }
  });
  let activeRequests = 0;
  let activeUploads = 0;
  const errorResponse = (res, status, code) => res.status(status).json({ error: { code, requestId: res.locals.requestId } });

  router.use((req, res, next) => {
    res.locals.requestId = randomUUID();
    res.set({ "Cache-Control": "no-store", "X-Request-Id": res.locals.requestId });
    if (req.baseUrl !== "/api/service/v1") return errorResponse(res, 404, "OPERATION_NOT_FOUND");
    if (!serviceEnabled() || (!privateTransport && process.env.SERVICE_API_REQUIRE_PRIVATE === "true")) {
      return errorResponse(res, 404, "API_DISABLED");
    }
    const privatePeer = privateTransport ? getPrivatePeer(req) : null;
    if (privateTransport && !privatePeer) return errorResponse(res, 401, "INVALID_CREDENTIALS");
    const trustedProxyTls = process.env.SERVICE_API_TRUST_TLS_PROXY === "true" && req.secure;
    if (process.env.NODE_ENV === "production" && !req.socket.encrypted && !trustedProxyTls) {
      return errorResponse(res, 426, "HTTPS_REQUIRED");
    }
    if (forbiddenHeaders.some(header => req.get(header) !== undefined)) return errorResponse(res, 400, "INVALID_HEADERS");
    if (req.url.includes("?")) return errorResponse(res, 400, "INVALID_INPUT");
    const operation = paths.get(`${req.method} ${req.path}`);
    if (!operation) return errorResponse(res, 404, "OPERATION_NOT_FOUND");
    const credentials = req.headersDistinct.authorization?.length === 1 ? parseCredential(req.get("authorization")) : null;
    if (!credentials) return errorResponse(res, 401, "INVALID_CREDENTIALS");
    const binary = OPERATIONS[operation].binary;
    const maximum = binary ? MAX_ARTIFACT_BYTES + ARTIFACT_HEADER_BYTES : MAX_BODY_BYTES;
    if (Number(req.get("content-length")) > maximum) return errorResponse(res, 413, "PAYLOAD_TOO_LARGE");

    if (req.method === "GET" && (Number(req.get("content-length")) > 0 || req.get("transfer-encoding"))) {
      return errorResponse(res, 400, "INVALID_INPUT");
    }
    if (req.method === "POST" && !req.is(binary ? "application/octet-stream" : "application/json")) return errorResponse(res, 415, "UNSUPPORTED_MEDIA_TYPE");
    if (activeRequests >= 32 || (binary && activeUploads >= 4)) return errorResponse(res, 503, "BUSY");

    activeRequests++;
    if (binary) activeUploads++;
    const abort = new AbortController();
    const timeout = setTimeout(() => {
      abort.abort();
      if (!res.headersSent) {
        res.set("Connection", "close");
        errorResponse(res, 504, "DEADLINE_EXCEEDED");
      }
    }, DEADLINE_MS);
    res.once("close", () => abort.abort());

    const finish = () => {
      clearTimeout(timeout);
      activeRequests--;
      if (binary) activeUploads--;
    };
    const handler = async error => {
      try {
        if (abort.signal.aborted) return;
        if (error) return next(error);
        if (req.method === "POST") {
          const schema = OPERATIONS[operation].input;
          const validationBody = operation === "integration.mutation.prepare" && req.body ? { ...req.body, args: {} } : req.body;
          const valid = binary ? Buffer.isBuffer(req.body)
            : schema ? validInput(schema, validationBody) && validateMutationRequest(operation, req.body) : isEmptyObject(req.body);
          if (!req.serviceBodyHash || !valid) return errorResponse(res, 400, "INVALID_INPUT");
        }
        const result = await runWithTenant({ tenantId: credentials.tenantId }, () => prisma.$transaction(
          db => execute(db, {
            credentials, operation, privatePeer, body: req.body, bodyHash: req.serviceBodyHash ?? digest(""),
            proof: req.get("x-cp-delegation"), signal: abort.signal, requestId: res.locals.requestId
          }),
          { maxWait: 1000, timeout: 4000 }
        ));
        if (abort.signal.aborted) return;
        if (result.code) {
          if (result.status === 429) res.set("Retry-After", "60");
          return errorResponse(res, result.status, result.code);
        }
        return res.status(result.status).json(result.payload);
      } catch (err) {
        if (!abort.signal.aborted) next(err);
      } finally {
        finish();
      }
    };
    if (req.method === "GET") return handler();
    (binary ? parseBinary : parseJson)(req, res, handler);
  });

  router.use((error, _req, res, _next) => {
    if (res.headersSent) return res.destroy();
    if (error.type === "entity.too.large") return errorResponse(res, 413, "PAYLOAD_TOO_LARGE");
    if (error.status === 415) return errorResponse(res, 415, "UNSUPPORTED_MEDIA_TYPE");
    if (error.status === 400) return errorResponse(res, 400, "INVALID_INPUT");
    if (error.code === "P2028") return errorResponse(res, 504, "DEADLINE_EXCEEDED");
    console.error("Service API request failed", { requestId: res.locals.requestId });
    return errorResponse(res, 500, "INTERNAL_ERROR");
  });

  return router;
}
