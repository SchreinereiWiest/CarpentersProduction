import express from "express";
import prisma from "../../../infrastructure/database/prisma.js";
import { getTenantId } from "../../../infrastructure/database/tenant-context.js";
import { day, today } from "../../../../../Engine/src/management/utils/dates.mjs";
import { createWorkAssignment, workAssignmentAccess } from "../../assignments/work-assignment.service.js";
import { run } from "../services/http.js";
import { invalid, textValue, uuid } from "../services/validation/values.js";
import { asMoney, cents, forecast, occurrenceDays, occurrenceKey, OFFICE_PLAN, OFFICE_SERIES, paidCents, plusDays, plusMonths, positiveAmount, remainingCents } from "./cash.js";
import { asPage, officeTasks, offsetOf, outgoing, pageSize, receipts } from "./cockpit.js";
import { moneyDate, planData, planRows, presentPlans, resolvePlan } from "./plans.js";
import { planSource, sourceDocuments, sourceIssue, sourceKeyFor, validateSourceAmount } from "./sources.js";

const router = express.Router();
const requiredId = value => uuid(value) || invalid("Eindeutige Kennung fehlt.");
const writeOptions = { isolationLevel: "Serializable" };
const read = operation => prisma.$transaction(operation, { isolationLevel: "RepeatableRead" });

async function audit(db, req, id, action, metadata) {
  await db.auditLog.create({ data: {
    actorUserId: req.user.id, entityType: "ManagementOffice", entityId: String(id), action: `management.office.${action}`, metadata
  } });
}

async function write(operation) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(operation, writeOptions);
    } catch (error) {
      if (attempt === 2 || !["P2034", "P2002"].includes(error.code)) throw error;
    }
  }
}

function checkSourceSnapshot(source, snapshot) {
  if (snapshot && Object.entries(source.snapshot).some(([field, value]) => snapshot[field] !== value)) {
    invalid("Der Quellbeleg hat sich geändert. Bitte neu öffnen.", 409);
  }
}

function checkVersion(row, version) {
  if (version !== row.version) invalid("Die Planung wurde inzwischen geändert. Bitte neu laden.", 409);
}

async function detail(db, req, id) {
  const row = await resolvePlan(db, id);
  const documents = await sourceDocuments(db, [row], req.license?.features?.includes("crm"));
  const [result] = await presentPlans(db, req, [{ ...row, sourceIssue: sourceIssue(row, documents.get(row.sourceKey)) }], today());
  return result;
}

router.get("/receipts", run(async (req, res) => res.json(await read(db => receipts(db, req)))));
router.get("/tasks", run(async (req, res) => res.json(await read(db => officeTasks(db, req)))));
router.get("/invoices", run(async (req, res) => res.json(await read(db => outgoing(db, req)))));

router.get("/overview", run(async (req, res) => {
  const date = today();
  const end = plusDays(date, 29);
  res.json(await read(async db => {
    const tasks = await officeTasks(db, req, true);
    const receiptCount = await receipts(db, req, true);
    const rows = await planRows(db, req, end);
    const overdue = rows.filter(row => !row.cancelled && remainingCents(row) > 0n && day(row.dueDate) < date)
      .sort((a, b) => day(a.dueDate).localeCompare(day(b.dueDate))).slice(0, 5);
    return { taskCount: tasks.count, tasks: tasks.rows, receiptCount, ...forecast(rows, null, date, end, date),
      overdueRows: await presentPlans(db, req, overdue, date), updatedAt: new Date() };
  }));
}));

