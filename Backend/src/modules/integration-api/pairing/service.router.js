import { randomUUID } from "node:crypto";
import express from "express";
import prisma from "../../../infrastructure/database/prisma.js";
import { runWithTenant } from "../../../infrastructure/database/tenant-context.js";
import { digest, normalizeDelegationKey, parseCredential, verifyCredential } from "../credentials.js";
import { POLICY_VERSION, serviceEnabled } from "../policy.js";
import { issueIntegrationToken } from "../token-issuance.js";
import {
  audienceFor, conflict, denied, enrollmentMs, fields, fingerprintPattern, getPrivatePeer, instanceSan, integer, invalid,
  matchesPeer, membershipNonce, membershipPolicyVersion, membershipScope, missing,
  PairingError, pairingEnabled, pairingPath, uuid, verifyPairingProof, version
} from "./protocol.js";
import {
  lockPairing, lockService, meterToken, pairAudit, pairedTransportAllows, pairingTenant, publicStatus,
  rememberNonce, retireNextToken, revokePairing, verifyPairToken
} from "./store.js";

const actions = new Set(["claim", "exchange", "reissue", "verify", "status", "rotate", "recover", "revoke"]);
const reply = (status, error) => ({ status, error });
const data = (body, status = 200) => ({ status, body });
const proofKey = row => ({ publicKey: row.proofKey, keyId: row.proofKeyId });

const dateNow = () => new Date();
function requireKey(value) {
  const key = normalizeDelegationKey(value);
  if (!key) invalid();
  return key;
}

function credentials(req) {
  return req.headersDistinct.authorization?.length === 1 ? parseCredential(req.get("authorization")) : null;
}

function credentialDto(row, service, token, secret) {
  return {
    version, policyVersion: POLICY_VERSION, pairingId: row.id, tenantId: row.tenantId, instanceId: row.instanceId,
    target: row.target, audience: row.audience, serviceId: service.id, issuer: service.issuer,
    serviceGrantVersion: service.grantVersion, tokenId: token.id, tokenGrantVersion: token.grantVersion,
    expiresAt: token.expiresAt, status: row.status, revision: row.version, ...(secret ? { secret } : {}),
    scopes: token.scopes, paths: row.target === "design-suite"
      ? { membership: "/api/identity/v1/membership" }
      : { capabilities: "/api/service/v1/capabilities", verifyConnection: "/api/service/v1/connection/verify" }
  };
}
const audit = (db, row, op, context, args = {}) => pairAudit(db, row, op, { requestId: context.requestId, ...args });

async function claim(db, row, context) {
  const input = fields(context.body, ["code", "challenge", "proofKey", "delegationKey"],
    ["code", "challenge", "proofKey"]);
  if (publicStatus(row) !== "open" || row.attempts >= 8) denied();
  if (typeof input.code !== "string" || input.code.length > 150 || input.challenge !== row.challenge ||
      !verifyCredential(input.code, row.codeVerifier)) {
    await db.servicePairing.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
    if (row.attempts === 7) await audit(db, row, "pairing.claim", context, { result: "denied", reason: "ATTEMPTS_EXHAUSTED" });
    return reply(401, "INVALID_CREDENTIALS");
  }
  const key = requireKey(input.proofKey);
  const delegated = row.mode === "delegated";
  if (delegated !== (input.delegationKey !== undefined)) invalid();
  const delegation = delegated ? requireKey(input.delegationKey) : null;
  if (delegation?.keyId === key.keyId) invalid();
  const proof = verifyPairingProof(context.proof, { ...context, key, pairing: row, operation: "claim" });
  if (!proof) denied();
  await pairingTenant(db, row, context.signal);
  if (!await rememberNonce(db, row.id, proof)) return reply(409, "REPLAY");
  const next = await db.servicePairing.update({ where: { id: row.id }, data: {
    status: "claimed", attempts: 0, codeVerifier: null, clientFingerprint: context.peer.fingerprint,
    proofKey: key.publicKey, proofKeyId: key.keyId, delegationKey: delegation?.publicKey, delegationKeyId: delegation?.keyId,
    version: { increment: 1 }
  } });
  await audit(db, next, "pairing.claim", context);
  return data({ version, pairingId: row.id, status: next.status, revision: next.version }, 202);
}

