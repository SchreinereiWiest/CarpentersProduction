import { randomUUID } from "node:crypto";
import { Prisma } from "../../../generated/prisma/client.ts";
import { revisionHash } from "../projects/preflight/revision.js";
import { decryptTenantSecret, encryptTenantSecret } from "../secrets/tenant-secrets.service.js";
import { MUTATION_OPERATIONS } from "./contracts.js";
import { POLICY_VERSION, serviceAudience, serviceEnabled } from "./policy.js";
import { writeIntegrationAudit } from "./audit.js";
import { invalidInput, missingResource, mutationConflict, ServiceError, validInput } from "./input.js";
import { planTask } from "./tasks.js";
import { planCommunication, planCustomer } from "./crm.js";
import { planProject } from "./projects.js";
import { planCalendar } from "./calendar.js";
import { planDocument } from "./documents.js";
import { planEmployee, planTime } from "./employee-time.js";
import { planCalculation } from "./finance.js";
import { planPurchase, planShop } from "./shop.js";

const pending = ["pending", "approved"];
const expiresAfter = 20 * 60_000;
const keepFor = 7 * 86_400_000;

export function mutationDescriptor(operation) {
  return Object.hasOwn(MUTATION_OPERATIONS, operation) ? MUTATION_OPERATIONS[operation] : null;
}

function planner(operation) {
  if (operation.startsWith("tasks.")) return planTask;
  if (operation.startsWith("customers.")) return planCustomer;
  if (operation.startsWith("crm.communications.")) return planCommunication;
  if (operation.startsWith("projects.")) return planProject;
  if (operation.startsWith("calendar.")) return planCalendar;
  if (operation.startsWith("documents.") || operation === "shop.attachments.create") return planDocument;
  if (operation.startsWith("time.")) return planTime;
  if (operation.startsWith("employee.")) return planEmployee;
  if (operation.startsWith("calculation.")) return planCalculation;
  if (operation.startsWith("shop.")) return planShop;
  if (operation.startsWith("purchasing.")) return planPurchase;
  throw new Error("Unregistered mutation");
}

const secretContext = row => ({
  tenantId: row.tenantId, name: `service-mutation:${row.id}:${row.fingerprint}`
});
function readProposal(row) {
  try {
    return JSON.parse(decryptTenantSecret(row.encryptedProposal, secretContext(row)));
  } catch {
    throw new ServiceError(503, "DRAFT_ENCRYPTION_UNAVAILABLE");
  }
}

function sealProposal(row, contents) {
  try {
    return encryptTenantSecret(JSON.stringify(contents), secretContext(row));
  } catch {
    throw new ServiceError(503, "DRAFT_ENCRYPTION_UNAVAILABLE");
  }
}
const json = value => JSON.parse(JSON.stringify(value));
const signature = (binding, args, proposal) => revisionHash({ binding, args, proposal });

function bindingFor(context, operation) {
  const { actor, service, token, bindingId, claims } = context;
  return {
    tenantId: service.tenantId, actorId: actor.id, serviceAccountId: service.id, tokenId: token.id,
    bindingId, runId: claims.run, operation,
    serviceGrantVersion: service.grantVersion, tokenGrantVersion: token.grantVersion, policyVersion: POLICY_VERSION
  };
}

function bindingOf(row) {
  const { id, tenantId, actorId, serviceAccountId, tokenId, bindingId, runId, operation, prepareStepId,
    expiresAt, serviceGrantVersion, tokenGrantVersion, policyVersion } = row;
  return { id, tenantId, actorId, serviceAccountId, tokenId, bindingId, runId, operation, prepareStepId,
    expiresAt, serviceGrantVersion, tokenGrantVersion, policyVersion };
}

function proposalOf(plan) {
  return json({ targets: plan.targets, before: plan.before, after: plan.after });
}

const expiresStatus = row => pending.includes(row.status) && row.expiresAt <= new Date() ? "expired" : row.status;

