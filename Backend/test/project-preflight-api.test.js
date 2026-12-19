import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DEFAULT_CABINET } from "../../Engine/src/cabinet/cabinetDefaults.js";
import { buildPartList } from "../../Engine/src/cabinet/partList/buildPartList.js";
import { exceptionFromFinding } from "../../Engine/src/contracts/project/preflight-exceptions.js";
import { DEFAULT_PROFILE } from "../src/modules/projects/preflight/profile.js";

const testUrl = process.env.PREFLIGHT_TEST_DATABASE_URL;

test("Befund-API prüft Zugriff und Revision und speichert Bestätigung, Snapshot und Audit gemeinsam", {
  skip: !testUrl && "PREFLIGHT_TEST_DATABASE_URL für eine migrierte, isolierte Datenbank fehlt"
}, async t => {
  const database = new URL(testUrl);
  assert.ok(["localhost", "127.0.0.1"].includes(database.hostname) && database.pathname === "/carpenters_preflight");
  process.env.DATABASE_URL = testUrl;
  process.env.S3_ENDPOINT = "http://127.0.0.1:29999";
  process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT;
  process.env.S3_ACCESS_KEY = "test-key";
  process.env.S3_SECRET_KEY = "test-secret";

  const [{ default: express }, { default: prisma, systemPrisma }, { runWithTenant }, { default: routes }, { s3Download }] = await Promise.all([
    import("express"), import("../src/infrastructure/database/prisma.js"), import("../src/infrastructure/database/tenant-context.js"),
    import("../src/modules/projects/preflight/routes.js"), import("../src/infrastructure/storage/s3.js")
  ]);
  t.after(() => systemPrisma.$disconnect());
  const makeTenant = () => {
    const slug = randomUUID();
    return systemPrisma.tenant.create({ data: { name: `Preflight ${slug}`, slug } });
  };
  const tenant = await makeTenant();
  async function makeUser(tenantId, role) {
    const id = randomUUID();
    await systemPrisma.user.create({ data: { id, login: id, email: `${id}@preflight.test`, passwordHash: "fixture" } });
    await systemPrisma.tenantMembership.create({ data: { tenantId, userId: id, role } });
    return { tenantId, user: { id, role } };
  }
  const owner = await makeUser(tenant.id, "user");
  const peer = await makeUser(tenant.id, "user");
  const outsider = await makeUser((await makeTenant()).id, "manager");
  const inProjectTenant = fn => runWithTenant({ tenantId: tenant.id }, fn);

  const sessions = { owner, peer, outsider };
  const app = express();
  app.use(express.json(), (req, res, next) => {
    const session = sessions[req.get("X-Test-Session")];
    if (!session) return res.sendStatus(401);
    req.user = session.user;
    runWithTenant({ tenantId: session.tenantId }, next);
  }, routes, (error, _req, res, _next) => {
    res.status(error.statusCode ?? 500).json({ message: error.message, code: error.code });
  });
  const socketDirectory = await mkdtemp(join(tmpdir(), "preflight-api-"));
  const socketPath = join(socketDirectory, "http.sock");
  const server = app.listen(socketPath);
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(socketDirectory, { recursive: true, force: true });
  });
  await once(server, "listening");

  const plate = { id: randomUUID(), name: "Korpusplatte", materialNumber: "PL-19", thickness: 19, width: 2800, height: 2070 };
  const back = { ...plate, id: randomUUID(), name: "Rückwand", materialNumber: "PL-08", thickness: 8 };
  const cabinet = {
    ...structuredClone(DEFAULT_CABINET), id: "fixture-cabinet", materialId: plate.id, frontMaterialId: plate.id,
    backPanel: { construction: "butt", thickness: 8, materialId: back.id, materialSource: "legacy" },
    fronts: [
      { id: "f1", width: 298, height: 720, x: 0, y: 0 },
      { id: "f2", width: 300, height: 720, x: 300, y: 0 }
    ]
  };
  const documents = {
    "cabinet.json": [cabinet],
    "list.json": await buildPartList([cabinet], [plate, back]),
    "cabinetWorkspace.json": { version: 2, placements: { [cabinet.id]: { pageId: "page", x: 0, y: 0 } } }
  };
  let storageFailure = false;
  t.mock.method(s3Download, "send", async command => {
    if (storageFailure) throw new Error("storage unavailable");
    return { Body: { transformToString: async () => JSON.stringify(documents[command.input.Key]) } };
  });
  const initialProfile = { ...DEFAULT_PROFILE, outerGaps: { left: 1, right: 0, top: 0, bottom: 0 }, disabled: ["edges"] };
  const { project, files } = await inProjectTenant(async () => {
    await prisma.material.createMany({ data: [plate, back] });
    const customer = await prisma.customer.create({ data: { companyName: "Prüfung" } });
    const project = await prisma.project.create({ data: {
      title: "Prüfung", customerId: customer.id, createdById: owner.user.id, preflightProfile: initialProfile
    } });
    const files = {};
    for (const fileName of Object.keys(documents)) {
      const storage = await prisma.s3Object.create({ data: { provider: "test", bucketName: "test", objectKey: fileName } });
      files[fileName] = await prisma.file.create({ data: { projectId: project.id, fileName, storageObjectId: storage.id } });
    }
    return { project, files };
  });
  function request(path = "", body, { session = "owner", method = body === undefined ? "GET" : "POST" } = {}) {
    return new Promise((resolve, reject) => {
      const req = httpRequest({ socketPath, path: `/${project.id}/preflight${path}`, method, headers: {
        "X-Test-Session": session, "Content-Type": "application/json"
      } }, async response => {
        try {
          let json = "";
          for await (const chunk of response) json += chunk;
          resolve({ status: response.statusCode, data: JSON.parse(json) });
        } catch (error) {
          reject(error);
        }
      });
      req.on("error", reject);
      req.end(JSON.stringify(body));
    });
  }
  const confirm = (run, index, input, session) => request(`/runs/${run.id}/findings/${index}/confirmation`,
    { action: "accept", revision: run.revision, ...input }, { session });
  const runRequest = await request("/runs", {});
  assert.equal(runRequest.status, 201, JSON.stringify(runRequest.data));
  const initial = (await request("?view=cabinet")).data;
  assert.equal(initial.status, "failed");
  assert.deepEqual(initial.documents["cabinet.json"], { id: files["cabinet.json"].id, version: 1 });
  const gap = initial.run.findings.findIndex(finding => finding.ruleId === "FRONT-04");
  const edge = initial.run.findings.findIndex(finding => finding.ruleId === "FRONT-05");
  assert.ok(gap >= 0 && edge >= 0);

  for (const session of ["peer", "outsider"]) {
    assert.equal((await confirm(initial.run, gap, {}, session)).status, 404);
  }
  assert.equal((await confirm(initial.run, 999, {})).status, 404);
  assert.equal((await confirm(initial.run, gap, { revision: "stale" })).status, 409);
  const spoofed = { ...initialProfile, exceptions: [{ ...exceptionFromFinding(initial.run.findings[gap]), reason: "" }] };
  assert.equal((await request("/profile", spoofed, { method: "PUT" })).status, 400);

  storageFailure = true;
  assert.equal((await confirm(initial.run, gap, {})).status, 503);
  assert.equal((await request("?view=cabinet")).data.run.id, initial.run.id);
  storageFailure = false;
  const attempts = await Promise.all([confirm(initial.run, gap, {}), confirm(initial.run, gap, {})]);
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 409]);
  const accepted = attempts.find(result => result.status === 200).data.run;
  assert.equal(accepted.findings[gap].severity, "exception");
  assert.equal(accepted.findings[gap].exceptionReason, "");
  assert.equal(accepted.summary.blocking, initial.run.summary.blocking - 1);

  const next = await confirm(accepted, edge, { reason: "  Einbaureserve  " });
  assert.equal(next.status, 200, JSON.stringify(next.data));
  assert.equal(next.data.run.findings[edge].exceptionReason, "Einbaureserve");
  assert.equal((await request()).data.projectStatus, "inactive");
  assert.equal(next.data.status, "review");
  const release = await request(`/runs/${next.data.run.id}/release`, { reason: "Prüfgrundlagen kontrolliert" });
  assert.equal(release.status, 200, JSON.stringify(release.data));
  assert.equal((await confirm(next.data.run, gap, { action: "revoke" })).data.code, "PREFLIGHT_RELEASE_CONFIRMATION");
  assert.equal((await request()).data.status, "released");
  const revoked = await confirm(next.data.run, gap, { action: "revoke", confirmNewRelease: true });
  assert.equal(revoked.status, 200, JSON.stringify(revoked.data));
  assert.equal(revoked.data.run.findings[gap].severity, "error");
  assert.equal(revoked.data.run.findings[edge].severity, "exception");

  const dashboard = (await request()).data;
  assert.equal(dashboard.run.id, revoked.data.run.id);
  assert.equal(dashboard.profile.exceptions.length, 1);
  assert.equal(dashboard.projectStatus, "active");
  assert.equal(dashboard.run.acknowledgedAt, null);
  assert.equal((await request(`/runs/${revoked.data.run.id}/release`, {})).status, 409);
  const audit = await inProjectTenant(() => prisma.auditLog.findMany({ where: { entityId: project.id }, orderBy: { createdAt: "asc" } }));
  assert.deepEqual(audit.map(row => row.action), [
    "project.preflight.finding.accept", "project.preflight.finding.accept", "project.preflight.finding.revoke"
  ]);
  assert.equal(audit[0].actorUserId, owner.user.id);
  assert.equal(audit[0].metadata.revision, initial.run.revision);
  assert.equal(audit[0].metadata.finding.actual, 2);
  assert.ok(audit[0].createdAt);

  await inProjectTenant(() => prisma.file.update({ where: { id: files["cabinet.json"].id }, data: { serverVersion: { increment: 1 } } }));
  assert.equal((await confirm(revoked.data.run, gap, {})).status, 409);
  assert.equal((await request("?view=cabinet")).data.status, "stale");
});
