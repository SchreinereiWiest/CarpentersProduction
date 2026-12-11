import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { day, today } from "../../../Engine/src/management/utils/dates.mjs";
import { plusDays } from "../../src/modules/management/office/cash.js";

const url = process.env.OFFICE_TEST_DATABASE_URL;

test("Büro-API mit realen Mandanten, Aufträgen, Belegen, Serien und parallelen Zahlungen", { skip: !url && "OFFICE_TEST_DATABASE_URL fehlt" }, async t => {
  assert.match(new URL(url).hostname, /^(127\.0\.0\.1|localhost)$/);
  assert.equal(new URL(url).pathname, "/office_test");
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET = "office-api-test-local-only";
  process.env.LICENSE_PROVIDER = "development";
  const [
    { default: express }, { default: cookieParser }, { default: jwt },
    { default: db, systemPrisma }, { runWithTenant }, { default: management }, { default: assignments }
  ] = await Promise.all([
    import("express"), import("cookie-parser"), import("jsonwebtoken"),
    import("../../src/infrastructure/database/prisma.js"), import("../../src/infrastructure/database/tenant-context.js"),
    import("../../src/modules/management/management.routes.js"), import("../../src/modules/assignments/work-assignment.routes.js")
  ]);
  const suffix = randomUUID();
  const tenant = await systemPrisma.tenant.create({ data: { name: `Bürotest ${suffix}`, slug: `office-${suffix}` } });
  const other = await systemPrisma.tenant.create({ data: { name: `Zweiter Mandant ${suffix}`, slug: `office-other-${suffix}` } });
  const members = {};
  for (const [label, role, owner] of [
    ["admin", "admin", tenant], ["manager", "manager", tenant], ["user", "user", tenant], ["other", "admin", other]
  ]) {
    const user = await systemPrisma.user.create({
      data: { email: `${label}-${suffix}@office.test`, login: `${label}-${suffix}`, passwordHash: "fixture" }
    });
    await systemPrisma.tenantMembership.create({ data: { tenantId: owner.id, userId: user.id, role } });
    members[label] = { user, token: jwt.sign({ id: user.id, tenantId: owner.id, authVersion: user.authVersion }, process.env.JWT_ACCESS_SECRET) };
  }
  const inTenant = fn => runWithTenant({ tenantId: tenant.id }, fn);
  const app = express().use(express.json()).use(cookieParser()).use("/management", management).use("/assignments", assignments);
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await db.$disconnect();
  });
  async function request(method, path, body, who = "admin") {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path.startsWith("/assignments") ? path : `/management/office${path}`}`, {
      method, headers: { "content-type": "application/json", cookie: `token=${members[who].token}` },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: response.status, data: await response.json() };
  }
  async function ok(method, path, body, who) {
    const result = await request(method, path, body, who);
    assert.ok(result.status < 300, JSON.stringify(result));
    return result.data;
  }

  const date = today();
  const tomorrow = plusDays(date, 1);
  const modelDate = value => new Date(value);
  const [receipt, toLink, customer] = await inTenant(async () => {
    const configuration = await db.paperlessConfiguration.create({ data: { baseUrl: "https://paperless.example.invalid" } });
    const newReceipt = idx => db.paperlessDocument.create({ data: {
      configurationId: configuration.id, remoteDocumentId: idx, title: `Lieferbeleg ${idx}`, correspondent: "Werkstoff GmbH",
      remoteCreatedAt: modelDate(date)
    } });
    return Promise.all([newReceipt(1), newReceipt(2), db.customer.create({ data: { companyName: "Bürotest GmbH" } })]);
  });

  await t.test("Posteingang übernimmt Originalstatus und filtert private Aufträge", async () => {
    assert.equal((await request("GET", "/overview", undefined, "user")).status, 403);
    assert.equal((await ok("GET", "/receipts?filter=inbox")).rows.length, 2);
    assert.equal((await ok("GET", "/receipts", undefined, "other")).rows.length, 0);
    const { assignment } = await ok("POST", "/assignments", {
      kind: "paperless_document", sourceId: receipt.id, title: "Beleg prüfen", assigneeIds: [members.manager.user.id]
    });
    const assigned = (await ok("GET", "/receipts?filter=assigned")).rows[0];
    assert.equal(assigned.assignment.id, assignment.id);
    assert.equal(assigned.status, "inbox");
    assert.equal(assigned.assignment.assignees[0].id, members.manager.user.id);
    const progress = await ok("PATCH", `/assignments/${assignment.id}`, { action: "status", version: assignment.version, status: "blocked" }, "manager");
    assert.equal((await ok("GET", "/receipts?filter=working")).rows[0].assignment.status, "blocked");
    await ok("PATCH", `/assignments/${assignment.id}`, { action: "status", version: progress.assignment.version, status: "completed" }, "manager");
    assert.equal((await ok("GET", "/receipts?filter=completed")).rows[0].plan, null);
    await ok("POST", "/assignments", { title: "Privates Bürotodo", isOffice: true, isPrivate: true }, "manager");
    assert.equal((await ok("GET", "/tasks")).count, 0);
    assert.equal((await ok("GET", "/tasks", undefined, "manager")).count, 1);
  });

  const base = { kind: "expense", title: "Material", dueDate: tomorrow, amount: "100.15" };
  let paperPlan;
  await t.test("Parallele Belegimporte, manuelle Verknüpfung und Mandantengrenze", async () => {
    const source = await ok("GET", `/source/paperless/${receipt.id}`);
    assert.equal(source.date, date);
    assert.equal(source.amount, "");
    const results = await Promise.all([1, 2].map(() => ok("POST", "/plans", {
      ...base, id: randomUUID(), source: "paperless", sourceId: receipt.id
    })));
    assert.equal(results[0].id, results[1].id);
    paperPlan = results[0].id;
    const manual = await ok("POST", "/plans", { ...base, id: randomUUID(), counterparty: "Werkstoff GmbH" });
    const matches = await ok("GET", `/source/paperless/${toLink.id}`);
    assert.equal(matches.matches[0].id, manual.id);
    assert.equal((await ok("POST", `/plans/${manual.id}/document`, { sourceId: toLink.id, version: 0 })).id, manual.id);
    assert.equal((await ok("GET", `/source/paperless/${toLink.id}`)).planId, manual.id);
    assert.equal((await request("GET", `/plans/${paperPlan}`, undefined, "other")).status, 404);
    assert.equal((await request("POST", "/plans", { ...base, id: randomUUID(), amount: "-3" })).status, 400);
  });

  await t.test("Rechnungsfreigabe und Storno wirken ausschließlich auf offene Prognosen", async () => {
    const draft = await inTenant(() => db.commercialDocument.create({ data: {
      customerId: customer.id, documentType: "invoice", title: "Ausgang", dueAt: modelDate(tomorrow), totals: { gross: 250.25 }
    } }));
    const data = { ...base, source: "commercial", sourceId: draft.id, id: randomUUID(), amount: "250.25" };
    assert.equal((await request("POST", "/plans", data)).status, 409);
    await inTenant(() => db.commercialDocument.update({ where: { id: draft.id }, data: { status: "sent" } }));
    const source = await ok("GET", `/source/commercial/${draft.id}`);
    assert.equal(source.amount, 250.25);
    const plan = await ok("POST", "/plans", data);
    assert.equal((await ok("GET", "/plans")).income, "250.25");
    await inTenant(() => db.commercialDocument.update({ where: { id: draft.id }, data: { status: "cancelled" } }));
    assert.equal((await ok("GET", "/plans")).income, "0.00");
    assert.match((await ok("GET", `/plans/${plan.id}`)).sourceIssue, /storniert/);
  });

  await t.test("Teilzahlung idempotent, keine Überzahlung, Ist und Prognose in Cent", async () => {
    await ok("PUT", "/opening-balance", { date: plusDays(date, -1), amount: "400.00", note: "Kontoauszug", version: null, confirmed: true });
    const payment = { id: randomUUID(), date, amount: "25.05", version: 0, confirmed: true };
    const path = `/plans/${paperPlan}/payments`;
    await Promise.all([ok("POST", path, payment), ok("POST", path, payment)]);
    const plan = await ok("GET", `/plans/${paperPlan}`);
    assert.equal(plan.status, "partial");
    assert.equal(plan.remaining, "75.10");
    assert.equal(plan.payments.length, 1);
    assert.equal(plan.ledgerStatus, "unknown");
    const balances = await ok("GET", "/plans");
    assert.equal(balances.actual, "374.95");
    assert.equal(balances.expense, "175.25");
    assert.equal(balances.projected, "199.70");
    assert.equal((await request("POST", path, { ...payment, id: randomUUID(), version: 1, amount: "75.11" })).status, 400);
    const simultaneous = await Promise.all([1, 2].map(() => request("POST", path, { ...payment, id: randomUUID(), version: 1, amount: "75.10" })));
    assert.deepEqual(simultaneous.map(result => result.status).sort(), [200, 409]);
    assert.equal((await ok("GET", `/plans/${paperPlan}`)).status, "completed");
  });

  await t.test("Virtuelle Serien werden nur einmal materialisiert und erlauben einzelne Ausnahmen", async () => {
    const series = await ok("POST", "/series", {
      ...base, title: "Miete", id: randomUUID(), repeatMonths: 1, reminderAssigneeId: members.manager.user.id
    });
    const occurrence = encodeURIComponent(`${series.id}@${tomorrow}`);
    const original = await ok("GET", `/plans/${occurrence}`);
    assert.equal(original.version, -1);
    const generated = await Promise.all([ok("POST", `/series/${series.id}/reminders`), ok("POST", `/series/${series.id}/reminders`)]);
    assert.equal(generated.map(result => result.created).reduce((a, b) => a + b), 1);
    const stored = await ok("GET", `/plans/${occurrence}`);
    assert.ok(stored.assignmentId);
    const changed = await ok("PATCH", `/plans/${occurrence}`, { version: stored.version, amount: "101.00", dueDate: plusDays(date, 2) });
    assert.equal((await ok("GET", `/plans/${changed.id}`)).amount, "101");
    const terms = (await ok("GET", "/plans")).rows.filter(row => row.title === "Miete");
    assert.equal(terms.filter(row => row.occurrenceDate === tomorrow).length, 1);
    assert.equal(day(terms.find(row => row.occurrenceDate === tomorrow).dueDate), plusDays(date, 2));
  });
});
