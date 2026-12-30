import { randomUUID } from "node:crypto";
import express from "express";
import prisma from "../../../infrastructure/database/prisma.js";
import { authenticatePairingAdmin } from "../../../middleware/auth.middleware.js";
import { digest } from "../credentials.js";
import { MUTATION_OPERATIONS } from "../contracts.js";
import { OPERATIONS, POLICY_VERSION } from "../policy.js";
import {
  audienceFor, conflict, enrollmentMs, fields, instanceSan, integer, invalid, makeEnrollment,
  membershipScope, missing, PairingError, pairingEnabled, string, uuid, version
} from "./protocol.js";
import { lockPairing, lockService, pairAudit, pairingTenant, pendingStates, publicStatus, retireNextToken } from "./store.js";

export const pairingAdminRouter = express.Router();
const router = pairingAdminRouter;
const scopesByMode = mode =>
  Object.entries({ ...OPERATIONS, ...MUTATION_OPERATIONS }).filter(([, operation]) => operation.modes.includes(mode)).map(([id]) => id);

router.use((req, res, next) => {
  req.pairingRequestId = randomUUID();
  res.set({ "Cache-Control": "no-store", "X-Request-Id": req.pairingRequestId });
  next();
}, authenticatePairingAdmin);

function dto(row, tokens = []) {
  const current = tokens.find(token => token.id === row.currentTokenId);
  const next = tokens.find(token => token.id === row.nextTokenId);
  const previous = tokens.find(token => token.id === row.previousTokenId);
  return {
    version: row.version, id: row.id, tenantId: row.tenantId, status: publicStatus(row),
    target: row.target, instanceId: row.instanceId, name: row.name, purpose: row.purpose, audience: row.audience,
    mode: row.mode, scopes: row.scopes, clientFingerprint: row.clientFingerprint, proofKeyId: row.proofKeyId,
    delegationKeyId: row.delegationKeyId, exchangeDeadline: row.exchangeDeadline, serviceAccountId: row.serviceAccountId,
    legacyTokenId: row.legacyTokenId, activatedAt: row.activatedAt, cutoverAt: row.cutoverAt, createdAt: row.createdAt,
    current: current ?? null, next: next ?? null, previous: previous ?? null,
    nextDeadline: row.nextDeadline, clientSan: instanceSan(row.target, row.instanceId)
  };
}
const credentialMetadata = {
  id: true, prefix: true, grantVersion: true, expiresAt: true, revokedAt: true, lastUsedAt: true, lastVerifiedAt: true,
  peerFingerprint: true
};
async function summarize(db, rows) {
  const ids = rows.flatMap(row => [row.currentTokenId, row.nextTokenId, row.previousTokenId].filter(Boolean));
  const tokens = ids.length ? await db.apiToken.findMany({ where: { id: { in: ids } }, select: credentialMetadata }) : [];
  return rows.map(row => dto(row, tokens));
}

function metadata(req) { return { actorId: req.user.id, requestId: req.pairingRequestId }; }

router.get("/", async (req, res) => {
  const { after } = fields(req.query, ["after"], []);
  const rows = await prisma.servicePairing.findMany({
    where: after ? { id: { gt: uuid(after) } } : {}, take: 51, orderBy: { id: "asc" }
  });
  const items = await summarize(prisma, rows.slice(0, 50));
  res.json({ enabled: pairingEnabled(), contractVersion: version, policyVersion: POLICY_VERSION,
    tenantId: req.tenant.id, items, nextCursor: rows.length > 50 ? items.at(-1).id : null,
    scopes: { machine: scopesByMode("machine"), delegated: scopesByMode("delegated"), membership: [membershipScope] }
  });
});