async function exchange(db, row, service, context, recover) {
  fields(context.body, []);
  if (publicStatus(row) !== (recover ? "provisioned" : "approved") || row.attempts >= 4) conflict();
  if (row.mode === "delegated" && row.delegationKeyId !== service.keyId) conflict();
  let requestsPerMinute = 30;
  if (row.legacyTokenId) {
    const legacy = await db.apiToken.findFirst({ where: { id: row.legacyTokenId, serviceAccountId: service.id, pairingId: null } });
    if (!legacy || legacy.revokedAt || legacy.expiresAt <= dateNow() ||
        !row.scopes.every(scope => legacy.scopes.includes(scope))) conflict();
    requestsPerMinute = Math.min(requestsPerMinute, legacy.requestsPerMinute);
  }
  if (!row.scopes.every(scope => service.scopes.includes(scope))) conflict();
  if (recover) await db.apiToken.updateMany({ where: { id: row.currentTokenId, pairingId: row.id, revokedAt: null },
    data: { revokedAt: dateNow(), grantVersion: { increment: 1 } } });
  const result = await issueIntegrationToken(db, {
    tenantId: row.tenantId, createdById: row.approvedById, serviceAccountId: service.id, name: row.name,
    scopes: row.scopes, requestsPerMinute, expiresInDays: 30, pairingId: row.id, peerFingerprint: row.clientFingerprint
  });
  const next = await db.servicePairing.update({ where: { id: row.id }, data: {
    status: "provisioned", currentTokenId: result.token.id, attempts: { increment: 1 }, version: { increment: 1 }
  } });
  await audit(db, next, recover ? "pairing.reissue" : "pairing.exchange", context, { tokenId: result.token.id });
  return data(credentialDto(next, service, result.token, result.secret), 201);
}

async function rotate(db, row, service, token, context) {
  const input = fields(context.body, ["revision", "expiresInDays", "overlapMinutes", "fingerprint", "delegationKey", "scopes"],
    ["revision", "expiresInDays", "overlapMinutes", "fingerprint"]);
  const expiresInDays = integer(input.expiresInDays, 1, 90);
  const overlapMinutes = integer(input.overlapMinutes, 0, 15);
  if (integer(input.revision, 1, 2_147_483_647) !== row.version) conflict();
  if (typeof input.fingerprint !== "string" || !fingerprintPattern.test(input.fingerprint)) invalid();
  if (row.nextDeadline && row.nextDeadline > dateNow()) conflict();
  const newKey = input.delegationKey === undefined ? null : requireKey(input.delegationKey);
  if (newKey && (row.mode !== "delegated" || newKey.keyId === row.proofKeyId || overlapMinutes !== 0)) invalid();
  if (newKey) await ensureNoDrafts(db, service.id);
  const allowed = row.scopes.filter(scope => service.scopes.includes(scope));
  const requested = input.scopes ?? token.scopes.filter(scope => allowed.includes(scope));
  if (!Array.isArray(requested) || !requested.length || requested.length > allowed.length ||
      new Set(requested).size !== requested.length || !requested.every(scope => allowed.includes(scope))) invalid();
  const reset = await retireNextToken(db, row, dateNow());
  const result = await issueIntegrationToken(db, {
    tenantId: row.tenantId, createdById: row.approvedById, serviceAccountId: service.id, name: token.name,
    scopes: [...requested].sort(),
    requestsPerMinute: token.requestsPerMinute, expiresInDays, pairingId: row.id,
    peerFingerprint: input.fingerprint, rotatedFromId: token.id
  });
  const next = await db.servicePairing.update({ where: { id: row.id }, data: {
    ...reset, nextTokenId: result.token.id, nextDeadline: new Date(Date.now() + enrollmentMs),
    nextOverlapMinutes: overlapMinutes, nextDelegationKey: newKey?.publicKey, nextDelegationKeyId: newKey?.keyId,
    version: { increment: 1 }
  } });
  await audit(db, next, "pairing.rotate", context, { tokenId: result.token.id });
  return data({ ...credentialDto(next, service, result.token, result.secret), status: "rotation-pending", verifyBy: next.nextDeadline }, 201);
}

async function ensureNoDrafts(db, serviceId) {
  if (await db.serviceMutation.findFirst({ where: {
    serviceAccountId: serviceId, status: { in: ["pending", "approved"] }, expiresAt: { gt: dateNow() }
  }, select: { id: true } })) throw new PairingError(409, "APPROVALS_PENDING");
}

