import { randomUUID } from "node:crypto";
import express from "express";
import prisma from "../../infrastructure/database/prisma.js";
import { authenticateAdmin } from "../../middleware/auth.middleware.js";
import { assertActiveLicense, LicenseError } from "../licensing/services/index.js";
import { auditCutoff, writeIntegrationAudit } from "./audit.js";
import { IDENTIFIER_PATTERN, normalizeDelegationKey, UUID_PATTERN } from "./credentials.js";
import { MUTATION_OPERATIONS } from "./contracts.js";
import { decideMutation, inspectMutation, mutationReceipt } from "./mutations.js";
import { issueIntegrationToken, tokenSelect } from "./token-issuance.js";
import { ServiceError } from "./input.js";
import {
  AUDIT_RETENTION_DAYS, DATA_CLASSES, OPERATIONS, POLICY_VERSION,
  PROFILES, scopeDenials, SCOPE_CATALOG, serviceAudience, serviceEnabled, SERVICE_FEATURE
} from "./policy.js";

export const integrationAdminRouter = express.Router();
const router = integrationAdminRouter;
const availableOperations = { ...OPERATIONS, ...MUTATION_OPERATIONS };
const scopesByMode = mode => Object.keys(availableOperations).filter(id => availableOperations[id].modes.includes(mode));

class AdminError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
const invalid = () => { throw new AdminError(400, "INVALID_INPUT"); };
const conflict = () => { throw new AdminError(409, "VERSION_CONFLICT"); };
const missing = () => { throw new AdminError(404, "NOT_FOUND"); };

const accountSelect = {
  id: true, tenantId: true, name: true, purpose: true, mode: true, audience: true, active: true,
  scopes: true, grantVersion: true, issuer: true, keyId: true, createdById: true, createdAt: true, updatedAt: true
};
const memberSelect = {
  id: true, userId: true, role: true, isActive: true,
  user: { select: { firstName: true, lastName: true, login: true, isActive: true, deletedAt: true } }
};
const bindingSelect = {
  id: true, subject: true, revokedAt: true, verifiedAt: true, verifiedById: true,
  membership: { select: memberSelect }
};
const memberDto = member => ({
  id: member.id, userId: member.userId, role: member.role,
  name: [member.user.firstName, member.user.lastName].filter(Boolean).join(" ") || member.user.login,
  active: Boolean(member.isActive && member.user.isActive && !member.user.deletedAt)
});
const bindingDto = binding => ({ ...binding, membership: memberDto(binding.membership) });

function checkFields(value, allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value)
      || !Object.keys(value).every(key => allowed.includes(key))) invalid();
  return value;
}

function text(value, limit) {
  if (typeof value !== "string" || value.length > limit || !value.trim() || /[\u0000-\u001f\u007f]/.test(value)) invalid();
  return value.trim();
}

function integer(value, low, high) {
  if (!Number.isSafeInteger(value) || value < low || value > high) invalid();
  return value;
}
const version = value => integer(value, 1, 2_147_483_647);

function uuid(value) {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) invalid();
  return value;
}

function identifier(value) {
  if (typeof value !== "string" || !IDENTIFIER_PATTERN.test(value)) invalid();
  return value;
}

function scopes(value, allowed) {
  if (!Array.isArray(value) || value.length > allowed.length
      || new Set(value).size !== value.length || !value.every(id => allowed.includes(id))) invalid();
  return [...value].sort();
}

function key(value) {
  const credential = normalizeDelegationKey(value);
  if (!credential) invalid();
  return credential;
}

function date(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(value)) invalid();
  const result = new Date(value);
  if (Number.isNaN(result.getTime())) invalid();
  return result;
}

router.use((req, res, next) => {
  res.set({ "Cache-Control": "no-store", "X-Request-Id": resId(req) });
  next();
}, authenticateAdmin, async (req, res, next) => {
  try {
    req.license = await assertActiveLicense(req.tenant, { refresh: true, strictStatus: true });
    if (!req.license.features.includes(SERVICE_FEATURE)) throw new AdminError(403, "LICENSE_FEATURE_MISSING");
    next();
  } catch (error) {
    next(error);
  }
});

const adminAudit = (db, req, data) => writeIntegrationAudit(db, {
  actorId: req.user.id, action: "admin", result: "changed", requestId: resId(req), ...data
});
const resId = req => (req.integrationRequestId ??= randomUUID());