export function mutationReceipt(row, { includeIdentity = false } = {}) {
  const status = expiresStatus(row);
  return {
    id: row.id, operation: row.operation, runId: row.runId, prepareStepId: row.prepareStepId, status,
    fingerprint: row.fingerprint, expiresAt: row.expiresAt, updatedAt: row.updatedAt,
    decidedAt: row.decidedAt, decidedById: row.decidedById, reason: status === "expired" ? "DRAFT_EXPIRED" : row.reason,
    ...(row.result && { result: row.result }),
    ...(includeIdentity && { createdAt: row.createdAt, actorId: row.actorId, serviceId: row.serviceAccountId, tokenId: row.tokenId })
  };
}

export function inspectMutation(row) {
  const receipt = mutationReceipt(row, { includeIdentity: true });
  if (!pending.includes(receipt.status) || !row.encryptedProposal) return receipt;
  return { ...receipt, proposal: readProposal(row).proposal };
}

const audit = (db, row, { action, actorId, requestId, stepId, reason }) => writeIntegrationAudit(db, {
  action, actorId, serviceId: row.serviceAccountId, tokenId: row.tokenId, entityId: row.id,
  runId: row.runId, stepId, requestId, operation: row.operation,
  result: reason ? "denied" : action === "admin" ? "changed" : "allowed", reason
});

function assertScope(context, operation) {
  if (!mutationDescriptor(operation) || !context.can(operation)) throw new ServiceError(403, "OPERATION_FORBIDDEN");
}

export function validateMutationRequest(operation, body) {
  if (operation === "integration.mutation.prepare") {
    const descriptor = mutationDescriptor(body.operation);
    return Boolean(descriptor && validInput(descriptor.input, body.args));
  }
  if (operation === "integration.mutation.status") {
    return Object.hasOwn(body, "id") ? Object.keys(body).length === 1 : Object.keys(body).length === 2
      && Object.hasOwn(body, "operation") && Object.hasOwn(body, "idempotencyKey") && Boolean(mutationDescriptor(body.operation));
  }
  return true;
}

async function prepare(db, context, { operation, args, idempotencyKey }) {
  assertScope(context, operation);
  const binding = bindingFor(context, operation);
  const where = {
    serviceAccountId: binding.serviceAccountId, actorId: binding.actorId, operation, idempotencyKey
  };
  const idempotencyScope = `mutation:${binding.tenantId}:${where.serviceAccountId}:${where.actorId}:${operation}:${idempotencyKey}`;
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${idempotencyScope}, 0))`;
  const argumentHash = revisionHash(args);
  const existing = await db.serviceMutation.findFirst({ where });
  if (existing) {
    if (existing.argumentHash !== argumentHash || existing.tokenId !== binding.tokenId
        || existing.runId !== binding.runId || existing.bindingId !== binding.bindingId) mutationConflict("IDEMPOTENCY_CONFLICT");
    return { draft: mutationReceipt(existing) };
  }

  const plan = await planner(operation)(db, context, operation, args, { executing: false });
  const proposal = proposalOf(plan);
  const now = Date.now();
  const draft = { ...binding, id: randomUUID(), prepareStepId: context.claims.step, expiresAt: new Date(now + expiresAfter) };
  const fingerprint = signature(bindingOf(draft), args, proposal);
  const row = await db.serviceMutation.create({
    data: {
      ...draft, fingerprint, argumentHash, idempotencyKey,
      encryptedProposal: sealProposal({ ...draft, fingerprint }, { args, proposal }),
      retainUntil: new Date(now + keepFor)
    }
  });
  return { draft: mutationReceipt(row) };
}

async function lockMutation(db, tenantId, id) {
  await db.$queryRaw`SELECT id FROM service_mutations WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
}

async function findDraft(db, context, args, lock) {
  if (lock) await lockMutation(db, context.service.tenantId, args.id);
  const row = await db.serviceMutation.findFirst({
    where: {
      serviceAccountId: context.service.id, tokenId: context.token.id, bindingId: context.bindingId,
      actorId: context.actor.id, runId: context.claims.run,
      ...(args.id ? { id: args.id } : { operation: args.operation, idempotencyKey: args.idempotencyKey }),
      retainUntil: { gt: new Date() }
    }
  });
  if (!row) missingResource();
  return row;
}