async function verifyPair(db, row, service, token, context) {
  fields(context.body, []);
  const now = dateNow();
  let current = row;
  let account = service;
  if (token.id === row.nextTokenId) {
    if (!row.nextDeadline || row.nextDeadline <= now || !service.active) conflict();
    if (row.nextDelegationKey) await ensureNoDrafts(db, service.id);
    // Keep at most one previous generation even during consecutive rotations.
    if (row.previousTokenId) await db.apiToken.updateMany({
      where: { id: row.previousTokenId, pairingId: row.id, revokedAt: null }, data: { revokedAt: now }
    });
    const overlap = row.nextOverlapMinutes ?? 0;
    await db.apiToken.updateMany({ where: { id: row.currentTokenId, pairingId: row.id, revokedAt: null },
      data: { rotatedAt: now, ...(overlap === 0 ? { revokedAt: now } : {}) } });
    if (overlap) await db.$executeRaw`
      UPDATE api_tokens SET expires_at = LEAST(expires_at, ${new Date(+now + overlap * 60_000)}::timestamp)
      WHERE tenant_id = ${row.tenantId}::uuid AND id = ${row.currentTokenId}::uuid
    `;
    if (row.nextDelegationKey) {
      account = await db.serviceAccount.update({ where: { id: service.id }, data: {
        publicKey: row.nextDelegationKey, keyId: row.nextDelegationKeyId, grantVersion: { increment: 1 }
      } });
    }
    current = await db.servicePairing.update({ where: { id: row.id }, data: {
      previousTokenId: overlap ? row.currentTokenId : null, currentTokenId: token.id,
      clientFingerprint: token.peerFingerprint, delegationKey: account.publicKey, delegationKeyId: account.keyId,
      nextTokenId: null, nextDeadline: null, nextOverlapMinutes: null, nextDelegationKey: null, nextDelegationKeyId: null,
      version: { increment: 1 }
    } });
  }
  await db.apiToken.update({ where: { id: token.id }, data: { lastVerifiedAt: now } });
  await audit(db, current, "pairing.verify", context, { tokenId: token.id });
  return data({ ...credentialDto(current, account, token), verifiedAt: now });
}

async function exchangeOperation(db, row, op, context) {
  if (context.peer.san !== `URI:${instanceSan(row.target, row.instanceId)}`) denied();
  if (op === "claim") return claim(db, row, context);
  const state = publicStatus(row);
  if (!["claimed", "approved", "provisioned", "active"].includes(state)) denied();
  const proof = verifyPairingProof(context.proof, { ...context, key: proofKey(row), pairing: row, operation: op });
  if (!proof) denied();
  if (op === "status" && state !== "active" && !context.credentials) {
    fields(context.body, []);
    if (!matchesPeer(context.peer, row, row.clientFingerprint)) denied();
    if (await db.servicePairingNonce.count({ where: { pairingId: row.id, expiresAt: { gt: dateNow() } } }) >= 25) {
      return reply(429, "RATE_LIMITED");
    }
    await pairingTenant(db, row, context.signal);
    if (!await rememberNonce(db, row.id, proof)) return reply(409, "REPLAY");
    return data({ version, pairingId: row.id, status: state, revision: row.version });
  }
  if (!row.serviceAccountId) denied();
  const service = await lockService(db, row.tenantId, row.serviceAccountId);
  const issuing = op === "exchange" || op === "reissue";
  let token;
  if (issuing) {
    if (!matchesPeer(context.peer, row, row.clientFingerprint) || context.credentials) denied();
  } else {
    const accepted = op === "verify" && row.status === "active" ? [row.currentTokenId, row.nextTokenId]
      : op === "status" && row.status === "active" ? [row.currentTokenId, row.previousTokenId] : [row.currentTokenId];
    token = await verifyPairToken(db, row, context.credentials, context.peer, accepted);
    if (!await meterToken(db, token)) return reply(429, "RATE_LIMITED");
  }
  await pairingTenant(db, row, context.signal);
  if (!await rememberNonce(db, row.id, proof)) return reply(409, "REPLAY");
  if (issuing) return exchange(db, row, service, context, op === "reissue");
  if (op === "verify" && ["active", "provisioned"].includes(row.status)) return verifyPair(db, row, service, token, context);
  if (op === "status") {
    fields(context.body, []);
    return data(credentialDto(row, service, token));
  }
  if (op === "revoke") {
    fields(context.body, []);
    if (row.status !== "active" && row.status !== "provisioned") conflict();
    const next = await revokePairing(db, row, "revoked");
    await audit(db, { ...next, serviceAccountId: row.serviceAccountId }, "pairing.self-revoke", context, { tokenId: token.id });
    return data({ version, pairingId: row.id, status: "revoked", revision: next.version });
  }
  if (row.status !== "active" || !service.active) conflict();
  if (op === "rotate") return rotate(db, row, service, token, context);
  fields(context.body, ["revision"]);
  if (integer(context.body.revision, 1, 2_147_483_647) !== row.version || !row.nextTokenId) conflict();
  const next = await db.servicePairing.update({ where: { id: row.id },
    data: { ...await retireNextToken(db, row, dateNow()), version: { increment: 1 } }
  });
  await audit(db, next, "pairing.recover", context, { tokenId: token.id });
  return data(credentialDto(next, service, token));
}