async function withAccount(req, operation) {
  const id = uuid(req.params.accountId);
  return prisma.$transaction(async db => {
    await db.$queryRaw`
      SELECT id FROM service_accounts WHERE tenant_id = ${req.tenant.id}::uuid AND id = ${id}::uuid FOR UPDATE
    `;
    const service = await db.serviceAccount.findUnique({ where: { id }, select: accountSelect });
    if (!service) missing();
    return operation(db, service);
  });
}

async function findToken(db, req, service) {
  const token = await db.apiToken.findFirst({
    where: { id: uuid(req.params.tokenId), serviceAccountId: service.id },
    select: tokenSelect
  });
  if (!token) missing();
  return token;
}

function issueToken(db, req, serviceAccountId, input) {
  return issueIntegrationToken(db, { ...input, serviceAccountId, tenantId: req.tenant.id, createdById: req.user.id });
}

async function ensureManualIssuance(db, service) {
  const pairing = await db.servicePairing.findFirst({ where: { serviceAccountId: service.id },
    select: { target: true, legacyTokenId: true, cutoverAt: true }
  });
  if (pairing && (!pairing.legacyTokenId || pairing.cutoverAt)) throw new AdminError(409, "MANAGED_BY_PAIRING");
}

router.get("/configuration", (req, res) => res.json({
  enabled: serviceEnabled(), audience: serviceAudience(), policyVersion: POLICY_VERSION, dataClasses: DATA_CLASSES,
  tenant: { id: req.tenant.id, name: req.tenant.name },
  scopes: SCOPE_CATALOG, profiles: PROFILES, operations: Object.fromEntries(
    Object.entries(availableOperations).map(([id, op]) => [id, { modes: op.modes }])
  ),
  auditRetentionDays: AUDIT_RETENTION_DAYS
}));

router.get("/memberships", async (req, res) => {
  const { after } = checkFields(req.query, ["after"]);
  const members = await prisma.tenantMembership.findMany({
    where: {
      tenantId: req.tenant.id, isActive: true, user: { isActive: true, deletedAt: null },
      ...(after ? { id: { gt: uuid(after) } } : {})
    },
    orderBy: { id: "asc" }, take: 101, select: memberSelect
  });
  res.json({ items: members.slice(0, 100).map(memberDto), nextCursor: members.length > 100 ? members[99].id : null });
});

router.get("/accounts", async (req, res) => {
  const { after } = checkFields(req.query, ["after"]);
  const accounts = await prisma.serviceAccount.findMany({
    where: after ? { id: { gt: uuid(after) } } : {},
    orderBy: { id: "asc" }, take: 51, select: accountSelect
  });
  res.json({ items: accounts.slice(0, 50), nextCursor: accounts.length > 50 ? accounts[49].id : null });
});

router.post("/accounts", async (req, res) => {
  const input = checkFields(req.body, ["name", "purpose", "mode", "scopes", "issuer", "publicKey"]);
  if (!["machine", "delegated"].includes(input.mode)) invalid();
  if (input.mode === "machine" && (input.issuer !== undefined || input.publicKey !== undefined)) invalid();

  const data = {
    mode: input.mode, name: text(input.name, 100), purpose: text(input.purpose, 300),
    audience: serviceAudience(), scopes: scopes(input.scopes, scopesByMode(input.mode)),
    createdById: req.user.id,
    ...(input.mode === "delegated" ? { issuer: identifier(input.issuer), ...key(input.publicKey) } : {})
  };
  const account = await prisma.$transaction(async db => {
    const row = await db.serviceAccount.create({ data, select: accountSelect });
    await adminAudit(db, req, { operation: "service.create", serviceId: row.id });
    return row;
  });
  return res.status(201).json(account);
});

router.get("/accounts/:accountId", async (req, res) => {
  const account = await prisma.serviceAccount.findUnique({
    where: { id: uuid(req.params.accountId) }, select: accountSelect
  });
  if (!account) missing();
  res.json(account);
});

router.get("/accounts/:accountId/tokens", async (req, res) => {
  const serviceId = uuid(req.params.accountId);
  const { after } = checkFields(req.query, ["after"]);
  const tokens = await prisma.apiToken.findMany({
    where: { serviceAccountId: serviceId, ...(after ? { id: { gt: uuid(after) } } : {}) },
    orderBy: { id: "asc" }, take: 51, select: tokenSelect
  });
  res.json({ items: tokens.slice(0, 50), nextCursor: tokens.length > 50 ? tokens[49].id : null });
});