router.get("/plans", run(async (req, res) => {
  const date = today();
  const start = req.query.start ? day(moneyDate(req.query.start, "Zeitraumbeginn")) : date;
  const end = req.query.end ? day(moneyDate(req.query.end, "Zeitraumende")) : plusDays(date, 29);
  if (end < start || end > plusMonths(start, 12)) invalid("Bitte einen Zeitraum von höchstens zwölf Monaten auswählen.");
  const result = await read(async db => {
    const rows = await planRows(db, req, end > date ? end : date);
    const balance = await db.managementOpeningBalance.findFirst();
    const overview = forecast(rows, balance, start, end, date);
    const filter = req.query.filter || "all";
    const needle = String(req.query.search || "").slice(0, 120).trim().toLocaleLowerCase("de");
    const isInRange = value => value >= start && value <= end;
    const selected = rows.filter(row => {
      if (["income", "expense"].includes(req.query.kind) && row.kind !== req.query.kind) return false;
      if (needle && ![row.title, row.counterparty].some(value => value?.toLocaleLowerCase("de").includes(needle))) return false;
      const open = !row.cancelled && remainingCents(row) > 0n;
      const overdue = open && day(row.dueDate) < date;
      const planned = open && isInRange(day(row.expectedDate || row.dueDate));
      const actual = row.payments.some(payment => isInRange(day(payment.date)));
      if (filter === "overdue") return overdue;
      if (filter === "actual") return actual;
      if (filter === "planned") return planned;
      if (filter === "review") return open && row.sourceIssue;
      if (filter === "cancelled") return row.cancelled && isInRange(day(row.expectedDate || row.dueDate));
      return isInRange(day(row.expectedDate || row.dueDate)) || actual || overdue;
    });
    const dateOf = row => day(row.expectedDate || row.dueDate);
    const direction = req.query.sort === "desc" ? -1 : 1;
    selected.sort((a, b) => direction * dateOf(a).localeCompare(dateOf(b)) || a.id.localeCompare(b.id));
    const offset = offsetOf(req);
    return { ...asPage(await presentPlans(db, req, selected.slice(offset, offset + pageSize + 1), date)),
      ...overview, openingBalance: balance, today: date, updatedAt: new Date() };
  });
  res.json(result);
}));

router.get("/source/:type/:id", run(async (req, res) => {
  res.json(await read(async db => {
    const { type, id } = req.params;
    const source = await planSource(db, req, type, id);
    const plan = await db.managementTransaction.findFirst({
      where: { basis: OFFICE_PLAN, sourceKey: sourceKeyFor(type, source.sourceId) }, select: { id: true }
    });
    const needle = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 120) : "";
    const matches = type === "paperless" && !plan ? await db.managementTransaction.findMany({
      where: { basis: OFFICE_PLAN, kind: "expense", cancelled: false, sourceKey: null,
        ...(needle ? { OR: ["title", "counterparty"].map(field => ({ [field]: { contains: needle, mode: "insensitive" } })) }
          : source.counterparty ? { counterparty: { equals: source.counterparty, mode: "insensitive" } } : {}) },
      orderBy: { dueDate: "asc" }, take: 10, select: { id: true, title: true, amount: true, dueDate: true, version: true }
    }) : [];
    return { ...source, planId: plan?.id, matches };
  }));
}));

router.get("/plans/:id", run(async (req, res) => res.json(await read(db => detail(db, req, req.params.id)))));

