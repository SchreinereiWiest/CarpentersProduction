import assert from "node:assert/strict";
import test from "node:test";
import { assignmentListWhere } from "../src/modules/assignments/work-assignment.controller.js";

const projectId = "00000000-0000-4000-8000-000000000001";
const assigneeId = "00000000-0000-4000-8000-000000000002";

test("team filters keep the assignment ACL, privacy and open overdue criteria", () => {
  const where = assignmentListWhere({ id: "manager", role: "manager" }, {
    view: "team", area: "office", assignee: "unassigned", due: "overdue", kind: "paperless_document"
  }, new Date("2026-12-11T23:30:00Z"));

  assert.deepEqual(where.AND, [
    { OR: [{ createdById: "manager" }, { isPrivate: false, participants: { some: { userId: "manager" } } }] },
    { status: { not: "cancelled" } },
    { isPrivate: false },
    { isOffice: true },
    { kind: "paperless_document" },
    { participants: { none: {} } },
    { dueDate: { lt: new Date("2026-12-12T00:00:00Z") }, status: { in: ["open", "in_progress", "blocked"] } }
  ]);
});

test("project and assignee filters keep the underlying project visibility rule", () => {
  const where = assignmentListWhere({ id: "user", role: "user" }, {
    view: "mine", assignee: assigneeId, projectId, area: "general"
  });

  assert.deepEqual(where.AND.slice(2), [
    { participants: { some: { userId: "user" } } },
    { isOffice: false },
    { participants: { some: { userId: assigneeId } } },
    { project: { is: { id: projectId, deletedAt: null, OR: [{ status: "active" }, { createdById: "user" }] } } }
  ]);
});

test("documents in the personal list are still scoped to the participant", () => {
  const where = assignmentListWhere({ id: "reader", role: "user" }, { view: "mine", source: "documents" });

  assert.deepEqual(where.AND.slice(2), [
    { participants: { some: { userId: "reader" } } },
    { kind: { in: ["paperless_document", "commercial_document"] } }
  ]);
});
