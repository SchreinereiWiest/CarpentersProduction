import { createCredential } from "./credentials.js";

export const tokenSelect = {
  id: true, name: true, prefix: true, scopes: true, grantVersion: true, requestsPerMinute: true,
  expiresAt: true, revokedAt: true, rotatedAt: true, rotatedFromId: true, lastUsedAt: true,
  lastVerifiedAt: true, createdAt: true, createdById: true, pairingId: true
};

export async function issueIntegrationToken(db, {
  tenantId, createdById, serviceAccountId, name, scopes, requestsPerMinute, expiresInDays,
  rotatedFromId, pairingId, peerFingerprint
}) {
  const credential = createCredential(tenantId);
  const token = await db.apiToken.create({
    data: {
      ...credential.data, serviceAccountId, name, scopes, requestsPerMinute,
      expiresAt: new Date(Date.now() + expiresInDays * 86_400_000), rotatedFromId, createdById,
      pairingId, peerFingerprint
    },
    select: tokenSelect
  });
  return { token, secret: credential.raw };
}