router.get("/plans/:id/history", run(async (req, res) => {
  const result = await read(async db => {
    const plan = await resolvePlan(db, req.params.id);
    const rows = await db.auditLog.findMany({
      where: { entityType: "ManagementOffice", entityId: plan.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: pageSize + 1, skip: offsetOf(req),
      include: { actorUser: { select: { firstName: true, lastName: true, login: true } } }
    });
    return asPage(rows);
  });
  res.json(result);
}));

router.post("/plans", run(async (req, res) => {
  const body = req.body ?? {};
  const id = requiredId(body.id);
  const result = await write(async db => {
    const source = body.source ? await planSource(db, req, body.source, body.sourceId) : null;
    const sourceKey = source ? sourceKeyFor(source.source, source.sourceId) : null;
    const current = await db.managementTransaction.findFirst({
      where: { basis: OFFICE_PLAN, OR: [{ id }, ...(sourceKey ? [{ sourceKey }] : [])] }, select: { id: true }
    });
    if (current) return current;
    if (source && !source.eligible) invalid("Dieser Beleg kann derzeit nicht eingeplant werden.", 409);
    const data = await planData(db, body, today(), null, source);
    if (source) {
      checkSourceSnapshot(source, body.snapshot);
      validateSourceAmount(source, data.amount, body.confirmAdvances);
    }
    const row = await db.managementTransaction.create({ data: {
      ...data, id, basis: OFFICE_PLAN, source: source?.source || "manual", sourceKey,
      ...(source ? { sourceSnapshot: source.snapshot } : {})
    } });
    await audit(db, req, row.id, "created", { amount: data.amount, dueDate: day(data.dueDate), sourceKey });
    return row;
  });
  res.json({ id: result.id });
}));

router.patch("/plans/:id", run(async (req, res) => {
  const body = req.body ?? {};
  const id = await write(async db => {
    const row = await resolvePlan(db, req.params.id, true);
    checkVersion(row, body.version);
    const review = body.action !== "cancel" && body.reviewSource === true && row.sourceKey;
    const source = review ? await planSource(db, req, row.source, row.sourceKey.split(":")[2]) : null;
    const data = body.action === "cancel" ? { cancelled: body.cancelled === true }
      : await planData(db, { ...row, date: day(row.documentDate), dueDate: day(row.dueDate), expectedDate: day(row.expectedDate), ...body }, today(), row);
    if (source && !source.eligible) invalid("Die Quelle ist nicht für die Planung freigegeben.", 409);
    if (source) {
      checkSourceSnapshot(source, body.snapshot);
      validateSourceAmount(source, data.amount, body.confirmAdvances);
    }
    if (!source && row.source === "commercial" && data.amount && cents(data.amount) !== cents(row.amount)) {
      invalid("Bitte zum Ändern des Rechnungsbetrags den aktuellen Quellbeleg bestätigen.");
    }
    if (data.amount && cents(data.amount) < paidCents(row)) invalid("Der Planbetrag darf erfasste Zahlungen nicht unterschreiten.");
    await db.managementTransaction.update({ where: { id: row.id }, data: {
      ...data, ...(source ? { sourceSnapshot: source.snapshot } : {}), version: { increment: 1 }
    } });
    await audit(db, req, row.id, body.action === "cancel" ? "cancellation" : "updated", {
      before: { amount: String(row.amount), dueDate: day(row.dueDate), expectedDate: day(row.expectedDate), cancelled: row.cancelled },
      after: { amount: data.amount ?? String(row.amount), dueDate: day(data.dueDate ?? row.dueDate),
        expectedDate: day(data.expectedDate === undefined ? row.expectedDate : data.expectedDate), cancelled: data.cancelled ?? row.cancelled }
    });
    return row.id;
  });
  res.json({ id });
}));

router.post("/plans/:id/document", run(async (req, res) => {
  const body = req.body ?? {};
  const result = await write(async db => {
    const source = await planSource(db, req, "paperless", body.sourceId);
    if (!source.eligible) invalid("Dieser Beleg ist ausgeblendet.", 409);
    const key = sourceKeyFor(source.source, source.sourceId);
    const current = await db.managementTransaction.findFirst({ where: { basis: OFFICE_PLAN, sourceKey: key }, select: { id: true } });
    if (current) return { id: current.id, alreadyLinked: true };
    const row = await resolvePlan(db, req.params.id, true);
    checkVersion(row, body.version);
    if (row.kind !== "expense" || row.cancelled || row.sourceKey) invalid("Die Ausgabe ist für diese Zuordnung nicht verfügbar.", 409);
    await db.managementTransaction.update({ where: { id: row.id }, data: {
      source: source.source, sourceKey: key, sourceSnapshot: source.snapshot, version: { increment: 1 }
    } });
    await audit(db, req, row.id, "document_linked", { sourceKey: key });
    return { id: row.id };
  });
  res.json(result);
}));

router.post("/plans/:id/payments", run(async (req, res) => {
  const body = req.body ?? {};
  const paymentId = requiredId(body.id);
  const amount = positiveAmount(body.amount);
  const date = moneyDate(body.date, "Zahlungsdatum");
  if (day(date) > today() || body.confirmed !== true) invalid("Bitte eine bereits erfolgte Zahlung ausdrücklich bestätigen.");
  const result = await write(async db => {
    const row = await resolvePlan(db, req.params.id, true);
    const existing = row.payments.find(payment => payment.id === paymentId);
    if (existing) return { id: row.id };
    checkVersion(row, body.version);
    if (cents(amount) > remainingCents(row)) invalid("Der Zahlbetrag überschreitet den offenen Restbetrag.");
    await db.managementPayment.create({ data: {
      id: paymentId, transactionId: row.id, amount, date, source: "manual_confirmed",
      note: textValue(body.note, "Zahlungsnotiz", false, 4000)
    } });
    await db.managementTransaction.update({ where: { id: row.id }, data: { version: { increment: 1 } } });
    await audit(db, req, row.id, "payment_confirmed", { paymentId, amount, date: day(date) });
    return { id: row.id };
  });
  res.json(result);
}));

router.put("/opening-balance", run(async (req, res) => {
  const body = req.body ?? {};
  const date = moneyDate(body.date, "Stichtag");
  const amount = asMoney(cents(body.amount));
  const note = textValue(body.note, "Quelle", true, 300);
  if (day(date) > today() || body.confirmed !== true) invalid("Bitte den manuellen Tagesendbestand zu einem vergangenen oder heutigen Stichtag bestätigen.");
  const tenantId = getTenantId();
  await write(async db => {
    const previous = await db.managementOpeningBalance.findFirst();
    if ((previous?.version ?? null) !== body.version) invalid("Der Startbestand wurde inzwischen geändert. Bitte neu laden.", 409);
    if (previous) await db.managementOpeningBalance.update({ where: { tenantId }, data: { date, amount, note, version: { increment: 1 } } });
    else await db.managementOpeningBalance.create({ data: { date, amount, note } });
    await audit(db, req, tenantId, "opening_balance", {
      before: previous ? { date: day(previous.date), amount: String(previous.amount), note: previous.note } : null,
      after: { date: day(date), amount, note }
    });
  });
  res.json({ saved: true });
}));

async function activeMember(db, req, id) {
  if (!id) return;
  const member = await db.tenantMembership.findFirst({
    where: { tenantId: req.tenant.id, userId: id, isActive: true, user: { isActive: true, deletedAt: null } },
    select: { id: true }
  });
  if (!member) invalid("Bearbeiter ist nicht verfügbar.");
}

router.post("/series", run(async (req, res) => {
  const body = req.body ?? {};
  const id = requiredId(body.id);
  const repeatMonths = Number(body.repeatMonths);
  if (![1, 3, 12].includes(repeatMonths)) invalid("Bitte monatlich, quartalsweise oder jährlich auswählen.");
  const start = moneyDate(body.dueDate, "Serienbeginn");
  const repeatUntil = body.repeatUntil ? moneyDate(body.repeatUntil, "Serienende") : null;
  if (repeatUntil && repeatUntil < start) invalid("Serienende liegt vor dem Beginn.");
  const reminderAssigneeId = uuid(body.reminderAssigneeId);
  await write(async db => {
    await activeMember(db, req, reminderAssigneeId);
    if (await db.managementTransaction.findFirst({ where: { id, basis: OFFICE_SERIES } })) return;
    const data = await planData(db, body, today());
    await db.managementTransaction.create({ data: {
      ...data, id, date: start, basis: OFFICE_SERIES, source: "series", repeatMonths, repeatUntil, reminderAssigneeId
    } });
    await audit(db, req, id, "series_created", { amount: data.amount, start: day(start), repeatMonths, end: day(repeatUntil) });
  });
  res.json({ id });
}));

router.get("/series", run(async (req, res) => {
  const rows = await prisma.managementTransaction.findMany({
    where: { basis: OFFICE_SERIES }, orderBy: [{ date: "desc" }, { id: "asc" }], skip: offsetOf(req), take: pageSize + 1,
    select: { id: true, title: true, kind: true, amount: true, date: true, repeatMonths: true, repeatUntil: true, reminderAssigneeId: true, version: true }
  });
  res.json(asPage(rows));
}));

async function addReminder(db, req, row, assigneeId) {
  const task = await createWorkAssignment(db, {
    kind: "task", isOffice: true, title: "Zahlungstermin prüfen", href: "", projectId: row.projectId,
    dueDate: row.expectedDate || row.dueDate, createdById: req.user.id
  }, [assigneeId]);
  await db.managementTransaction.update({ where: { id: row.id }, data: { assignmentId: task.id, version: { increment: 1 } } });
  await audit(db, req, row.id, "reminder_created", { assignmentId: task.id });
  return { id: row.id, assignmentId: task.id };
}

router.post("/plans/:id/reminder", run(async (req, res) => {
  const requested = uuid(req.body?.assigneeId);
  const result = await write(async db => {
    const row = await resolvePlan(db, req.params.id, true);
    if (row.assignmentId) {
      const current = await db.workAssignment.findFirst({ where: { id: row.assignmentId, ...workAssignmentAccess(req.user) } });
      return { id: row.id, assignmentId: current?.id ?? null };
    }
    const assigneeId = requested || row.reminderAssigneeId;
    if (!assigneeId || row.cancelled || !remainingCents(row)) invalid("Für einen offenen Termin bitte einen Bearbeiter auswählen.");
    await activeMember(db, req, assigneeId);
    return addReminder(db, req, row, assigneeId);
  });
  res.json(result);
}));

router.patch("/series/:id", run(async (req, res) => {
  const id = requiredId(req.params.id);
  const body = req.body ?? {};
  const end = body.repeatUntil ? moneyDate(body.repeatUntil, "Serienende") : null;
  await write(async db => {
    const series = await db.managementTransaction.findFirst({ where: { id, basis: OFFICE_SERIES } });
    if (!series) invalid("Wiederholung nicht gefunden.", 404);
    checkVersion(series, body.version);
    if (end && end < series.date) invalid("Serienende liegt vor dem Beginn.");
    await db.managementTransaction.update({ where: { id }, data: { repeatUntil: end, version: { increment: 1 } } });
    await audit(db, req, id, "series_end_changed", { before: day(series.repeatUntil), after: day(end) });
  });
  res.json({ saved: true });
}));

router.post("/series/:id/reminders", run(async (req, res) => {
  const id = requiredId(req.params.id);
  const start = today();
  const end = plusDays(start, 29);
  const created = await write(async db => {
    const series = await db.managementTransaction.findFirst({ where: { id, basis: OFFICE_SERIES } });
    if (!series) invalid("Wiederholung nicht gefunden.", 404);
    if (!series.reminderAssigneeId) invalid("Für die Wiederholung fehlt ein Bearbeiter.");
    await activeMember(db, req, series.reminderAssigneeId);
    let count = 0;
    for (const date of occurrenceDays(series, end)) {
      if (date < start) continue;
      const row = await resolvePlan(db, occurrenceKey(id, date), true);
      const effectiveDate = day(row.expectedDate || row.dueDate);
      if (row.assignmentId || row.cancelled || !remainingCents(row) || effectiveDate < start || effectiveDate > end) continue;
      await addReminder(db, req, row, series.reminderAssigneeId);
      count++;
    }
    return count;
  });
  res.json({ created });
}));

export default router;