router.post("/", async (req, res) => {
  if (!pairingEnabled()) throw new PairingError(404, "API_DISABLED");
  const input = fields(req.body, ["target", "instanceId", "name", "purpose", "mode", "scopes", "legacyTokenId"],
    ["target", "instanceId", "name", "purpose", "mode", "scopes"]);
  const { target, mode } = input;
  if (!["harness", "design-suite"].includes(target) || !["machine", "delegated"].includes(mode)) invalid();
  const instanceId = uuid(input.instanceId);
  const legacyTokenId = input.legacyTokenId === undefined ? null : uuid(input.legacyTokenId);
  if (target === "design-suite" && (mode !== "machine" || legacyTokenId)) invalid();
  const grants = requestedScopes(input.scopes, target, mode);
  const tenantId = req.tenant.id;
  const audience = audienceFor(target, instanceId);
  if (audience.length > 100) invalid();
  const id = randomUUID();
  const enrollment = makeEnrollment(tenantId, id);
  const row = await prisma.$transaction(async db => {
    await db.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${tenantId}, 270))`;
    const now = new Date();
    const count = await db.servicePairing.count({ where: {
      status: { in: pendingStates }, exchangeDeadline: { gt: now }
    } });
    if (count >= 25) throw new PairingError(429, "RATE_LIMITED");
    if (await db.servicePairing.findFirst({ where: { target, instanceId, OR: [
      { status: "active" }, { status: { in: pendingStates }, exchangeDeadline: { gt: now } }
    ] }, select: { id: true } })) conflict();
    await pairingTenant(db, { target, instanceId, tenantId, audience }, AbortSignal.timeout(4_000));
    if (legacyTokenId) await eligibleLegacy(db, { tenantId, audience, mode, scopes: grants, legacyTokenId });
    const row = await db.servicePairing.create({ data: {
      id, target, instanceId, audience, mode, scopes: grants, legacyTokenId,
      name: string(input.name, 100), purpose: string(input.purpose, 300),
      exchangeDeadline: new Date(+now + enrollmentMs), challenge: enrollment.challenge,
      codeVerifier: digest(enrollment.code), status: "open", createdById: req.user.id
    } });
    await pairAudit(db, row, "pairing.create", metadata(req));
    return row;
  });
  res.status(201).json({ pairing: dto(row), enrollment: { ...enrollment, version } });
});

async function eligibleLegacy(db, pairing) {
  const token = await db.apiToken.findUnique({ where: { id: pairing.legacyTokenId } });
  if (!token || token.pairingId || token.revokedAt || token.expiresAt <= new Date()) conflict();
  const service = await lockService(db, pairing.tenantId, token.serviceAccountId);
  const current = await db.apiToken.findUnique({ where: { id: token.id } });
  if (!service.active || service.audience !== pairing.audience || service.mode !== pairing.mode ||
      !current || current.revokedAt || current.expiresAt <= new Date() ||
      !pairing.scopes.every(scope => service.scopes.includes(scope) && current.scopes.includes(scope))) conflict();
  const attached = await db.servicePairing.findFirst({ where: {
    serviceAccountId: service.id, id: { not: pairing.id ?? "00000000-0000-0000-0000-000000000000" }
  } });
  if (attached) {
    if (publicStatus(attached) !== "expired" || !attached.legacyTokenId) conflict();
    if (pairing.id) await db.servicePairing.update({ where: { id: attached.id }, data: {
      serviceAccountId: null, status: "expired", codeVerifier: null
    } });
  }
  // Migration preserves the registered external subjects and signing identity.
  if (pairing.delegationKeyId && service.keyId !== pairing.delegationKeyId) conflict();
  return { service, token: current };
}

function requestedScopes(value, target, mode) {
  const allowed = target === "design-suite" ? [membershipScope] : scopesByMode(mode);
  if (!Array.isArray(value) || !value.length || value.length > allowed.length ||
      new Set(value).size !== value.length || !value.every(scope => allowed.includes(scope))) invalid();
  return [...value].sort();
}

const checkVersion = (row, input) => {
  if (row.version !== integer(input.version, 1, 2_147_483_647)) conflict();
};

router.post("/:id/approve", async (req, res) => {
  if (!pairingEnabled()) throw new PairingError(404, "API_DISABLED");
  const input = fields(req.body, ["version", "fingerprint"]);
  const dtoResult = await transact(req, async (db, row) => {
    checkVersion(row, input);
    if (publicStatus(row) !== "claimed" || input.fingerprint !== row.clientFingerprint) conflict();
    await pairingTenant(db, row, AbortSignal.timeout(4_000));
    const service = row.legacyTokenId ? (await eligibleLegacy(db, row)).service : await db.serviceAccount.create({ data: {
      name: row.name, purpose: row.purpose, mode: row.mode, audience: row.audience, scopes: row.scopes,
      createdById: req.user.id, active: false,
      ...(row.mode === "delegated" ? { issuer: `harness:${row.instanceId}`, publicKey: row.delegationKey, keyId: row.delegationKeyId } : {})
    } });
    const updated = await db.servicePairing.update({ where: { id: row.id },
      data: { status: "approved", serviceAccountId: service.id, approvedById: req.user.id, version: { increment: 1 } }
    });
    await pairAudit(db, updated, "pairing.approve", metadata(req));
    return updated;
  });
  res.json(dtoResult);
});

router.post("/:id/activate", async (req, res) => {
  if (!pairingEnabled()) throw new PairingError(404, "API_DISABLED");
  const input = fields(req.body, ["version"]);
  const result = await transact(req, async (db, row) => {
    checkVersion(row, input);
    if (publicStatus(row) !== "provisioned") conflict();
    await pairingTenant(db, row, AbortSignal.timeout(4_000));
    const service = await lockService(db, row.tenantId, row.serviceAccountId);
    const token = await db.apiToken.findUnique({ where: { id: row.currentTokenId } });
    if (!token?.lastVerifiedAt || token.revokedAt || token.expiresAt <= new Date()) conflict();
    if (row.legacyTokenId) {
      await eligibleLegacy(db, row);
    } else {
      await db.serviceAccount.update({ where: { id: service.id }, data: { active: true } });
    }
    const next = await db.servicePairing.update({ where: { id: row.id }, data: {
      status: "active", activatedAt: new Date(), version: { increment: 1 }
    } });
    await pairAudit(db, next, "pairing.activate", metadata(req));
    return next;
  });
  res.json(result);
});

router.post("/:id/cutover", async (req, res) => {
  if (!pairingEnabled()) throw new PairingError(404, "API_DISABLED");
  const input = fields(req.body, ["version"]);
  const result = await transact(req, async (db, row) => {
    checkVersion(row, input);
    if (row.status !== "active" || !row.legacyTokenId || row.cutoverAt) conflict();
    await pairingTenant(db, row, AbortSignal.timeout(4_000));
    await lockService(db, row.tenantId, row.serviceAccountId);
    const token = await db.apiToken.findUnique({ where: { id: row.currentTokenId } });
    const verified = row.activatedAt && await db.auditLog.findFirst({ where: {
      action: "integration.access", createdAt: { gte: row.activatedAt },
      OR: row.scopes.filter(scope => Object.hasOwn(OPERATIONS, scope)).map(operation =>
        ({ metadata: { path: ["operation"], equals: operation } })),
      AND: [{ metadata: { path: ["tokenId"], equals: row.currentTokenId } },
        { metadata: { path: ["result"], equals: "allowed" } }]
    }, select: { id: true } });
    if (!verified || !token || token.revokedAt || token.expiresAt <= new Date()) conflict();
    const now = new Date();
    await db.apiToken.updateMany({
      where: { serviceAccountId: row.serviceAccountId, pairingId: null, revokedAt: null },
      data: { revokedAt: now, grantVersion: { increment: 1 } }
    });
    const next = await db.servicePairing.update({ where: { id: row.id },
      data: { cutoverAt: now, version: { increment: 1 } }
    });
    await pairAudit(db, next, "pairing.cutover", metadata(req));
    return next;
  });
  res.json(result);
});

router.post("/:id/grants", async (req, res) => {
  if (!pairingEnabled()) throw new PairingError(404, "API_DISABLED");
  const input = fields(req.body, ["version", "scopes"]);
  const result = await transact(req, async (db, row) => {
    checkVersion(row, input);
    if (row.target !== "harness" || row.status !== "active" || (row.legacyTokenId && !row.cutoverAt)) conflict();
    await pairingTenant(db, row, AbortSignal.timeout(4_000));
    const service = await lockService(db, row.tenantId, row.serviceAccountId);
    const grants = requestedScopes(input.scopes, row.target, row.mode);
    await db.serviceAccount.update({ where: { id: service.id },
      data: { scopes: grants, grantVersion: { increment: 1 } } });
    // Removal affects outstanding credentials immediately. An explicit scope
    // request on a later rotation is needed to obtain a newly allowed scope.
    await db.$executeRaw`
      UPDATE api_tokens
      SET scopes = ARRAY(SELECT unnest(scopes) INTERSECT SELECT unnest(${grants}::text[])),
          grant_version = grant_version + 1
      WHERE tenant_id = ${row.tenantId}::uuid AND pairing_id = ${row.id}::uuid
        AND NOT (scopes <@ ${grants}::text[])
    `;
    const next = await db.servicePairing.update({ where: { id: row.id },
      data: { scopes: grants, ...await retireNextToken(db, row, new Date()), version: { increment: 1 } } });
    await pairAudit(db, next, "pairing.grants", metadata(req));
    return next;
  });
  res.json(result);
});

router.post("/:id/revoke", async (req, res) => {
  const input = fields(req.body, ["version", "status"]);
  if (!["revoked", "lost"].includes(input.status)) invalid();
  const result = await transact(req, async (db, row) => {
    checkVersion(row, input);
    if (["revoked", "lost"].includes(row.status)) return row;
    const now = new Date();
    if (row.serviceAccountId) await lockService(db, row.tenantId, row.serviceAccountId);
    await db.apiToken.updateMany({ where: { pairingId: row.id, revokedAt: null },
      data: { revokedAt: now, grantVersion: { increment: 1 } } });
    if (row.serviceAccountId && (!row.legacyTokenId || row.cutoverAt)) {
      await db.serviceAccount.update({ where: { id: row.serviceAccountId },
        data: { active: false, grantVersion: { increment: 1 } } });
    }
    const next = await db.servicePairing.update({ where: { id: row.id }, data: {
      status: input.status, codeVerifier: null, serviceAccountId: row.legacyTokenId && !row.cutoverAt ? null : row.serviceAccountId,
      ...await retireNextToken(db, row, now), version: { increment: 1 }
    } });
    await pairAudit(db, { ...next, serviceAccountId: row.serviceAccountId }, `pairing.${input.status}`, metadata(req));
    return next;
  });
  res.json(result);
});

async function transact(req, fn) {
  const id = uuid(req.params.id);
  return prisma.$transaction(async db => {
    const row = await fn(db, await lockPairing(db, req.tenant.id, id));
    return (await summarize(db, [row]))[0];
  }, { maxWait: 1500, timeout: 5000 });
}
router.use((error, req, res, _next) => {
  const status = error instanceof PairingError ? error.status : 503;
  if (!(error instanceof PairingError)) console.error("Pairing administration failed", { requestId: req.pairingRequestId });
  res.status(status).json({ error: error instanceof PairingError ? error.code : "DEPENDENCY_UNAVAILABLE" });
});
