import { berlinDate } from "../../../../Engine/src/time-tracking/berlin.js";
import { day } from "../../../../Engine/src/management/utils/dates.mjs";
import { calculateSetup } from "../../../../Engine/src/management/calculation/accounting.mjs";
import { prepareSetupConfig } from "../../../../Engine/src/management/config/normalize.mjs";
import { operationalConfig, loadTimeEntries } from "../management/services/snapshots.js";
import { asMoney, forecast, remainingCents } from "../management/office/cash.js";
import { planRows } from "../management/office/plans.js";
import { invoiceTypes, issuedStatuses } from "../management/office/sources.js";
import { sourceItems } from "../commercial/commercial.service.js";
import { nextDocumentNumber } from "../commercial/commercial.controller.js";
import { commercialDocumentData } from "../commercial/commercial.validation.js";
import { s3Upload } from "../../infrastructure/storage/s3.js";
import { projectAccessWhere } from "../../middleware/resourceAuthorization.middleware.js";
import { checkVersion, target } from "./crm.js";
import { hasFeature, invalidInput, missingResource, mutationConflict, pageRows, ServiceError } from "./input.js";

const currency = "EUR";
const MAX_DAYS = 93;
function windowOf(args) {
  const from = new Date(`${args.from}T00:00:00Z`), to = new Date(`${args.to}T23:59:59.999Z`);
  if (to < from || to - from > MAX_DAYS * 86_400_000) invalidInput();
  return { gte: from, lte: to };
}

async function summary(db, context, args) {
  windowOf(args);
  const today = berlinDate(new Date());
  // A full cash position can indirectly expose protected personnel movements.
  // The summary profile works with document-backed flows until explicitly expanded.
  const includePrivate = context.can("employee.read.compensation");
  const rows = (await planRows(db, { license: context.license }, args.to > today ? args.to : today))
    .filter(row => includePrivate || ["commercial", "paperless"].includes(row.source));
  const balance = includePrivate ? await db.managementOpeningBalance.findFirst() : null;
  const { flow, ...totals } = forecast(rows, balance, args.from, args.to, today);
  const open = rows.filter(row => !row.cancelled && !row.sourceIssue && day(row.dueDate) >= args.from && day(row.dueDate) <= args.to);
  const remaining = kind => asMoney(open.filter(row => row.kind === kind).reduce((sum, row) => sum + remainingCents(row), 0n));
  return {
    currency, from: args.from, to: args.to, asOf: new Date(), coverage: includePrivate ? "full-office-forecast" : "linked-documents",
    forecast: totals, openReceivables: remaining("income"), openPayables: remaining("expense")
  };
}

async function details(db, context, args) {
  const range = windowOf(args);
  const { rows, nextCursor } = hasFeature(context, "crm") ? await pageRows(db.commercialDocument, {
    documentType: { in: invoiceTypes }, status: { in: issuedStatuses }, currency, issuedAt: range
  }, { id: true, documentType: true, documentNumber: true, issuedAt: true, dueAt: true, totals: true, updatedAt: true }, args,
  [{ issuedAt: "desc" }, { id: "desc" }]) : { rows: [], nextCursor: null };
  const goals = await db.managementAnnualGoal.findMany({
    where: { targetDate: range }, take: 25, orderBy: [{ targetDate: "asc" }, { id: "asc" }],
    select: { id: true, title: true, unit: true, targetDate: true, targetValue: true, actualValue: true, updatedAt: true }
  });
  return { currency, invoices: rows.map(({ totals, ...row }) => ({
    ...row, gross: Number.isFinite(totals?.gross) ? totals.gross : null
  })), nextCursor, annualGoals: goals.map(row => ({ ...row, targetValue: row.targetValue.toString(), actualValue: row.actualValue?.toString() ?? null })), asOf: new Date() };
}

