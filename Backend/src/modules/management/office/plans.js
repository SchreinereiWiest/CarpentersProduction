import { day } from "../../../../../Engine/src/management/utils/dates.mjs";
import { workAssignmentAccess } from "../../assignments/work-assignment.service.js";
import { dateValue, invalid, textValue, uuid } from "../services/validation/values.js";
import {
  asMoney, occurrenceDays, occurrenceKey, OFFICE_PLAN, OFFICE_SERIES, paidCents, planStatus,
  positiveAmount, remainingCents
} from "./cash.js";
import { sourceDocuments, sourceIdOf, sourceIssue } from "./sources.js";

const payments = { where: { source: "manual_confirmed" }, orderBy: [{ date: "asc" }, { id: "asc" }] };
export const planInclude = { payments };

export function moneyDate(value, label) {
  const date = dateValue(value, label);
  if (value < "2000-01-01" || value > "2199-12-31") invalid(`${label}: Datum zwischen 2000 und 2199 wählen.`);
  return date;
}

export async function planData(db, body, today, previous, source) {
  const kind = source?.kind ?? previous?.kind ?? body.kind;
  if (!["expense", "income"].includes(kind)) invalid("Einnahme oder Ausgabe auswählen.");
  const projectId = uuid(source?.projectId ?? body.projectId);
  const customerId = uuid(source?.customerId ?? body.customerId);
  const commissionId = uuid(source?.commissionId ?? body.commissionId);
  const project = projectId ? await db.project.findFirst({ where: { id: projectId, deletedAt: null }, select: { id: true } }) : null;
  const customer = customerId ? await db.customer.findFirst({ where: { id: customerId, deletedAt: null }, select: { id: true } }) : null;
  const commission = commissionId ? await db.commission.findFirst({ where: { id: commissionId }, select: { id: true, customerId: true } }) : null;
  if (projectId && !project || customerId && !customer || commissionId && (!commission || (customerId && commission.customerId !== customerId))) {
    invalid("Projekt, Kunde oder Kommission ist nicht verfügbar.");
  }
  return {
    kind, projectId, customerId, commissionId,
    title: textValue(body.title, "Beschreibung", true, 600),
    counterparty: textValue(body.counterparty, "Geschäftspartner", false, 300),
    note: textValue(body.note, "Notiz", false, 4000),
    costTypeId: textValue(body.costTypeId, "Kostenart", false, 120),
    centerId: textValue(body.centerId, "Kostenstelle", false, 120),
    amount: positiveAmount(body.amount),
    date: previous?.date ?? moneyDate(today, "Anlagedatum"),
    documentDate: body.date ? moneyDate(body.date, "Belegdatum") : null,
    dueDate: moneyDate(body.dueDate, "Fälligkeit"),
    expectedDate: body.expectedDate ? moneyDate(body.expectedDate, "Erwarteter Zahlungstag") : null
  };
}

function virtualPlan(series, date) {
  return {
    id: occurrenceKey(series.id, date), basis: OFFICE_PLAN, seriesId: series.id,
    occurrenceDate: moneyDate(date, "Serientermin"), dueDate: moneyDate(date, "Serientermin"),
    date: moneyDate(date, "Serientermin"), expectedDate: null, version: -1, payments: [],
    kind: series.kind, amount: series.amount, title: series.title, note: series.note,
    counterparty: series.counterparty, projectId: series.projectId, customerId: series.customerId,
    commissionId: series.commissionId, centerId: series.centerId, costTypeId: series.costTypeId,
    reminderAssigneeId: series.reminderAssigneeId, source: "series"
  };
}