const terminal = (db, row, status, extra = {}) => db.serviceMutation.update({
  where: { id: row.id }, data: { status, ...extra }
});
const finish = (db, row, status, extra = {}) => terminal(db, row, status, { encryptedProposal: Prisma.DbNull, ...extra });

async function decisionIsActive(db, tenantId, userId) {
  return Boolean(userId && await db.tenantMembership.findFirst({
    where: { tenantId, userId, role: "admin", isActive: true, user: { isActive: true, deletedAt: null } },
    select: { id: true }
  }));
}

const grantIsCurrent = (row, context) => row.policyVersion === POLICY_VERSION
  && row.serviceGrantVersion === context.service.grantVersion && row.tokenGrantVersion === context.token.grantVersion;

async function execute(db, context, row, suppliedFingerprint) {
  if (row.fingerprint !== suppliedFingerprint) mutationConflict("FINGERPRINT_MISMATCH");
  if (!pending.includes(row.status)) {
    assertScope(context, row.operation);
    return { draft: mutationReceipt(row) };
  }
  if (row.expiresAt <= new Date()) return { draft: mutationReceipt(await finish(db, row, "expired", { reason: "DRAFT_EXPIRED" })) };
  if (row.status !== "approved") mutationConflict("APPROVAL_REQUIRED");

  const fail = async (reason, state = "conflict") => {
    const saved = await finish(db, row, state, { reason, executeStepId: context.claims.step });
    await audit(db, saved, { action: "access", actorId: context.actor.id, requestId: context.requestId, stepId: context.claims.step, reason });
    return { draft: mutationReceipt(saved) };
  };
  if (!context.can(row.operation) || !grantIsCurrent(row, context)
      || !await decisionIsActive(db, row.tenantId, row.decidedById)) return fail("APPROVAL_STALE");

  const { args, proposal } = readProposal(row);
  if (!validInput(mutationDescriptor(row.operation).input, args)
      || signature(bindingOf(row), args, proposal) !== row.fingerprint) return fail("FINGERPRINT_MISMATCH");

  // CP-only writes share one transaction with the receipt. An unexpected database
  // or transport failure aborts it and can be reconciled by reading this draft.
  await db.$executeRawUnsafe("SAVEPOINT integration_business_write");
  let result;
  try {
    const plan = await planner(row.operation)(db, context, row.operation, args, { executing: true });
    if (signature(bindingOf(row), args, proposalOf(plan)) !== row.fingerprint) mutationConflict();
    context.signal.throwIfAborted();
    if (row.expiresAt <= new Date() || context.token.expiresAt <= new Date()) mutationConflict("APPROVAL_STALE");
    await terminal(db, row, "executing", { executeStepId: context.claims.step });
    result = await plan.apply();
  } catch (error) {
    const status = error.status ?? error.statusCode;
    if (error.code !== "P2025" && error.code !== "P2002" && ![400, 403, 404, 409].includes(status)) throw error;
    await db.$executeRawUnsafe("ROLLBACK TO SAVEPOINT integration_business_write");
    await db.$executeRawUnsafe("RELEASE SAVEPOINT integration_business_write");
    const reason = error instanceof ServiceError && error.status === 409 ? error.code
      : status === 400 ? "INVALID_OPERATION" : "VERSION_CONFLICT";
    return fail(reason, status === 400 ? "failed" : "conflict");
  }
  await db.$executeRawUnsafe("RELEASE SAVEPOINT integration_business_write");
  const saved = await finish(db, row, "succeeded", { result, executeStepId: context.claims.step });
  await audit(db, saved, { action: "access", actorId: context.actor.id, requestId: context.requestId, stepId: context.claims.step });
  return { draft: mutationReceipt(saved) };
}