async function rates(db, context, { year }) {
  if (!context.can("employee.read.compensation")) throw new ServiceError(403, "OPERATION_FORBIDDEN");
  const period = await db.managementPeriod.findFirst({ where: { year }, select: { id: true, config: true, revision: true, updatedAt: true } });
  if (!period) missingResource();
  const config = operationalConfig(prepareSetupConfig({ config: period.config }));
  const timeEntries = await loadTimeEntries(db, year);
  const calculation = calculateSetup(config, { year, timeEntries });
  return {
    currency, year, revision: period.revision, sourceId: period.id, updatedAt: period.updatedAt,
    rates: (calculation.rates ?? []).slice(0, 25).map(row => ({
      id: row.id, name: row.name, plannedHours: row.plannedHours ?? row.hours ?? null,
      rate: row.fullRate ?? null
    }))
  };
}

async function snapshots(db, context, args) {
  if (!hasFeature(context, "work-preparation") || !await db.project.findFirst({
    where: { id: args.projectId, deletedAt: null, ...projectAccessWhere(context.actor) }, select: { id: true }
  })) missingResource();
  const { rows, nextCursor } = await pageRows(db.calculationSnapshot, { projectId: args.projectId }, {
    id: true, projectId: true, sourceVersion: true, releasedAt: true,
    plannedHours: true, actualHours: true, varianceHours: true, materialCost: true, plan: true, actual: true
  }, args, [{ releasedAt: "desc" }, { id: "desc" }]);
  return { currency, hoursUnit: "h", nextCursor, items: rows.map(({ plan, actual, ...row }) => {
    const planned = Array.isArray(plan?.costCenters) ? plan.costCenters : [];
    const recorded = Array.isArray(actual?.costCenters) ? actual.costCenters : [];
    const centers = [...new Set([...planned, ...recorded].map(center => center.id).filter(Boolean))].slice(0, 20);
    const hoursFor = (entries, id) => entries.find(center => center.id === id)?.hours ?? null;
    return { ...row, centers: centers.map(id => ({
      id, label: String(planned.find(center => center.id === id)?.name ?? recorded.find(center => center.id === id)?.name ?? id).slice(0, 120),
      plannedHours: hoursFor(planned, id), actualHours: hoursFor(recorded, id)
    })) };
  }) };
}

async function calculationSource(db, context, args) {
  if (!hasFeature(context, "crm") || !hasFeature(context, "work-preparation") || !context.can("customers.read.basic")) {
    throw new ServiceError(403, "OPERATION_FORBIDDEN");
  }
  if (Boolean(args.projectId) === Boolean(args.commissionId)) invalidInput();
  const id = args.projectId ?? args.commissionId;
  const kind = args.projectId ? "project" : "commission";
  const delegate = kind === "project" ? db.project : db.commission;
  const row = await delegate.findFirst({
    where: { id, customerId: args.customerId, customer: { deletedAt: null },
      ...(kind === "project" && { deletedAt: null, ...projectAccessWhere(context.actor) }) },
    select: { id: true, title: true, updatedAt: true }
  });
  if (!row) missingResource();
  return { id: row.id, customerId: args.customerId, kind, title: row.title.slice(0, 180), version: row.updatedAt };
}

const finiteTotal = row => [row.net, row.vat, row.gross].every(amount => Number.isFinite(amount) && amount >= 0);
const sources = ["calculation.json", "procurement.json"];
const fileSelect = { id: true, serverVersion: true, updatedAt: true, fileName: true };