async function resolveMembership(db, tokenCredential, body, nonce, context) {
  const lookup = await db.apiToken.findUnique({
    where: { id: tokenCredential.id }, select: { pairingId: true, verifier: true }
  });
  if (!lookup?.pairingId || !verifyCredential(tokenCredential.raw, lookup.verifier)) denied();
  const row = await lockPairing(db, tokenCredential.tenantId, lookup.pairingId);
  if (row.target !== "design-suite" || !row.serviceAccountId || row.status !== "active") denied();
  await db.$queryRaw`
    SELECT id FROM service_accounts
    WHERE tenant_id = ${row.tenantId}::uuid AND id = ${row.serviceAccountId}::uuid FOR SHARE
  `;
  await db.$queryRaw`
    SELECT id FROM api_tokens WHERE tenant_id = ${row.tenantId}::uuid AND id = ${tokenCredential.id}::uuid FOR UPDATE
  `;
  const service = await db.serviceAccount.findUnique({ where: { id: row.serviceAccountId } });
  const token = await verifyPairToken(db, row, tokenCredential, context.peer, [row.currentTokenId, row.previousTokenId]);
  if (!service?.active || service.mode !== "machine" || !service.scopes.includes(membershipScope) ||
      !token.scopes.includes(membershipScope) || !pairedTransportAllows(row, service, token, context.peer)) denied();
  if (!await meterToken(db, token)) return reply(429, "RATE_LIMITED");
  if (nonce.expiresAt <= dateNow() || !await rememberNonce(db, row.id, nonce)) return reply(409, "REPLAY");
  const { tenantId, userId } = fields(body, ["tenantId", "userId"]);
  uuid(tenantId);
  uuid(userId);
  const member = tenantId === row.tenantId ? await db.tenantMembership.findFirst({
    where: { tenantId: row.tenantId, userId, isActive: true, tenant: { status: "active" },
      role: { in: ["admin", "manager", "user"] }, user: { isActive: true, deletedAt: null } },
    select: { userId: true, role: true }
  }) : null;
  const auditContext = { tokenId: token.id, result: member ? "allowed" : "denied", reason: member ? undefined : "MEMBERSHIP_UNAVAILABLE" };
  await audit(db, row, membershipScope, context, auditContext);
  context.signal.throwIfAborted();
  return member ? data({ tenantId: row.tenantId, userId: member.userId, role: member.role,
    active: true, policyVersion: membershipPolicyVersion }) : reply(404, "MEMBERSHIP_UNAVAILABLE");
}

const forbiddenHeaders = ["cookie", "origin", "sec-fetch-site", "x-user-id", "x-tenant-id", "x-role", "x-cp-delegation",
  "x-forwarded-client-cert", "x-ssl-client-cert", "x-client-cert", "x-forwarded-proto", "forwarded"];
const json = express.json({ limit: 4096, inflate: false, verify(req, _res, bytes) { req.pairingBodyHash = digest(bytes); } });