export async function dispatchMutation(db, context, operation, args) {
  if (operation.endsWith(".prepare")) return prepare(db, context, args);
  const row = await findDraft(db, context, args, !operation.endsWith(".status"));
  if (operation.endsWith(".status")) {
    assertScope(context, row.operation);
    return { draft: mutationReceipt(row) };
  }
  if (operation.endsWith(".execute")) return execute(db, context, row, args.fingerprint);
  const revised = pending.includes(expiresStatus(row)) ? await finish(db, row, "cancelled", { reason: "DRAFT_CANCELLED" }) : row;
  return { draft: mutationReceipt(revised) };
}

export async function decideMutation(db, req, id, { fingerprint, decision }, requestId) {
  await lockMutation(db, req.tenant.id, id);
  const row = await db.serviceMutation.findUnique({ where: { id } });
  if (!row) missingResource();
  if (row.status !== "pending" || expiresStatus(row) === "expired" || row.fingerprint !== fingerprint) mutationConflict("APPROVAL_STALE");

  if (decision === "approve") {
    if (!serviceEnabled()) mutationConflict("APPROVAL_STALE");
    const service = await db.serviceAccount.findUnique({ where: { id: row.serviceAccountId },
      select: { id: true, active: true, audience: true, grantVersion: true, mode: true, scopes: true } });
    const token = await db.apiToken.findUnique({ where: { id: row.tokenId },
      select: { id: true, serviceAccountId: true, grantVersion: true, scopes: true, revokedAt: true, expiresAt: true } });
    const binding = await db.externalIdentityBinding.findFirst({
      where: { id: row.bindingId, revokedAt: null, memberUserId: row.actorId, serviceAccountId: row.serviceAccountId },
      select: { membership: { select: { role: true, isActive: true, user: { select: { isActive: true, deletedAt: true } } } } }
    });
    const actor = binding?.membership;
    const cancelled = await db.serviceCancelledRun.findFirst({ where: {
      bindingId: row.bindingId, runId: row.runId, expiresAt: { gt: new Date() }
    }, select: { runId: true } });
    const descriptor = mutationDescriptor(row.operation);
    if (!service?.active || service.audience !== serviceAudience() || service.mode !== "delegated"
        || !token || token.serviceAccountId !== service.id || token.revokedAt || token.expiresAt <= new Date()
        || !actor?.isActive || !actor.user.isActive || actor.user.deletedAt || cancelled
        || !grantIsCurrent(row, { service, token }) || !descriptor
        || (descriptor.roles && !descriptor.roles.includes(actor.role))
        || (descriptor.feature && !req.license.features.includes(descriptor.feature))
        || !service.scopes.includes(row.operation) || !token.scopes.includes(row.operation)
        || !service.scopes.includes("integration.mutation.execute") || !token.scopes.includes("integration.mutation.execute")) {
      mutationConflict("APPROVAL_STALE");
    }
    const { args, proposal } = readProposal(row);
    if (row.operation === "time.approve" && args.userId === req.user.id) throw new ServiceError(403, "OPERATION_FORBIDDEN");
    if (signature(bindingOf(row), args, proposal) !== row.fingerprint) mutationConflict("FINGERPRINT_MISMATCH");
  }

  const decided = { decidedAt: new Date(), decidedById: req.user.id };
  const saved = decision === "approve" ? await terminal(db, row, "approved", decided)
    : await finish(db, row, "rejected", { ...decided, reason: "APPROVAL_REJECTED" });
  await audit(db, saved, { action: "admin", actorId: req.user.id, requestId, stepId: row.prepareStepId,
    reason: decision === "reject" ? "APPROVAL_REJECTED" : undefined });
  return inspectMutation(saved);
}

export async function cancelRunDrafts(db, context) {
  return db.serviceMutation.updateMany({
    where: { bindingId: context.bindingId, runId: context.claims.run, status: { in: pending } },
    data: { status: "cancelled", reason: "RUN_CANCELLED", encryptedProposal: Prisma.DbNull }
  });
}