export async function planCalculation(db, context, operation, args) {
  if (!hasFeature(context, "crm") || !hasFeature(context, "work-preparation")
      || !context.can("customers.read.basic") || !context.can("calculation.read")) throw new ServiceError(403, "OPERATION_FORBIDDEN");
  const editing = operation === "calculation.update";
  const old = editing ? await db.commercialDocument.findFirst({
    where: { id: args.id, documentType: "quote", status: "draft", issuedAt: null, currency },
    select: { id: true, customerId: true, projectId: true, commissionId: true, title: true, updatedAt: true, totals: true }
  }) : null;
  if (editing) checkVersion(old, args.expectedVersion);
  const ids = { customerId: old?.customerId ?? args.customerId,
    projectId: old?.projectId ?? args.projectId ?? null, commissionId: old?.commissionId ?? args.commissionId ?? null };
  if (Boolean(ids.projectId) === Boolean(ids.commissionId)) invalidInput();
  const customer = await db.customer.findFirst({ where: { id: ids.customerId, deletedAt: null }, select: { id: true, updatedAt: true } });
  if (!customer) missingResource();
  const reference = ids.projectId ? await db.project.findFirst({
    where: { id: ids.projectId, customerId: customer.id, deletedAt: null, ...projectAccessWhere(context.actor) },
    select: { id: true, updatedAt: true }
  }) : await db.commission.findFirst({ where: { id: ids.commissionId, customerId: customer.id },
    select: { id: true, updatedAt: true } });
  if (!reference) missingResource();
  if (!editing) checkVersion(reference, args.expectedVersion);
  const projects = ids.projectId ? [reference] : await db.project.findMany({
    where: { commissionId: ids.commissionId, customerId: customer.id, deletedAt: null, ...projectAccessWhere(context.actor) },
    select: { id: true, updatedAt: true }, orderBy: { id: "asc" }, take: 9
  });
  if (!projects.length || projects.length > 8) invalidInput();
  const files = await db.file.findMany({
    where: { projectId: { in: projects.map(row => row.id) }, fileName: { in: sources }, deletedAt: null },
    select: fileSelect, orderBy: { id: "asc" }, take: 17
  });
  if (files.length > 16) mutationConflict("CALCULATION_SOURCE_CONFLICT");
  let items;
  try {
    items = await sourceItems(ids, db, { strict: true, client: s3Upload, maxBytes: 512 * 1024,
      signal: AbortSignal.any([context.signal, AbortSignal.timeout(2200)]) });
  } catch (error) {
    if (error.statusCode === 424) throw new ServiceError(424, "CALCULATION_SOURCE_UNAVAILABLE");
    if (error.statusCode === 409) mutationConflict("CALCULATION_SOURCE_MISSING");
    throw error;
  }
  if (!items.length || items.some(item => !Number.isFinite(item.unitPrice) || item.unitPrice <= 0)) mutationConflict("CALCULATION_SOURCE_MISSING");
  const normalized = commercialDocumentData({ documentType: "quote", status: "draft", title: args.title ?? old?.title, items });
  if (!finiteTotal(normalized.totals)) invalidInput();
  const template = await db.documentTemplate.findFirst({
    where: { documentType: "quote", status: "active", isDefault: true }, select: { id: true, updatedAt: true, analysis: true }
  });
  const targets = [
    target("customer", customer), target(ids.projectId ? "project" : "commission", reference),
    ...(!ids.projectId ? projects.map(row => target("project", row)) : []),
    ...files.map(row => ({ ...target("calculationSource", row), fileVersion: row.serverVersion })),
    ...(old ? [target("quote", old)] : []), ...(template ? [target("template", template)] : [])
  ];
  return {
    targets,
    before: old ? { title: old.title, totals: old.totals } : {},
    after: { ...ids, title: normalized.title, status: "draft", totals: normalized.totals,
      positions: normalized.items.map(({ description, quantity, unit, unitPrice }) => ({ description, quantity, unit, unitPrice })) },
    apply: async () => {
      const row = old ? await db.commercialDocument.update({
        where: { id: old.id, updatedAt: old.updatedAt, status: "draft" },
        data: { title: normalized.title, items: normalized.items, totals: normalized.totals }, select: { id: true }
      }) : await db.commercialDocument.create({
        data: { ...normalized, ...ids, currency, documentNumber: await nextDocumentNumber("quote", db),
          templateId: template?.analysis?.version === 4 ? template.id : null, createdById: context.actor.id }, select: { id: true }
      });
      return { id: row.id, href: `/Belege/${row.id}` };
    }
  };
}

export const financeReads = {
  "finance.read.summary": summary, "finance.read.detail": details, "finance.read.rates": rates, "calculation.read": snapshots, "calculation.read.source": calculationSource
};