function privateRouter(handler, path) {
  const router = express.Router({ caseSensitive: true, strict: true });
  let active = 0;
  router.use((req, res, next) => {
    res.locals.requestId = randomUUID();
    res.set({ "Cache-Control": "no-store", "X-Request-Id": res.locals.requestId });
    const peer = getPrivatePeer(req);
    if (!pairingEnabled() || req.baseUrl !== path) return send(res, reply(404, "API_DISABLED"));
    if (!peer || forbiddenHeaders.some(header => req.get(header) !== undefined)) return send(res, reply(401, "INVALID_CREDENTIALS"));
    if (req.url.includes("?")) return send(res, reply(400, "INVALID_INPUT"));
    const discovery = path === pairingPath && req.method === "GET" && req.path === "/discovery";
    if (discovery) {
      if (Number(req.get("content-length") ?? 0) > 0 || req.get("transfer-encoding")) {
        return send(res, reply(400, "INVALID_INPUT"));
      }
    } else {
      if (req.method !== "POST") return send(res, reply(404, "NOT_FOUND"));
      if (!req.is("application/json") || (req.get("content-encoding") ?? "identity") !== "identity") {
        return send(res, reply(415, "UNSUPPORTED_MEDIA_TYPE"));
      }
    }
    if (active >= 16) return send(res, reply(429, "RATE_LIMITED"));
    active++;
    const abort = new AbortController();
    const timeout = setTimeout(() => {
      abort.abort();
      if (!res.headersSent) {
        res.set("Connection", "close");
        send(res, reply(504, "DEADLINE_EXCEEDED"));
      }
    }, 5000);
    res.once("close", () => { abort.abort(); clearTimeout(timeout); active--; });
    req.pairingContext = { peer, signal: abort.signal, requestId: res.locals.requestId };
    next();
  });
  router.use(json);
  handler(router);
  router.use((_req, res) => send(res, reply(404, "NOT_FOUND")));
  router.use((error, req, res, _next) => {
    if (res.headersSent || res.destroyed) return;
    if (error instanceof PairingError) return send(res, reply(error.status, error.code));
    if (error.status === 413) return send(res, reply(413, "PAYLOAD_TOO_LARGE"));
    if (error.status === 400) return send(res, reply(400, "INVALID_INPUT"));
    console.error("Private integration request failed", { requestId: req.pairingContext?.requestId });
    return send(res, reply(503, "DEPENDENCY_UNAVAILABLE"));
  });
  return router;
}

function send(res, result) {
  if (res.headersSent || res.destroyed) return;
  if (result.status === 429) res.set("Retry-After", "60");
  res.status(result.status).json(result.body ?? { error: { code: result.error, requestId: res.locals.requestId } });
}

const txOptions = { maxWait: 1000, timeout: 4200 };
export function createPairingRouter(path) {
  return privateRouter(router => {
    router.get("/discovery", (req, res) => {
      const match = /^URI:urn:cp-pairing:(harness|design-suite):([a-f0-9-]{36})$/.exec(req.pairingContext.peer.san ?? "");
      if (!match) denied();
      const [, target, instanceId] = match;
      uuid(instanceId);
      if (target === "harness" && !serviceEnabled()) throw new PairingError(404, "API_DISABLED");
      send(res, data({
        version, profile: "cp-online-enrollment-v1", target, instanceId,
        purpose: target === "design-suite" ? membershipScope : "carpenters-service-api",
        audience: audienceFor(target, instanceId), tlsClientIssuer: "external",
        status: "available"
      }));
    });
    router.post("/pairings/:tenantId/:pairingId/:operation", async (req, res) => {
      const { operation } = req.params;
      if (!actions.has(operation)) missing();
      const tenantId = uuid(req.params.tenantId);
      const pairingId = uuid(req.params.pairingId);
      const context = { ...req.pairingContext, body: req.body, bodyHash: req.pairingBodyHash,
        proof: req.headersDistinct["x-cp-pairing-proof"]?.length === 1 ? req.get("x-cp-pairing-proof") : undefined,
        credentials: credentials(req) };
      const outcome = await runWithTenant({ tenantId }, () => prisma.$transaction(async db => {
        context.signal.throwIfAborted();
        const result = await exchangeOperation(db, await lockPairing(db, tenantId, pairingId), operation, context);
        context.signal.throwIfAborted();
        return result;
      }, txOptions));
      if (!context.signal.aborted) send(res, outcome);
    });
  }, path);
}

export function createMembershipRouter(path) {
  return privateRouter(router => {
    router.post("/membership", async (req, res) => {
      const token = credentials(req);
      if (!token || !req.pairingContext.peer.san?.startsWith("URI:urn:cp-pairing:design-suite:")) denied();
      const nonce = membershipNonce(req.get("x-cp-request-time"), req.get("x-cp-request-nonce"));
      if (!nonce) denied();
      const context = req.pairingContext;
      const outcome = await runWithTenant({ tenantId: token.tenantId }, () => prisma.$transaction(
        db => resolveMembership(db, token, req.body, nonce, context), txOptions
      ));
      if (!context.signal.aborted) send(res, outcome);
    });
  }, path);
}