export async function resolvePlan(db, key, materialize = false) {
  if (typeof key !== "string") invalid("Planung fehlt.");
  const [rawId, occurrence, ...extra] = key.split("@");
  const id = uuid(rawId);
  if (!id || extra.length) invalid("Ungültige Planung.");
  if (!occurrence) {
    const row = await db.managementTransaction.findFirst({ where: { id, basis: OFFICE_PLAN }, include: planInclude });
    if (!row) invalid("Planung nicht gefunden.", 404);
    return row;
  }
  const occurrenceDate = moneyDate(occurrence, "Serientermin");
  const stored = await db.managementTransaction.findFirst({
    where: { basis: OFFICE_PLAN, seriesId: id, occurrenceDate }, include: planInclude
  });
  if (stored) return stored;
  const series = await db.managementTransaction.findFirst({ where: { id, basis: OFFICE_SERIES } });
  if (!series || ![...occurrenceDays(series, occurrence)].includes(occurrence)) invalid("Serientermin nicht gefunden.", 404);
  const row = virtualPlan(series, occurrence);
  if (!materialize) return row;
  const { id: _key, payments: _payments, ...data } = row;
  return db.managementTransaction.create({ data, include: planInclude });
}

export async function planRows(db, req, end) {
  // Retain past obligations and transactions with actuals for the balance.
  const through = moneyDate(end, "Zeitraumende");
  const stored = await db.managementTransaction.findMany({
    where: { basis: OFFICE_PLAN, OR: [
      { dueDate: { lte: through } }, { expectedDate: { lte: through } }, { payments: { some: { source: "manual_confirmed" } } }
    ] },
    include: planInclude
  });
  const templates = await db.managementTransaction.findMany({
    where: { basis: OFFICE_SERIES, date: { lte: through } }
  });
  const overrides = stored.filter(row => row.seriesId).map(row => occurrenceKey(row.seriesId, row.occurrenceDate));
  // An occurrence moved outside the interval must still suppress its virtual row.
  const allMoved = await db.managementTransaction.findMany({
    where: { basis: OFFICE_PLAN, seriesId: { not: null }, occurrenceDate: { lte: through } },
    select: { seriesId: true, occurrenceDate: true }
  });
  const materialized = new Set([...overrides, ...allMoved.map(row => occurrenceKey(row.seriesId, row.occurrenceDate))]);
  const rows = [...stored];
  for (const series of templates) {
    for (const date of occurrenceDays(series, end)) {
      if (!materialized.has(occurrenceKey(series.id, date))) rows.push(virtualPlan(series, date));
    }
  }
  const documents = await sourceDocuments(db, stored, req.license?.features?.includes("crm"));
  return rows.map(row => ({ ...row, sourceIssue: sourceIssue(row, documents.get(row.sourceKey)) }));
}

export async function presentPlans(db, req, rows, today) {
  const ids = [...new Set(rows.map(row => row.assignmentId).filter(Boolean))];
  const assignments = await db.workAssignment.findMany({
    where: { id: { in: ids }, ...workAssignmentAccess(req.user) }, select: { id: true }
  });
  const allowed = new Set(assignments.map(row => row.id));
  const crm = req.license?.features?.includes("crm");
  return rows.map(row => {
    const sourceId = row.source === "commercial" && !crm ? null : sourceIdOf(row);
    const status = planStatus(row, today);
    return {
      id: row.id, kind: row.kind, title: row.title, note: row.note, counterparty: row.counterparty,
      amount: String(row.amount), paid: asMoney(paidCents(row)), remaining: asMoney(remainingCents(row)),
      date: day(row.documentDate), dueDate: day(row.dueDate), expectedDate: day(row.expectedDate),
      projectId: row.projectId, customerId: row.customerId, commissionId: row.commissionId,
      centerId: row.centerId, costTypeId: row.costTypeId, status, cancelled: Boolean(row.cancelled),
      overdue: !row.cancelled && remainingCents(row) > 0n && day(row.dueDate) < today,
      ledgerStatus: "unknown", sourceIssue: row.sourceIssue,
      source: row.source, sourceId, sourceHref: sourceId
        ? row.source === "paperless" ? `/api/paperless/documents/${sourceId}/content` : `/Belege/${sourceId}` : null,
      assignmentId: allowed.has(row.assignmentId) ? row.assignmentId : null,
      hasReminder: Boolean(row.assignmentId), occurrenceDate: day(row.occurrenceDate), version: row.version,
      payments: row.payments
    };
  });
}