router.get("/accounts/:accountId/bindings", async (req, res) => {
  const serviceId = uuid(req.params.accountId);
  const { after } = checkFields(req.query, ["after"]);
  const rows = await prisma.externalIdentityBinding.findMany({
    where: { serviceAccountId: serviceId, ...(after ? { id: { gt: uuid(after) } } : {}) },
    orderBy: { id: "asc" }, take: 51, select: bindingSelect
  });
  res.json({ items: rows.slice(0, 50).map(bindingDto), nextCursor: rows.length > 50 ? rows[49].id : null });
});

router.patch("/accounts/:accountId", async (req, res) => {
  const input = checkFields(req.body, ["version", "name", "purpose", "scopes", "active", "publicKey"]);
  if (Object.keys(input).length < 2 || (input.active !== undefined && typeof input.active !== "boolean")) invalid();
  const account = await withAccount(req, async (db, service) => {
    if (version(input.version) !== service.grantVersion) conflict();
    const paired = await db.servicePairing.findFirst({ where: { serviceAccountId: service.id },
      select: { target: true, status: true }
    });
    if (paired?.target === "design-suite" || (paired && input.publicKey !== undefined)) {
      throw new AdminError(409, "MANAGED_BY_PAIRING");
    }
    if (input.publicKey !== undefined && service.mode !== "delegated") invalid();
    const grants = input.scopes === undefined ? service.scopes : scopes(input.scopes, scopesByMode(service.mode));
    const data = {
      name: input.name === undefined ? undefined : text(input.name, 100),
      purpose: input.purpose === undefined ? undefined : text(input.purpose, 300),
      active: input.active, scopes: grants, grantVersion: { increment: 1 },
      ...(input.publicKey === undefined ? {} : key(input.publicKey))
    };
    const updated = await db.serviceAccount.update({ where: { id: service.id }, data, select: accountSelect });
    if (service.scopes.some(scope => !grants.includes(scope))) {
      // Removed service grants must not silently return to old tokens when re-added.
      await db.$executeRaw`
        UPDATE api_tokens
           SET scopes = ARRAY(SELECT unnest(scopes) INTERSECT SELECT unnest(${grants}::text[])),
               grant_version = grant_version + 1, last_verified_at = NULL
         WHERE tenant_id = ${req.tenant.id}::uuid AND service_account_id = ${service.id}::uuid
           AND NOT (scopes <@ ${grants}::text[])
      `;
    }
    await adminAudit(db, req, { operation: input.active === false ? "service.disable" : "service.update", serviceId: service.id });
    return updated;
  });
  res.json(account);
});

router.post("/accounts/:accountId/tokens", async (req, res) => {
  const input = checkFields(req.body, ["version", "name", "scopes", "expiresInDays", "requestsPerMinute"]);
  const result = await withAccount(req, async (db, service) => {
    if (version(input.version) !== service.grantVersion) conflict();
    await ensureManualIssuance(db, service);
    const issued = await issueToken(db, req, service.id, {
      name: text(input.name, 100), scopes: scopes(input.scopes, service.scopes),
      expiresInDays: integer(input.expiresInDays, 1, 90), requestsPerMinute: integer(input.requestsPerMinute, 1, 120)
    });
    await adminAudit(db, req, { operation: "token.create", serviceId: service.id, tokenId: issued.token.id });
    return issued;
  });
  res.status(201).json(result);
});

router.patch("/accounts/:accountId/tokens/:tokenId", async (req, res) => {
  const input = checkFields(req.body, ["version", "scopes", "requestsPerMinute"]);
  const token = await withAccount(req, async (db, service) => {
    const current = await findToken(db, req, service);
    if (current.pairingId) throw new AdminError(409, "MANAGED_BY_PAIRING");
    if (version(input.version) !== current.grantVersion || current.revokedAt || current.rotatedAt || current.expiresAt <= new Date()) conflict();
    const updated = await db.apiToken.update({
      where: { id: current.id }, data: {
        scopes: scopes(input.scopes, service.scopes),
        requestsPerMinute: integer(input.requestsPerMinute, 1, 120),
        grantVersion: { increment: 1 }, lastVerifiedAt: null
      }, select: tokenSelect
    });
    await adminAudit(db, req, { operation: "token.update", serviceId: service.id, tokenId: current.id });
    return updated;
  });
  res.json(token);
});

