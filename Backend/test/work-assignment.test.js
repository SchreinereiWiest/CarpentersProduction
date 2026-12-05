import assert from "node:assert/strict";
import test from "node:test";

import { runWithTenant } from "../src/infrastructure/database/tenant-context.js";
import { changeAssignmentParticipants, upsertWorkAssignment, workAssignmentAccess } from "../src/modules/assignments/work-assignment.service.js";

test("Alte Auftragszuweisungen suchen ihre Quelle im aktiven Mandanten", async () => {
  const tenantId = "11111111-1111-4111-8111-111111111111";
  const sourceId = "22222222-2222-4222-8222-222222222222";
  let received;
  let task;
  const db = {
    workAssignment: {
      findFirst: async input => { received = input; return null; },
      create: async ({ data }) => (task = { ...data, id: "task-1", participants: [] }),
      findUniqueOrThrow: async () => task
    },
    workAssignmentParticipant: {
      createMany: async ({ data }) => assert.equal(data[0].assignmentId, "task-1"),
      findMany: async () => []
    },
    workAssignmentActivity: { create: async () => {} }
  };
  await runWithTenant({ tenantId }, () => upsertWorkAssignment(db, {
    kind: "commercial_document", sourceId, assigneeId: "employee", createdById: "creator", title: "Beleg", href: "/Belege/beleg"
  }));
  assert.deepEqual(received.where, { tenantId, kind: "commercial_document", sourceId, status: { not: "cancelled" } });
  assert.equal("tenantId" in task, false, "Der Tenant-Proxy ergänzt den Schreibzugriff");
});

test("Auftragszuweisungen schlagen ohne authentifizierten Tenant-Kontext geschlossen fehl", async () => {
  const db = { workAssignment: { findFirst: async () => assert.fail("Datenbank darf nicht aufgerufen werden") } };
  await assert.rejects(
    () => upsertWorkAssignment(db, { kind: "project", sourceId: "source", assigneeId: "assignee" }),
    /Tenant context is missing/
  );
});

test("Privataufträge sind auch für Admins ausschließlich als Ersteller sichtbar", () => {
  assert.deepEqual(workAssignmentAccess({ id: "admin", role: "admin" }).OR, [
    { createdById: "admin" }, { isPrivate: false }
  ]);
  assert.deepEqual(workAssignmentAccess({ id: "member", role: "user" }).OR, [
    { createdById: "member" }, { isPrivate: false, participants: { some: { userId: "member" } } }
  ]);
});

test("Eine Übergabe behält gemeinsame Bearbeiter und protokolliert die Änderung", async () => {
  const operations = [];
  const db = {
    workAssignmentParticipant: {
      deleteMany: async ({ where }) => operations.push(where.userId.in),
      createMany: async ({ data }) => operations.push(data.map(item => item.userId)),
      findMany: async () => [{ user: { firstName: "Ada" } }]
    },
    workAssignmentActivity: { create: async ({ data }) => operations.push(data) }
  };
  const task = { id: "task-1", participants: [
    { userId: "old", user: { firstName: "Uwe" } },
    { userId: "stays", user: { firstName: "Emma" } }
  ] };
  await changeAssignmentParticipants(db, task, ["new", "stays"], "actor", "Maße geprüft");
  assert.deepEqual(operations, [["old"], ["new"], {
    assignmentId: "task-1", actorId: "actor", kind: "assignment", body: "Maße geprüft",
    details: { added: ["new"], removed: ["old"], addedNames: ["Ada"], removedNames: ["Uwe"] }
  }]);
});
