import { pruneArtifacts } from "./artifacts.js";
import { Prisma } from "../../../generated/prisma/client.ts";
import prisma, { systemPrisma } from "../../infrastructure/database/prisma.js";
import { runWithTenant } from "../../infrastructure/database/tenant-context.js";
import { AUDIT_RETENTION_DAYS } from "./policy.js";

export const auditCutoff = (now = new Date()) => new Date(now.getTime() - AUDIT_RETENTION_DAYS * 86_400_000);

export function writeIntegrationAudit(db, { action, actorId, serviceId, tokenId, entityId, requestId,
  runId, stepId, operation, result, reason }) {
  return db.auditLog.create({
    data: {
      action: `integration.${action}`,
      actorUserId: actorId ?? null,
      entityType: "service-integration",
      entityId: entityId ?? serviceId,
      metadata: {
        serviceId: serviceId ?? null, tokenId: tokenId ?? null, requestId: requestId ?? null,
        runId: runId ?? null, stepId: stepId ?? null, operation: operation ?? null, result, reason: reason ?? null
      }
    },
    select: { id: true }
  });
}

async function pruneIntegrationRecords() {
  const cutoff = auditCutoff();
  const now = new Date();
  let after;
  for (;;) {
    const tenants = await systemPrisma.tenant.findMany({
      where: after ? { id: { gt: after } } : {}, orderBy: { id: "asc" }, take: 100, select: { id: true }
    });
    for (const { id } of tenants) {
      await runWithTenant({ tenantId: id }, () => prisma.$transaction(async db => {
        await db.auditLog.deleteMany({
          where: { action: { in: ["integration.access", "integration.admin"] }, createdAt: { lt: cutoff } }
        });
        await db.servicePairingNonce.deleteMany({ where: { expiresAt: { lte: now } } });
        await db.servicePairing.updateMany({
          where: { status: { in: ["open", "claimed", "approved", "provisioned"] }, exchangeDeadline: { lte: now } },
          data: { status: "expired", codeVerifier: null }
        });
        await db.serviceDelegationNonce.deleteMany({ where: { expiresAt: { lte: now } } });
        await db.serviceCancelledRun.deleteMany({ where: { expiresAt: { lte: now } } });
        await db.serviceMutation.deleteMany({ where: { retainUntil: { lte: now } } });
        await db.serviceMutation.updateMany({
          where: { status: { in: ["pending", "approved"] }, expiresAt: { lte: now } },
          data: { status: "expired", reason: "DRAFT_EXPIRED", encryptedProposal: Prisma.DbNull }
        });
      }));
      let moreArtifacts;
      do {
        moreArtifacts = await runWithTenant({ tenantId: id }, () => prisma.$transaction(db => pruneArtifacts(db, id, now)));
      } while (moreArtifacts);
    }
    if (tenants.length < 100) return;
    after = tenants.at(-1).id;
  }
}

export function startIntegrationRetention() {
  let running = false;
  const prune = async () => {
    if (running) return;
    running = true;
    try {
      await pruneIntegrationRecords();
    } catch {
      console.error("Integration retention job failed");
    } finally {
      running = false;
    }
  };
  void prune();
  setInterval(prune, 86_400_000).unref();
}