router.post("/accounts/:accountId/tokens/:tokenId/rotate", async (req, res) => {
  const input = checkFields(req.body, ["version", "expiresInDays", "overlapMinutes"]);
  const result = await withAccount(req, async (db, service) => {
    const current = await findToken(db, req, service);
    if (current.pairingId) throw new AdminError(409, "MANAGED_BY_PAIRING");
    const now = new Date();
    if (version(input.version) !== current.grantVersion || current.revokedAt || current.rotatedAt || current.expiresAt <= now) conflict();
    const overlap = integer(input.overlapMinutes, 0, 15);
    const issued = await issueToken(db, req, service.id, {
      name: current.name, scopes: current.scopes.filter(scope => service.scopes.includes(scope)),
      requestsPerMinute: current.requestsPerMinute, expiresInDays: integer(input.expiresInDays, 1, 90), rotatedFromId: current.id
    });
    const transition = overlap ? { expiresAt: new Date(Math.min(+current.expiresAt, +now + overlap * 60_000)) } : { revokedAt: now };
    await db.apiToken.update({ where: { id: current.id }, data: { rotatedAt: now, ...transition }, select: { id: true } });
    await adminAudit(db, req, { operation: "token.rotate", serviceId: service.id, tokenId: issued.token.id, entityId: current.id });
    return issued;
  });
  res.status(201).json(result);
});

router.post("/accounts/:accountId/tokens/:tokenId/revoke", async (req, res) => {
  const input = checkFields(req.body, ["version"]);
  await withAccount(req, async (db, service) => {
    const token = await findToken(db, req, service);
    if (version(input.version) !== token.grantVersion || token.revokedAt) conflict();
    await db.apiToken.update({
      where: { id: token.id }, data: { revokedAt: new Date(), grantVersion: { increment: 1 } }, select: { id: true }
    });
    await adminAudit(db, req, { operation: "token.revoke", serviceId: service.id, tokenId: token.id });
  });
  res.sendStatus(204);
});

router.post("/accounts/:accountId/bindings", async (req, res) => {
  const input = checkFields(req.body, ["version", "membershipId", "subject", "verified"]);
  if (input.verified !== true) invalid();
  const binding = await withAccount(req, async (db, service) => {
    if (service.mode !== "delegated") invalid();
    if (version(input.version) !== service.grantVersion) conflict();
    const subject = identifier(input.subject);
    const member = await db.tenantMembership.findFirst({
      where: { id: uuid(input.membershipId), tenantId: req.tenant.id, isActive: true, user: { isActive: true, deletedAt: null } },
      select: { userId: true }
    });
    if (!member) missing();
    const existing = await db.externalIdentityBinding.findFirst({
      where: { serviceAccountId: service.id, subject }, select: { id: true, revokedAt: true }
    });
    if (existing && !existing.revokedAt) conflict();
    const verified = { memberUserId: member.userId, verifiedAt: new Date(), verifiedById: req.user.id, revokedAt: null };
    const row = existing
      ? await db.externalIdentityBinding.update({ where: { id: existing.id }, data: verified, select: bindingSelect })
      : await db.externalIdentityBinding.create({ data: { ...verified, subject, serviceAccountId: service.id }, select: bindingSelect });
    await db.serviceAccount.update({ where: { id: service.id }, data: { grantVersion: { increment: 1 } }, select: { id: true } });
    await adminAudit(db, req, { operation: "delegation.bind", serviceId: service.id, entityId: row.id });
    return bindingDto(row);
  });
  res.status(201).json(binding);
});

router.post("/accounts/:accountId/bindings/:bindingId/revoke", async (req, res) => {
  const input = checkFields(req.body, ["version"]);
  await withAccount(req, async (db, service) => {
    if (version(input.version) !== service.grantVersion) conflict();
    const binding = await db.externalIdentityBinding.findFirst({
      where: { id: uuid(req.params.bindingId), serviceAccountId: service.id, revokedAt: null }, select: { id: true }
    });
    if (!binding) missing();
    await db.externalIdentityBinding.update({
      where: { id: binding.id }, data: { revokedAt: new Date() }, select: { id: true }
    });
    await db.serviceAccount.update({ where: { id: service.id }, data: { grantVersion: { increment: 1 } }, select: { id: true } });
    await adminAudit(db, req, { operation: "delegation.revoke", serviceId: service.id, entityId: binding.id });
  });
  res.sendStatus(204);
});

router.get("/accounts/:accountId/tokens/:tokenId/effective", async (req, res) => {
  const input = checkFields(req.query, ["bindingId"]);
  const service = await prisma.serviceAccount.findUnique({
    where: { id: uuid(req.params.accountId) }, select: accountSelect
  });
  if (!service) missing();
  const token = await findToken(prisma, req, service);
  let member = null;
  if (input.bindingId) {
    const binding = await prisma.externalIdentityBinding.findFirst({
      where: { id: uuid(input.bindingId), serviceAccountId: service.id, revokedAt: null }, select: bindingSelect
    });
    if (!binding) missing();
    member = memberDto(binding.membership);
  }
  const permissions = SCOPE_CATALOG.map(({ id }) => ({
    id, reasons: scopeDenials(id, { service, token, license: req.license, actor: member?.active ? member : null })
  }));
  res.json({ member, policyVersion: POLICY_VERSION, permissions });
});

