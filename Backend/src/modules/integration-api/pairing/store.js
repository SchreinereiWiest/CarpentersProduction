import { verifyCredential } from "../credentials.js";
import { assertActiveLicense, LicenseError } from "../../licensing/services/index.js";
import { serviceEnabled, SERVICE_FEATURE } from "../policy.js";
import { writeIntegrationAudit } from "../audit.js";
import { audienceFor, denied, missing, matchesPeer, PairingError, pairingEnabled } from "./protocol.js";

export async function lockPairing(db, tenantId, id) {
  await db.$queryRaw`
    SELECT id FROM service_pairings WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE
  `;
  const pairing = await db.servicePairing.findUnique({ where: { id } });
  if (!pairing) missing();
  return pairing;
}

export async function lockService(db, tenantId, id) {
  await db.$queryRaw`
    SELECT id FROM service_accounts WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE
  `;
  const service = await db.serviceAccount.findUnique({ where: { id } });
  if (!service) denied();
  return service;
}

export function pairedTransportAllows(pairing, service, token, peer, now = new Date()) {
  return pairingEnabled() && Boolean(pairing && pairing.status === "active" && pairing.serviceAccountId === service.id &&
    pairing.tenantId === service.tenantId && pairing.audience === service.audience &&
    pairing.audience === audienceFor(pairing.target, pairing.instanceId) &&
    token.pairingId === pairing.id && [pairing.currentTokenId, pairing.previousTokenId].includes(token.id) &&
    token.peerFingerprint && !token.revokedAt && token.expiresAt > now && matchesPeer(peer, pairing, token.peerFingerprint));
}

export async function verifyPairToken(db, pairing, credentials, peer, ids) {
  if (!credentials || credentials.tenantId !== pairing.tenantId || !ids.includes(credentials.id)) denied();
  const token = await db.apiToken.findFirst({
    where: { id: credentials.id, pairingId: pairing.id, serviceAccountId: pairing.serviceAccountId }
  });
  const now = new Date();
  if (!verifyCredential(credentials.raw, token?.verifier) || token.revokedAt || token.expiresAt <= now ||
      !matchesPeer(peer, pairing, token.peerFingerprint)) denied();
  return token;
}

export async function rememberNonce(db, pairingId, nonce) {
  const count = await db.servicePairingNonce.createMany({
    data: { pairingId, ...nonce }, skipDuplicates: true
  });
  return count.count === 1;
}

// All users of this meter serialize on the same pair/credential row.
export async function meterToken(db, token, now = new Date()) {
  const reset = !token.windowStartedAt || now - token.windowStartedAt >= 60_000;
  const count = reset ? 1 : token.windowCount + 1;
  if (count > token.requestsPerMinute) return false;
  await db.apiToken.update({ where: { id: token.id }, data: {
    windowStartedAt: reset ? now : token.windowStartedAt, windowCount: count, lastUsedAt: now
  } });
  return true;
}

export async function pairingTenant(db, pairing, signal) {
  const tenant = await db.tenant.findUnique({ where: { id: pairing.tenantId } });
  if (tenant?.status !== "active" || pairing.audience !== audienceFor(pairing.target, pairing.instanceId)) denied();
  if (pairing.target === "harness") {
    if (!serviceEnabled()) throw new PairingError(404, "API_DISABLED");
    try {
      const license = await assertActiveLicense(tenant, { refresh: true, signal, database: db, strictStatus: true });
      if (!license.features.includes(SERVICE_FEATURE)) throw new PairingError(403, "LICENSE_REQUIRED");
    } catch (error) {
      if (!(error instanceof LicenseError)) throw error;
      throw new PairingError(error.statusCode >= 500 ? 503 : 403, "LICENSE_REQUIRED");
    }
  }
  signal?.throwIfAborted();
  return tenant;
}

export function pairAudit(db, pairing, operation, { actorId, tokenId, requestId, result = "changed", reason } = {}) {
  return writeIntegrationAudit(db, {
    action: actorId ? "admin" : "access", actorId, serviceId: pairing.serviceAccountId, entityId: pairing.id,
    operation, tokenId, requestId, result, reason
  });
}

export const pendingStates = ["open", "claimed", "approved", "provisioned"];
export const publicStatus = (pairing, now = new Date()) =>
  pendingStates.includes(pairing.status) && pairing.exchangeDeadline <= now ? "expired" : pairing.status;

export async function retireNextToken(db, pairing, now) {
  if (pairing.nextTokenId) await db.apiToken.updateMany({
    where: { id: pairing.nextTokenId, pairingId: pairing.id, revokedAt: null },
    data: { revokedAt: now, grantVersion: { increment: 1 } }
  });
  return {
    nextTokenId: null, nextDeadline: null, nextOverlapMinutes: null, nextDelegationKey: null, nextDelegationKeyId: null
  };
}

export async function revokePairing(db, row, status) {
  const now = new Date();
  await db.apiToken.updateMany({ where: { pairingId: row.id, revokedAt: null },
    data: { revokedAt: now, grantVersion: { increment: 1 } } });
  if (row.serviceAccountId && (!row.legacyTokenId || row.cutoverAt)) {
    await db.serviceAccount.update({ where: { id: row.serviceAccountId },
      data: { active: false, grantVersion: { increment: 1 } } });
  }
  return db.servicePairing.update({ where: { id: row.id }, data: {
    status, codeVerifier: null, serviceAccountId: row.legacyTokenId && !row.cutoverAt ? null : row.serviceAccountId,
    ...await retireNextToken(db, row, now), version: { increment: 1 }
  } });
}