const auditFields = ["serviceId", "actorId", "operation", "result", "from", "to", "runId", "after"];
const operationFilter = /^[a-z][a-z.]{1,63}$/;
router.get("/audit", async (req, res) => {
  const { serviceId, actorId, operation, result, from, to, runId, after } = checkFields(req.query, auditFields);
  const cutoff = auditCutoff();
  const where = {
    action: { in: ["integration.access", "integration.admin"] },
    createdAt: { gte: from ? new Date(Math.max(+date(from), +cutoff)) : cutoff, ...(to ? { lte: date(to) } : {}) },
    ...(actorId ? { actorUserId: uuid(actorId) } : {}), AND: []
  };
  if (operation && (typeof operation !== "string" || !operationFilter.test(operation))) invalid();
  if (result && !["allowed", "denied", "changed"].includes(result)) invalid();
  for (const [field, value] of Object.entries({
    serviceId: serviceId && uuid(serviceId), operation, result, runId: runId && uuid(runId)
  })) {
    if (value) where.AND.push({ metadata: { path: [field], equals: value } });
  }
  if (after) {
    const cursor = await prisma.auditLog.findFirst({ where: { ...where, id: uuid(after) }, select: { id: true, createdAt: true } });
    if (!cursor) missing();
    where.OR = [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }];
  }
  const select = { id: true, actorUserId: true, entityId: true, createdAt: true, metadata: true };
  const rows = await prisma.auditLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 51, select });
  const resultRows = rows.slice(0, 50).map(({ metadata, ...row }) => ({
    ...row, serviceId: metadata?.serviceId, tokenId: metadata?.tokenId,
    operation: metadata?.operation, result: metadata?.result, reason: metadata?.reason,
    runId: metadata?.runId, stepId: metadata?.stepId, requestId: metadata?.requestId
  }));
  res.json({ items: resultRows, nextCursor: rows.length > 50 ? rows[49].id : null });
});

router.get("/approvals", async (req, res) => {
  const { after, status } = checkFields(req.query, ["after", "status"]);
  const now = new Date();
  const statusFilter = {
    pending: { status: "pending", expiresAt: { gt: now } },
    approved: { status: "approved", expiresAt: { gt: now } },
    expired: { status: { in: ["pending", "approved", "expired"] }, expiresAt: { lte: now } }
  };
  if (status && !["pending", "approved", "expired", "rejected", "succeeded", "failed", "conflict", "cancelled"].includes(status)) invalid();
  const where = { retainUntil: { gt: now },
    ...(status ? statusFilter[status] ?? { status } : {}) };
  if (after && !await prisma.serviceMutation.findFirst({ where: { ...where, id: uuid(after) }, select: { id: true } })) missing();
  const rows = await prisma.serviceMutation.findMany({
    where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 26,
    ...(after && { cursor: { id: after }, skip: 1 })
  });
  res.json({ items: rows.slice(0, 25).map(row => mutationReceipt(row, { includeIdentity: true })),
    nextCursor: rows.length > 25 ? rows[24].id : null });
});

router.get("/approvals/:id", async (req, res) => {
  const row = await prisma.serviceMutation.findFirst({ where: { id: uuid(req.params.id), retainUntil: { gt: new Date() } } });
  if (!row) missing();
  res.json(inspectMutation(row));
});

router.post("/approvals/:id/decision", async (req, res) => {
  const input = checkFields(req.body, ["decision", "fingerprint"]);
  if (!["approve", "reject"].includes(input.decision) || typeof input.fingerprint !== "string" || !/^[0-9a-f]{64}$/.test(input.fingerprint)) invalid();
  const result = await prisma.$transaction(db => decideMutation(db, req, uuid(req.params.id), input, resId(req)));
  res.json(result);
});

router.use((error, req, res, _next) => {
  if (res.headersSent) return res.destroy();
  const requestId = resId(req);
  if (error instanceof AdminError || error instanceof ServiceError) return res.status(error.status).json({ error: error.code, requestId });
  if (error instanceof LicenseError) return res.status(error.statusCode).json({ error: error.code, requestId });
  if (error.code === "P2002") return res.status(409).json({ error: "VERSION_CONFLICT", requestId });
  console.error("Integration administration request failed", { requestId });
  return res.status(500).json({ error: "INTERNAL_ERROR", requestId });
});
