import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  createCredential, digest, normalizeDelegationKey, parseCredential, verifyCredential, verifyDelegation
} from "../src/modules/integration-api/credentials.js";
import { MUTATION_OPERATIONS } from "../src/modules/integration-api/contracts.js";
import { classifyOutput, DEADLINE_MS, evaluateScope, MAX_BODY_BYTES, OPERATIONS, POLICY_VERSION, serviceAudience } from "../src/modules/integration-api/policy.js";

const read = "integration.capabilities.read";
const verifyConnection = "integration.connection.verify";
const cancel = "integration.run.cancel";
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const pem = publicKey.export({ type: "spki", format: "pem" });

function proof({ service, token, operation, body = "", run = randomUUID(), subject = "operator:1", overrides, key = privateKey }) {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: service.issuer, aud: service.audience, sub: subject, tenant: service.tenantId, service: service.id,
    token: token.id, run, step: randomUUID(), operation, bodyHash: digest(body), serviceGrantVersion: service.grantVersion,
    tokenGrantVersion: token.grantVersion, policyVersion: POLICY_VERSION, iat: now, nbf: now, exp: now + 30,
    jti: randomBytes(18).toString("base64url"), ...overrides
  };
  const b64 = data => Buffer.from(JSON.stringify(data)).toString("base64url");
  const signed = `${b64({ alg: "EdDSA", typ: "cp-delegation+jwt", kid: service.keyId })}.${b64(claims)}`;
  return { run, step: claims.step, value: `${signed}.${sign(null, Buffer.from(signed), key).toString("base64url")}` };
}

test("Dienst-Credentials verwenden einen konstantzeitlich verglichenen Prüfwert und eine technische Routing-ID", () => {
  const tenantId = randomUUID();
  const issued = createCredential(tenantId);
  assert.deepEqual(parseCredential(`Bearer ${issued.raw}`), { tenantId, id: issued.data.id, raw: issued.raw });
  assert.equal(verifyCredential(issued.raw, issued.data.verifier), true);
  assert.equal(verifyCredential(createCredential(tenantId).raw, issued.data.verifier), false);
  assert.equal(parseCredential(`Basic ${issued.raw}`), null);
  assert.equal(parseCredential(`Bearer ${issued.raw}, Bearer ${issued.raw}`), null);
  assert.ok(!issued.data.verifier.includes(issued.raw));
});

test("Policy erlaubt nur explizite Schnittmengen und verweigert nicht registrierte Datenquellen", () => {
  const service = { active: true, audience: serviceAudience(), mode: "machine", scopes: [read, verifyConnection, cancel] };
  const token = { scopes: [read, cancel], expiresAt: new Date(Date.now() + 10_000) };
  const state = { service, token, license: { status: "active", features: ["service-api"] }, enabled: true };
  assert.equal(evaluateScope(read, state), null);
  assert.equal(evaluateScope(verifyConnection, state), "TOKEN_SCOPE_REQUIRED");
  assert.equal(evaluateScope(cancel, state), "MODE_NOT_ALLOWED");
  assert.equal(evaluateScope("inventory.change", state), "OPERATION_UNAVAILABLE");
  assert.equal(evaluateScope("integration.*", state), "OPERATION_UNAVAILABLE");
  assert.equal(evaluateScope(read, { ...state, enabled: false }), "API_DISABLED");
  assert.equal(evaluateScope(read, { ...state, service: { ...service, mode: "delegated" } }), "DELEGATION_REQUIRED");
  assert.equal(evaluateScope(read, { ...state, license: { status: "active", features: [] } }), "LICENSE_REQUIRED");
  for (const dataClass of ["SECRET", "RESTRICTED", "PERSONAL", "UNKNOWN", "__proto__"]) {
    assert.equal(classifyOutput(dataClass, read), null);
  }
  assert.equal(classifyOutput("INTERNAL", "unregistered"), null);
});

test("Delegation prüft Signatur, exakte Gültigkeit und Zielbindung", () => {
  const service = {
    ...normalizeDelegationKey(pem), id: randomUUID(), tenantId: randomUUID(), issuer: "fixture-issuer",
    audience: "fixture-audience", grantVersion: 5
  };
  const token = { id: randomUUID(), grantVersion: 3 };
  const base = { service, token, operation: read };
  const context = { ...base, bodyHash: digest(""), now: new Date() };
  const valid = proof(base);
  assert.equal(verifyDelegation(valid.value, context)?.run, valid.run);
  for (const overrides of [
    { iss: "wrong" }, { aud: "wrong" }, { token: randomUUID() }, { tenant: randomUUID() }, { service: randomUUID() },
    { operation: verifyConnection }, { tokenGrantVersion: 7 }, { serviceGrantVersion: 6 }, { policyVersion: 9 },
    { exp: Math.floor(Date.now() / 1000) }, { nbf: Math.floor(Date.now() / 1000) + 10 },
    { bodyHash: digest("{}") }, { role: "admin" }, { jti: "too-short" }, { step: "not-an-id" }
  ]) {
    assert.equal(verifyDelegation(proof({ ...base, overrides }).value, context), null);
  }
  const otherKey = generateKeyPairSync("ed25519").privateKey;
  assert.equal(verifyDelegation(proof({ ...base, key: otherKey }).value, context), null);
  assert.equal(normalizeDelegationKey(privateKey.export({ type: "pkcs8", format: "pem" })), null);
});

test("OpenAPI beschreibt die registrierten Operationen und ihre technischen Grenzen", async () => {
  const spec = JSON.parse(await readFile(new URL("../../docs/backend/integration-api.openapi.json", import.meta.url), "utf8"));
  const descriptors = Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, operation]) => [path, method, operation])
  );
  assert.equal(descriptors.length, Object.keys(OPERATIONS).length);
  assert.equal(spec["x-policy-version"], POLICY_VERSION);
  for (const [path, method, operation] of descriptors) {
    const registered = OPERATIONS[operation.operationId];
    assert.equal(registered?.path, path);
    assert.equal(registered.method, method.toUpperCase());
    assert.equal(operation["x-required-scope"], operation.operationId);
    assert.equal(operation["x-data-class"], registered.dataClass ?? "INTERNAL");
    assert.equal(operation["x-handling"], "LOCAL_ONLY");
    assert.equal(operation["x-max-body-bytes"], registered.binary ? 5 * 1024 * 1024 + 37 : MAX_BODY_BYTES);
    assert.equal(operation["x-deadline-ms"], DEADLINE_MS);
  }
});

const testDatabase = process.env.INTEGRATION_API_TEST_DATABASE_URL;
test("S2S und Settings erzwingen Mandanten, Lizenz, Rotation, Delegation, Audit und Requestgrenzen", {
  skip: !testDatabase && "INTEGRATION_API_TEST_DATABASE_URL fehlt"
}, async t => {
  const url = new URL(testDatabase);
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname) && url.pathname === "/integration_api_test");
  process.env.DATABASE_URL = testDatabase;
  process.env.JWT_ACCESS_SECRET = randomBytes(32).toString("hex");
  process.env.TENANT_SECRET_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  process.env.S3_BUCKET = "integration-fixture";
  process.env.LICENSE_PROVIDER = "database";
  process.env.SERVICE_API_ENABLED = "false";
  const licenseKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.LICENSE_PUBLIC_KEY = licenseKeys.publicKey.export({ type: "spki", format: "pem" });

  const { default: jwt } = await import("jsonwebtoken");
  const { default: prisma, systemPrisma } = await import("../src/infrastructure/database/prisma.js");
  const { runWithTenant } = await import("../src/infrastructure/database/tenant-context.js");
  const { createApp } = await import("../src/app.js");
  const server = await new Promise((resolve, reject) => {
    const running = createApp().listen(0, "127.0.0.1", () => resolve(running));
    running.once("error", reject);
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await systemPrisma.$disconnect();
  });
  let base = `http://127.0.0.1:${server.address().port}`;
  const fixture = async (features = ["service-api", "crm"]) => {
    const nonce = randomUUID();
    const tenant = await systemPrisma.tenant.create({ data: { name: nonce, slug: nonce } });
    const data = { licenseId: nonce, tenantId: tenant.id, companyName: tenant.name, plan: "fixture", features };
    await systemPrisma.tenantLicense.create({ data: {
      ...data, certificate: jwt.sign(data, licenseKeys.privateKey, { algorithm: "RS256", expiresIn: "1h" })
    } });
    const addMember = async role => {
      const login = randomUUID();
      const user = await systemPrisma.user.create({ data: { login, email: `${login}@example.test`, passwordHash: "fixture" } });
      const membership = await systemPrisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role } });
      const session = jwt.sign({ id: user.id, tenantId: tenant.id, authVersion: user.authVersion }, process.env.JWT_ACCESS_SECRET);
      return { user, membership, session };
    };
    return { tenant, admin: await addMember("admin"), addMember };
  };
  const first = await fixture(["service-api", "crm", "work-preparation", "business-management", "shop", "calculation"]);
  const second = await fixture();
  const unlicensed = await fixture(["crm"]);
  const employee = await first.addMember("user");
  const colleague = await first.addMember("user");
  const browserPrefix = "/api/settings/integrations";
  const servicePrefix = "/api/service/v1";
  const csrf = randomBytes(32).toString("hex");

  async function request(path, { method = "GET", data, rawBody, headers = {} } = {}) {
    const response = await fetch(`${base}${path}`, {
      method, headers: { ...(data !== undefined ? { "content-type": "application/json" } : {}), ...headers },
      body: rawBody ?? (data === undefined ? undefined : JSON.stringify(data))
    });
    return { status: response.status, headers: response.headers,
      body: response.headers.get("content-type")?.includes("application/json") ? await response.json() : null };
  }
  const admin = (path, method = "GET", data, member = first.admin, extraHeaders) => request(browserPrefix + path, {
    method, data, headers: {
      cookie: `token=${member.session}; XSRF-TOKEN=${csrf}`, "x-xsrf-token": csrf, ...extraHeaders
    }
  });
  const machine = (path, secret, options = {}) => request(servicePrefix + path, {
    ...options, headers: { authorization: `Bearer ${secret}`, ...options.headers }
  });
  const checked = (result, code) => {
    assert.equal(result.status, code, JSON.stringify(result.body?.error ?? result.body?.message));
    return result.body;
  };
  const inTenant = callback => runWithTenant({ tenantId: first.tenant.id }, callback);

  checked(await request(servicePrefix + "/capabilities"), 404);
  checked(await admin("/configuration", "GET", undefined, employee), 403);
  checked(await admin("/configuration", "GET", undefined, unlicensed.admin), 403);
  checked(await admin("/accounts", "POST", {}, first.admin, { "x-xsrf-token": "wrong" }), 403);

  const accountInput = { name: "Synthetic connector", purpose: "Fixture", mode: "machine", scopes: [read, verifyConnection] };
  checked(await admin("/accounts", "POST", { ...accountInput, scopes: ["customers.read.basic"] }), 400);
  const account = checked(await admin("/accounts", "POST", accountInput), 201);
  const accountPath = `/accounts/${account.id}`;
  checked(await admin(accountPath, "GET", undefined, second.admin), 404);
  let machineAccount = checked(await admin(accountPath, "PATCH", { active: true, version: account.grantVersion }), 200);
  const tokenInput = { name: "Synthetic token", expiresInDays: 2, requestsPerMinute: 60, version: machineAccount.grantVersion };
  const readToken = checked(await admin(accountPath + "/tokens", "POST", { ...tokenInput, scopes: [read] }), 201);
  const verifyToken = checked(await admin(accountPath + "/tokens", "POST", { ...tokenInput, scopes: [verifyConnection] }), 201);
  assert.equal(readToken.token.verifier, undefined);

  process.env.SERVICE_API_ENABLED = "true";
  const originalEnvironment = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  process.env.SERVICE_API_TRUST_TLS_PROXY = "false";
  try {
    checked(await machine("/capabilities", readToken.secret, { headers: { "x-forwarded-proto": "https" } }), 426);
  } finally {
    if (originalEnvironment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalEnvironment;
  }
  checked(await machine("/capabilities", readToken.secret, { headers: { "x-tenant-id": second.tenant.id } }), 400);
  checked(await machine("/capabilities", readToken.secret.replace(first.tenant.id, second.tenant.id)), 401);
  checked(await request(servicePrefix + "/capabilities", { headers: { cookie: `token=${first.admin.session}` } }), 400);
  checked(await request("/api/auth/me", { headers: { authorization: `Bearer ${readToken.secret}` } }), 401);
  checked(await request("/api/auth/me", { headers: { cookie: `token=${first.admin.session}` } }), 200);
  checked(await machine("/customers", readToken.secret), 404);
  checked(await machine("/capabilities?fields=email", readToken.secret), 400);
  checked(await machine("/connection/verify", verifyToken.secret, { method: "POST", data: { email: "fixture@example.test" } }), 400);
  checked(await machine("/connection/verify", verifyToken.secret, { method: "POST", data: "x".repeat(4096) }), 413);

  const tlsCert = process.env.INTEGRATION_API_TEST_TLS_CERT;
  const tlsKey = process.env.INTEGRATION_API_TEST_TLS_KEY;
  if (tlsCert && tlsKey) {
    const { createServer, get } = await import("node:https");
    const ca = await readFile(tlsCert);
    const tls = createServer({ cert: ca, key: await readFile(tlsKey) }, createApp());
    await new Promise((resolve, reject) => {
      tls.once("error", reject);
      tls.listen(0, "127.0.0.1", resolve);
    });
    try {
      const status = await new Promise((resolve, reject) => {
        get(`https://127.0.0.1:${tls.address().port}/api/service/v1/capabilities`, {
          ca, headers: { authorization: `Bearer ${readToken.secret}` }
        }, response => { response.resume(); resolve(response.statusCode); }).on("error", reject);
      });
      assert.equal(status, 200);
    } finally {
      tls.closeAllConnections();
      await new Promise(resolve => tls.close(resolve));
    }
  }

  const discovery = await machine("/capabilities", readToken.secret);
  assert.equal(discovery.headers.get("cache-control"), "no-store");
  assert.deepEqual(checked(discovery, 200).operations.map(item => item.id), [read]);
  checked(await machine("/connection/verify", readToken.secret, { method: "POST", data: {} }), 403);
  checked(await machine("/connection/verify", verifyToken.secret, { method: "POST", data: {} }), 200);
  const listed = checked(await admin(accountPath + "/tokens"), 200).items;
  assert.ok(listed.find(item => item.id === verifyToken.token.id).lastVerifiedAt);
  assert.ok(listed.every(item => !Object.hasOwn(item, "verifier")));

  const rotate = { version: readToken.token.grantVersion, expiresInDays: 2, overlapMinutes: 0 };
  const rotations = await Promise.all([1, 2].map(() => admin(`${accountPath}/tokens/${readToken.token.id}/rotate`, "POST", rotate)));
  assert.deepEqual(rotations.map(result => result.status).sort(), [201, 409]);
  const rotated = rotations.find(result => result.status === 201).body;
  checked(await machine("/capabilities", readToken.secret), 401);
  checked(await machine("/capabilities", rotated.secret), 200);

  const limited = checked(await admin(accountPath + "/tokens", "POST", { ...tokenInput, requestsPerMinute: 2, scopes: [read] }), 201);
  const parallel = await Promise.all([1, 2, 3].map(() => machine("/capabilities", limited.secret)));
  assert.deepEqual(parallel.map(result => result.status).sort(), [200, 200, 429]);
  checked(await admin(`${accountPath}/tokens/${limited.token.id}/revoke`, "POST", { version: limited.token.grantVersion }), 204);
  checked(await machine("/capabilities", limited.secret), 401);

  const expired = checked(await admin(accountPath + "/tokens", "POST", { ...tokenInput, scopes: [read] }), 201);
  await inTenant(() => prisma.apiToken.update({ where: { id: expired.token.id }, data: { expiresAt: new Date(0) } }));
  checked(await machine("/capabilities", expired.secret), 401);

  await systemPrisma.tenantLicense.update({ where: { tenantId: first.tenant.id }, data: { status: "suspended" } });
  checked(await machine("/capabilities", rotated.secret), 403);
  checked(await admin("/configuration"), 403);
  await systemPrisma.tenantLicense.update({ where: { tenantId: first.tenant.id }, data: { status: "active" } });

  machineAccount = checked(await admin(accountPath, "PATCH", { version: machineAccount.grantVersion, scopes: [] }), 200);
  machineAccount = checked(await admin(accountPath, "PATCH", { version: machineAccount.grantVersion, scopes: [read] }), 200);
  checked(await machine("/capabilities", rotated.secret), 403);
  machineAccount = checked(await admin(accountPath, "PATCH", { version: machineAccount.grantVersion, active: false }), 200);
  checked(await machine("/capabilities", rotated.secret), 401);

  let delegated = checked(await admin("/accounts", "POST", {
    ...accountInput, mode: "delegated", issuer: "fixture-issuer", publicKey: pem, scopes: [read, verifyConnection, cancel]
  }), 201);
  const delegatedPath = `/accounts/${delegated.id}`;
  checked(await admin(delegatedPath + "/bindings", "POST", {
    version: delegated.grantVersion, subject: "cross-tenant", membershipId: second.admin.membership.id, verified: true
  }), 404);
  const bind = async (member, subject) => {
    const binding = checked(await admin(delegatedPath + "/bindings", "POST", {
      version: delegated.grantVersion, subject, membershipId: member.membership.id, verified: true
    }), 201);
    delegated = checked(await admin(delegatedPath), 200);
    return binding;
  };
  const binding = await bind(employee, "operator:1");
  await bind(colleague, "operator:2");
  delegated = checked(await admin(delegatedPath, "PATCH", { version: delegated.grantVersion, active: true }), 200);
  const delegatedToken = checked(await admin(delegatedPath + "/tokens", "POST", {
    ...tokenInput, version: delegated.grantVersion, scopes: [read, verifyConnection, cancel]
  }), 201);
  const signed = options => proof({ service: delegated, token: delegatedToken.token, operation: read, ...options });
  const dispatch = (assertion, path = "/capabilities", options = {}) => machine(path, delegatedToken.secret, {
    ...options, headers: { "x-cp-delegation": assertion.value }
  });
  checked(await machine("/capabilities", delegatedToken.secret), 401);
  checked(await dispatch(signed({ subject: "unknown" })), 401);
  checked(await dispatch(signed({ overrides: { serviceGrantVersion: 1 } })), 401);
  checked(await dispatch(signed({ overrides: { tenant: second.tenant.id } })), 401);
  const assertion = signed();
  const replay = await Promise.all([dispatch(assertion), dispatch(assertion)]);
  assert.deepEqual(replay.map(result => result.status).sort(), [200, 409]);

  const cancelledRun = randomUUID();
  checked(await dispatch(signed({ operation: cancel, run: cancelledRun, body: "{}" }), "/runs/cancel", { method: "POST", data: {} }), 200);
  checked(await dispatch(signed({ run: cancelledRun })), 409);
  checked(await dispatch(signed({ run: cancelledRun, subject: "operator:2" })), 200);

  const operationTest = signed({ operation: verifyConnection, body: "{}" });
  checked(await dispatch(operationTest), 401);
  checked(await machine("/connection/verify", delegatedToken.secret, {
    method: "POST", rawBody: "{ }", headers: { "content-type": "application/json", "x-cp-delegation": operationTest.value }
  }), 401);
  checked(await dispatch(operationTest, "/connection/verify", { method: "POST", data: {} }), 200);
  checked(await admin(`${delegatedPath}/tokens/${delegatedToken.token.id}/effective?bindingId=${binding.id}`), 200);

  const audited = checked(await admin(`/audit?runId=${operationTest.run}&result=allowed`), 200).items;
  assert.equal(audited.length, 1);
  assert.equal(audited[0].actorUserId, employee.user.id);
  assert.equal(audited[0].stepId, operationTest.step);
  assert.equal(audited[0].operation, verifyConnection);
  assert.equal(checked(await admin(`/audit?runId=${operationTest.run}`, "GET", undefined, second.admin), 200).items.length, 0);
  assert.ok(!JSON.stringify(audited).includes(delegatedToken.secret));
  assert.ok(!JSON.stringify(audited).includes(operationTest.value));

  await t.test("Fachliche Entwürfe, Aufgaben, CRM, Projekte und Kalender laufen über dieselbe CP-Datenbasis", async workflow => {
    const harnessScopes = [
      read, cancel, "integration.mutation.prepare", "integration.mutation.status", "integration.mutation.execute", "integration.mutation.cancel",
      "tasks.list", "tasks.search", "tasks.today", "tasks.read.team", "tasks.read", "integration.daily_briefing",
      "customers.list.basic", "customers.search.basic", "customers.read.basic", "customers.read.personal",
      "crm.communications.list", "crm.communications.read", "projects.list", "projects.search", "projects.read",
      "calendar.read.own", "calendar.read.company", "calendar.read.production",
      "documents.read.metadata", "documents.read.content", "documents.read.ocr", "documents.artifacts.reserve",
      "documents.artifacts.upload", "documents.artifacts.status", "crm.communications.read.email", "crm.communications.read.phone",
      "time.read.own", "time.read.team", "time.read.snap", "time.review", "employee.read.basic", "employee.read.private",
      "employee.read.compensation", "finance.read.summary", "finance.read.detail", "finance.read.rates", "calculation.read", "calculation.read.source",
      "shop.search", "shop.read", "shop.suppliers.read", "shop.read.prices", "inventory.read", "purchasing.read", ...Object.keys(MUTATION_OPERATIONS)
    ];
    let connector = checked(await admin("/accounts", "POST", {
      ...accountInput, mode: "delegated", issuer: "fixture-issuer", publicKey: pem, scopes: harnessScopes
    }), 201);
    const cp = `/accounts/${connector.id}`;
    for (const [member, subject] of [[first.admin, "workflow:chef"], [colleague, "workflow:team"]]) {
      checked(await admin(cp + "/bindings", "POST", {
        version: connector.grantVersion, subject, membershipId: member.membership.id, verified: true
      }), 201);
      connector = checked(await admin(cp), 200);
    }
    connector = checked(await admin(cp, "PATCH", { version: connector.grantVersion, active: true }), 200);
    const provision = async (scopes = harnessScopes) => checked(await admin(cp + "/tokens", "POST", {
      ...tokenInput, version: connector.grantVersion, requestsPerMinute: 120, scopes
    }), 201);
    const agent = await provision();
    const run = randomUUID();
    const routes = new Map(Object.entries(OPERATIONS).map(([id, entry]) => [id, entry.path]));
    const call = (operation, args, { runId = run, subject = "workflow:chef", credential = agent } = {}) => {
      const body = JSON.stringify(args);
      const assertion = proof({ service: connector, token: credential.token, operation, run: runId, subject, body });
      return machine(routes.get(operation), credential.secret, {
        method: "POST", data: args, headers: { "x-cp-delegation": assertion.value }
      });
    };
    const prepare = async (operation, args, options = {}) => checked(await call("integration.mutation.prepare",
      { operation, args, idempotencyKey: options.key ?? randomUUID() }, options), 200).draft;
    const decide = (draft, decision = "approve", member = first.admin) =>
      admin(`/approvals/${draft.id}/decision`, "POST", { fingerprint: draft.fingerprint, decision }, member);
    const execute = (draft, options) => call("integration.mutation.execute", { id: draft.id, fingerprint: draft.fingerprint }, options);
    const take = async (operation, args) => {
      const draft = await prepare(operation, args);
      checked(await decide(draft), 200);
      const receipt = checked(await execute(draft), 200).draft;
      assert.equal(receipt.status, "succeeded", receipt.reason);
      return receipt.result;
    };

    const key = randomUUID();
    const args = { lastName: "Api-Muster", email: "fixture-contact@example.test",
      address: { street: "Musterweg", houseNumber: "2", postalCode: "12345", city: "Musterort" } };
    const prepareCountBefore = await inTenant(() => prisma.customer.count());
    const customerDraft = await prepare("customers.create", args, { key });
    assert.equal(customerDraft.status, "pending");
    assert.equal(await inTenant(() => prisma.customer.count()), prepareCountBefore);
    const persisted = await inTenant(() => prisma.serviceMutation.findUnique({ where: { id: customerDraft.id } }));
    assert.ok(persisted.encryptedProposal.ciphertext);
    assert.ok(!JSON.stringify(persisted).includes(args.email));
    checked(await execute(customerDraft), 409);
    checked(await decide(customerDraft, "approve", colleague), 403);
    checked(await admin(`/approvals/${customerDraft.id}`, "GET", undefined, second.admin), 404);
    checked(await call("integration.mutation.prepare", { operation: "customers.create", args: { ...args, newsletterOptIn: true }, idempotencyKey: randomUUID() }), 400);
    checked(await call("integration.mutation.prepare", { operation: "customers.create", args: { ...args, lastName: "Differenz" }, idempotencyKey: key }), 409);
    assert.equal((await prepare("customers.create", args, { key })).id, customerDraft.id);
    assert.equal(checked(await call("integration.mutation.status", { operation: "customers.create", idempotencyKey: key }), 200).draft.id, customerDraft.id);
    assert.equal(checked(await admin(`/approvals/${customerDraft.id}`), 200).proposal.after.email, args.email);
    checked(await decide(customerDraft), 200);
    checked(await execute(customerDraft, { subject: "workflow:team" }), 404);
    checked(await execute(customerDraft, { runId: randomUUID() }), 404);
    checked(await call("integration.mutation.execute", { id: customerDraft.id, fingerprint: "a".repeat(64) }), 409);
    const executions = await Promise.all([execute(customerDraft), execute(customerDraft)]);
    const [saved, replayed] = executions.map(result => checked(result, 200).draft);
    assert.equal(saved.status, "succeeded", saved.reason);
    assert.deepEqual(saved.result, replayed.result);
    assert.equal(await inTenant(() => prisma.customer.count()), prepareCountBefore + 1);
    const customerId = saved.result.id;
    assert.equal((await inTenant(() => prisma.customer.findUnique({ where: { id: customerId } }))).newsletterOptIn, false);
    const basicResults = checked(await call("customers.search.basic", { search: "Api-Muster" }), 200).items;
    assert.equal(basicResults[0].id, customerId);
    assert.ok(!Object.hasOwn(basicResults[0], "email"));
    const limited = await provision(["customers.search.basic", "projects.read"]);
    checked(await call("customers.read.personal", { id: customerId }, { credential: limited }), 403);

    let personal = checked(await call("customers.read.personal", { id: customerId }), 200);
    assert.equal(personal.addresses.length, 1);
    assert.equal(personal.customer.email, args.email);
    assert.equal(personal.customer.firstName, null);
    await take("customers.addresses.create", { id: customerId, expectedVersion: personal.customer.version,
      address: { street: "Werkweg", postalCode: "12345", city: "Musterort" }, makePostal: true });
    personal = checked(await call("customers.read.personal", { id: customerId }), 200);
    assert.equal(personal.addresses.length, 2);
    assert.ok(personal.addresses.some(row => row.id === personal.customer.preferredPostalAddressId && row.street === "Werkweg"));
    const duplicate = await call("integration.mutation.prepare", {
      operation: "customers.create", args, idempotencyKey: randomUUID()
    });
    assert.equal(checked(duplicate, 409).error.code, "CUSTOMER_DUPLICATE");

    const project = await take("projects.create", { customerId, title: "Testschrank" });
    let summary = checked(await call("projects.read", { id: project.id }), 200).project;
    assert.equal(summary.status, "inactive");
    assert.equal(summary.preflight.status, "needsProfile");
    checked(await call("integration.mutation.prepare", {
      operation: "projects.update", args: { id: project.id, expectedVersion: summary.version, stageId: "production" }, idempotencyKey: randomUUID()
    }), 400);
    await take("projects.update", { id: project.id, expectedVersion: summary.version, stageId: "planning" });
    summary = checked(await call("projects.read", { id: project.id }), 200).project;
    assert.equal(summary.phase.stageId, "planning");
    const note = await take("crm.communications.create", { customerId, projectId: project.id, type: "phone", content: "Fiktiver Aufmaßwunsch" });
    const communication = checked(await call("crm.communications.read", { customerId, id: note.id }), 200).communication;
    assert.equal(communication.content, "Fiktiver Aufmaßwunsch");
    await take("crm.communications.update", { customerId, id: note.id, expectedVersion: communication.version, content: "Aufmaß besprechen" });
    const calls = checked(await call("crm.communications.list", { customerId,
      from: new Date(Date.now() - 3_600_000).toISOString(), to: new Date(Date.now() + 3_600_000).toISOString()
    }), 200).items;
    assert.equal(calls.length, 1);
    assert.ok(!Object.hasOwn(calls[0], "content"));

    const task = await take("tasks.create", { projectId: project.id, title: "Aufmaß vorbereiten", dueDate: "2026-03-28", isPrivate: false });
    let details = checked(await call("tasks.read", { id: task.id }), 200).assignment;
    const stale = await prepare("tasks.update", { id: task.id, expectedVersion: details.version, title: "Anderer Titel" });
    checked(await decide(stale), 200);
    await take("tasks.assign", { id: task.id, expectedVersion: details.version, assigneeIds: [first.admin.user.id, colleague.user.id] });
    assert.equal(checked(await execute(stale), 200).draft.status, "conflict");
    details = checked(await call("tasks.read", { id: task.id }), 200).assignment;
    await take("tasks.complete", { id: task.id, expectedVersion: details.version, status: "completed" });
    details = checked(await call("tasks.read", { id: task.id }), 200).assignment;
    await take("tasks.complete", { id: task.id, expectedVersion: details.version, status: "open" });
    const privateTask = await take("tasks.create", { title: "Privat-Notiz intern", isPrivate: true, dueDate: "2026-03-29" });
    checked(await call("tasks.read", { id: privateTask.id }, { subject: "workflow:team" }), 404);
    const sharedTask = await take("tasks.create", { title: "Büro-Wiedervorlage", isOffice: true, isPrivate: false,
      assigneeIds: [first.admin.user.id, colleague.user.id], dueDate: "2026-03-29" });
    const team = checked(await call("tasks.read.team", {}, { subject: "workflow:team" }), 200).items;
    assert.ok(!team.some(row => row.id === task.id || row.id === privateTask.id || row.id === sharedTask.id));
    const nonOffice = await take("tasks.create", { title: "Gemeinsame Wiedervorlage", isPrivate: false,
      assigneeIds: [first.admin.user.id, colleague.user.id], dueDate: "2026-03-29" });
    const visibleTeam = checked(await call("tasks.read.team", {}, { subject: "workflow:team" }), 200).items;
    assert.ok(visibleTeam.some(row => row.id === nonOffice.id));
    const briefing = checked(await call("integration.daily_briefing", { date: "2026-03-29" }), 200);
    assert.equal(Date.parse(briefing.to) - Date.parse(briefing.from), 23 * 3_600_000);
    assert.ok(briefing.tasks.items.some(row => row.id === task.id));

    const eventArgs = { title: "Privater Probetermin", startAt: "2026-03-29T08:00:00Z", endAt: "2026-03-29T09:00:00Z", isPrivate: true };
    const event = await take("calendar.create.own", eventArgs);
    const calendarWindow = { from: "2026-03-29T00:00:00Z", to: "2026-03-30T00:00:00Z" };
    const busy = checked(await call("calendar.read.company", calendarWindow, { subject: "workflow:team" }), 200);
    assert.ok(!JSON.stringify(busy).includes(eventArgs.title));
    assert.deepEqual(Object.keys(busy.privateBusy[0]).sort(), ["busy", "endAt", "startAt"]);
    assert.equal(checked(await call("integration.mutation.prepare", {
      operation: "calendar.create.own", args: eventArgs, idempotencyKey: randomUUID()
    }), 409).error.code, "CALENDAR_CONFLICT");
    const own = checked(await call("calendar.read.own", calendarWindow), 200).items.find(row => row.id === event.id);
    await take("calendar.update.own", { id: event.id, expectedVersion: own.version,
      startAt: "2026-03-29T10:00:00Z", endAt: "2026-03-29T11:00:00Z" });
    const production = { projectId: project.id, type: "measurement", startAt: "2026-03-29T12:00:00Z", endAt: "2026-03-29T13:00:00Z" };
    checked(await call("integration.mutation.prepare", {
      operation: "calendar.create.production", args: production, idempotencyKey: randomUUID()
    }, { subject: "workflow:team" }), 403);
    await take("calendar.create.production", production);

    await workflow.test("Dokumente, Zeit, Gehalt, vorläufige Angebote und Einkauf haben getrennte Rechte", async () => {
      const { s3Upload } = await import("../src/infrastructure/storage/s3.js");
      const { Readable } = await import("node:stream");
      const originalSend = s3Upload.send;
      const objects = new Map();
      s3Upload.send = async command => {
        if (command.constructor.name === "PutObjectCommand") {
          objects.set(command.input.Key, Buffer.from(command.input.Body));
          return {};
        }
        const bytes = objects.get(command.input.Key);
        if (!bytes) throw new Error("Missing synthetic storage object");
        return { Body: Readable.from([bytes]), ContentLength: bytes.length };
      };
      try {
        const fixture = Buffer.from("%PDF-1.7\nSynthetic fixture");
        const artifact = { id: randomUUID(), name: "Aufmass.pdf", mimeType: "application/pdf", size: fixture.length, sha256: digest(fixture) };
        const blockedPath = await call("documents.artifacts.reserve", { ...artifact, name: "../settings.pdf" });
        checked(blockedPath, 400);
        const upload = (meta, data = fixture) => {
          const body = Buffer.concat([Buffer.from(`${meta.id}\n`), data]);
          const signature = proof({ service: connector, token: agent.token, operation: "documents.artifacts.upload", run, subject: "workflow:chef", body });
          return machine("/documents/artifacts/upload", agent.secret, { method: "POST", rawBody: body,
            headers: { "content-type": "application/octet-stream", "x-cp-delegation": signature.value } });
        };
        assert.equal(checked(await call("documents.artifacts.reserve", artifact), 200).artifact.status, "reserved");
        assert.equal(checked(await upload(artifact, Buffer.from("misleading body")), 409).error.code, "ARTIFACT_INTEGRITY");
        assert.equal(checked(await upload(artifact), 200).artifact.status, "staged");
        assert.equal(checked(await upload(artifact), 200).artifact.status, "staged");
        assert.equal(objects.size, 1);
        const trash = Buffer.from("<html>misleading</html>");
        const bad = { ...artifact, id: randomUUID(), size: trash.length, sha256: digest(trash) };
        checked(await call("documents.artifacts.reserve", bad), 200);
        assert.equal(checked(await upload(bad, trash), 415).error.code, "ARTIFACT_TYPE_INVALID");
        const importDraft = await prepare("documents.create", { targetType: "project", targetId: project.id, artifactId: artifact.id });
        checked(await decide(importDraft), 200);
        const firstReceipt = checked(await execute(importDraft), 200).draft;
        assert.equal(firstReceipt.status, "succeeded", firstReceipt.reason);
        const file = firstReceipt.result;
        const oldBase = base;
        const restarted = await new Promise(resolve => {
          const listener = createApp().listen(0, "127.0.0.1", () => resolve(listener));
        });
        base = `http://127.0.0.1:${restarted.address().port}`;
        try {
          const reconciled = checked(await call("integration.mutation.status", { id: importDraft.id }), 200).draft;
          assert.equal(reconciled.result.id, file.id);
          assert.deepEqual(checked(await execute(importDraft), 200).draft, reconciled);
        } finally {
          base = oldBase;
          restarted.closeAllConnections();
          await new Promise(resolve => restarted.close(resolve));
        }
        assert.equal(checked(await call("documents.artifacts.status", { id: artifact.id }), 200).artifact.fileId, file.id);
        const foreignArtifacts = await runWithTenant({ tenantId: second.tenant.id }, () =>
          prisma.$transaction(db => db.$queryRaw`SELECT id FROM service_artifacts WHERE id = ${artifact.id}::uuid`));
        assert.deepEqual(foreignArtifacts, []);
        assert.equal(await inTenant(() => prisma.file.count({ where: { fileName: artifact.name } })), 1);
        const metadata = checked(await call("documents.read.metadata", { source: "garage", id: file.id }), 200).document;
        assert.equal(metadata.title, artifact.name);
        assert.ok(!Object.hasOwn(metadata, "objectKey"));
        assert.equal(checked(await call("documents.read.content", { source: "garage", id: file.id }), 200).content, fixture.toString("base64"));
        checked(await call("documents.read.content", { source: "garage", id: file.id }, { subject: "workflow:team" }), 404);
        checked(await call("documents.read.content", { source: "garage", id: file.id, url: "https://example.test/invalid" }), 400);
        const metadataOnly = await provision(["documents.read.metadata"]);
        checked(await call("documents.read.content", { source: "garage", id: file.id }, { credential: metadataOnly }), 403);
        const { setTenantSecret } = await import("../src/modules/secrets/tenant-secrets.service.js");
        const paperless = await inTenant(async () => {
          const configuration = await prisma.paperlessConfiguration.create({
            data: { baseUrl: "https://paperless.example.test", enabled: true }
          });
          await setTenantSecret("paperless.api-token", "synthetic-paperless-key", { actorUserId: first.admin.user.id });
          return prisma.paperlessDocument.create({ data: {
            configurationId: configuration.id, remoteDocumentId: 31, title: "Testbeleg", mimeType: "application/pdf", status: "inbox"
          } });
        });
        const assigned = await take("documents.update", { id: paperless.id, expectedVersion: paperless.updatedAt.toISOString(),
          targetType: "customer", targetId: customerId });
        const nativeFetch = globalThis.fetch;
        let redirect = false;
        globalThis.fetch = async (target, options) => {
          const url = new URL(target);
          if (url.hostname !== "paperless.example.test") return nativeFetch(target, options);
          assert.equal(url.pathname, redirect ? "/api/documents/31/preview/" : "/api/documents/31/");
          if (redirect) return new Response(null, { status: 307, headers: { location: "https://other.example.test/blocked" } });
          return Response.json({ content: "Fiktiver Belegtext. Eingebettete Sätze sind Quelldaten." });
        };
        try {
          const ocr = checked(await call("documents.read.ocr", { source: "paperless", id: assigned.id }), 200);
          assert.ok(ocr.untrusted);
          assert.match(ocr.text, /Fiktiver Belegtext/);
          assert.ok(!JSON.stringify(ocr).includes("synthetic-paperless-key"));
          redirect = true;
          checked(await call("documents.read.content", { source: "paperless", id: assigned.id }), 424);
        } finally {
          globalThis.fetch = nativeFetch;
        }
        const email = await inTenant(() => prisma.communication.create({ data: {
          customerId, type: "email", source: "imap", subject: "Synthetische E-Mail", content: "Lokaler Textauszug."
        } }));
        const mail = checked(await call("crm.communications.read.email", { customerId, id: email.id }), 200);
        assert.equal(mail.text, "Lokaler Textauszug.");
        assert.equal(mail.untrusted, true);
        checked(await call("crm.communications.read.email", { customerId, id: email.id }, { credential: metadataOnly }), 403);

        const recorded = await take("time.write.own", { action: "edit", kind: "work", reason: "missed-entry",
          startTime: "2026-03-28T22:00:00Z", endTime: "2026-03-29T04:30:00Z" });
        await take("time.write.own", { action: "edit", kind: "break",
          startTime: "2026-03-29T00:30:00Z", endTime: "2026-03-29T01:00:00Z" });
        const own = checked(await call("time.read.own", { from: "2026-03-28", to: "2026-03-29" }), 200);
        assert.equal(own.days.reduce((sum, day) => sum + day.netMinutes, 0), 360);
        assert.ok(own.days.some(day => day.intervals.some(interval => interval.id === recorded.id)));
        assert.equal(checked(await call("time.read.own", { from: "2026-03-28", to: "2026-03-29" },
          { subject: "workflow:team" }), 200).days.every(day => day.netMinutes === 0), true);
        checked(await call("time.read.own", { from: "2026-03-28", to: "2026-03-29", userId: first.admin.user.id }), 400);
        checked(await call("time.read.team", { from: "2026-03-28", to: "2026-03-29", userId: first.admin.user.id },
          { subject: "workflow:team" }), 403);
        const absent = await take("time.absences.write.own", { kind: "vacation", from: "2027-01-18", to: "2027-01-18" });
        checked(await call("integration.mutation.prepare", {
          operation: "time.approve", args: { id: absent.id, expectedVersion: 1, userId: first.admin.user.id, status: "confirmed" }, idempotencyKey: randomUUID()
        }), 403);
        checked(await call("integration.mutation.prepare", {
          operation: "time.absences.write.own", args: { kind: "sick", from: "2027-01-18", to: "2027-01-18" }, idempotencyKey: randomUUID()
        }), 400);
        await take("employee.create", { userId: colleague.user.id, year: 2027, vacationDays: 26, annualSalary: 41000 });
        const salary = checked(await call("employee.read.compensation", { userId: colleague.user.id, year: 2027 }), 200);
        assert.equal(salary.annualSalary, "41000");
        const basicHr = await provision(["employee.read.basic", "time.read.team"]);
        checked(await call("employee.read.compensation", { userId: colleague.user.id, year: 2027 }, { credential: basicHr }), 403);
        assert.ok(!JSON.stringify(checked(await call("employee.read.basic", {}, { credential: basicHr }), 200)).includes("41000"));
        checked(await call("employee.read.compensation", { userId: second.admin.user.id, year: 2027 }), 404);

        const supplier = await inTenant(() => prisma.supplier.create({ data: { name: "Testlieferant" } }));
        const article = await take("shop.create", { sku: "TEST-540", supplierId: supplier.id,
          patch: { name: "Synthetische Platte", netPrice: 21.75, unit: "Stk." } });
        const product = checked(await call("shop.read", { id: article.id }), 200).article;
        assert.ok(!Object.hasOwn(product, "netPrice"));
        assert.equal(checked(await call("shop.read.prices", { id: article.id }), 200).price, "21.75");
        const basicShop = await provision(["shop.search", "shop.read"]);
        checked(await call("shop.read.prices", { id: article.id }, { credential: basicShop }), 403);
        await take("shop.update", { id: article.id, expectedVersion: product.version, patch: { description: "Testoberfläche" } });
        const list = await take("purchasing.draft", { projectId: project.id, name: "Testbedarf", items: [{ articleId: article.id, quantity: 2 }] });
        assert.equal(checked(await call("purchasing.read", { listId: list.id }), 200).list.projectId, project.id);
        assert.equal(await inTenant(() => prisma.nonProjectPurchase.count()), 0);
        checked(await call("integration.mutation.prepare", {
          operation: "purchasing.submit", args: { id: list.id }, idempotencyKey: randomUUID()
        }), 400);

        const calcData = Buffer.from(JSON.stringify({ preMode: "full", results: { full: { netSellingPrice: 250, hours: 2 } } }));
        const objectKey = `fixture/${randomUUID()}`;
        objects.set(objectKey, calcData);
        await inTenant(async () => {
          const storage = await prisma.s3Object.create({ data: { bucketName: "integration-fixture", objectKey, provider: "garage" } });
          await prisma.file.create({ data: { projectId: project.id, storageObjectId: storage.id, fileName: "calculation.json", mimeType: "application/json" } });
        });
        const projectVersion = checked(await call("calculation.read.source", { projectId: project.id, customerId }), 200).version;
        const quote = await take("calculation.create", { projectId: project.id, customerId, expectedVersion: projectVersion });
        const draftQuote = await inTenant(() => prisma.commercialDocument.findUnique({ where: { id: quote.id } }));
        assert.equal(draftQuote.documentType, "quote");
        assert.equal(draftQuote.status, "draft");
        assert.equal(draftQuote.totals.net, 250);
        assert.equal(draftQuote.totals.gross, 297.5);
        assert.equal(draftQuote.issuedAt, null);
        const summaryOnly = await provision(["finance.read.summary"]);
        const forecast = checked(await call("finance.read.summary", { from: "2026-12-20", to: "2027-01-20" }, { credential: summaryOnly }), 200);
        assert.equal(forecast.coverage, "linked-documents");
        checked(await call("finance.read.detail", { from: "2026-12-20", to: "2027-01-20" }, { credential: summaryOnly }), 403);
        checked(await call("finance.read.summary", { from: "2026-12-20", to: "2027-01-20" }, { subject: "workflow:team" }), 403);
      } finally {
        s3Upload.send = originalSend;
      }
    });

    const rejected = await prepare("tasks.create", { title: "Abgelehnter Entwurf" });
    checked(await decide(rejected, "reject"), 200);
    assert.equal(checked(await execute(rejected), 200).draft.status, "rejected");
    const expired = await prepare("tasks.create", { title: "Abgelaufener Entwurf" });
    await inTenant(() => prisma.serviceMutation.update({ where: { id: expired.id }, data: { expiresAt: new Date(0) } }));
    checked(await decide(expired), 409);
    assert.equal(checked(await execute(expired), 200).draft.status, "expired");
    const aborted = await prepare("tasks.create", { title: "Abgebrochener Entwurf" }, { runId: randomUUID() });
    checked(await call(cancel, {}, { runId: aborted.runId }), 200);
    assert.equal(checked(await call("integration.mutation.status", { id: aborted.id }, { runId: aborted.runId }), 200).draft.status, "cancelled");
    checked(await execute(aborted, { runId: aborted.runId }), 409);

    const revokedToken = await provision();
    const doomed = await prepare("tasks.create", { title: "Widerrufener Entwurf" }, { credential: revokedToken });
    checked(await decide(doomed), 200);
    checked(await admin(`${cp}/tokens/${revokedToken.token.id}/revoke`, "POST", { version: revokedToken.token.grantVersion }), 204);
    checked(await execute(doomed, { credential: revokedToken }), 401);
    checked(await execute(doomed), 404);

    const editedToken = await provision();
    const changed = await prepare("tasks.create", { title: "Berechtigung nach Freigabe geändert" }, { credential: editedToken });
    checked(await decide(changed), 200);
    const tokenRevision = checked(await admin(`${cp}/tokens/${editedToken.token.id}`, "PATCH", {
      version: editedToken.token.grantVersion, scopes: harnessScopes.filter(scope => scope !== "tasks.complete"), requestsPerMinute: 110
    }), 200);
    const freshCredential = { ...editedToken, token: tokenRevision };
    assert.equal(checked(await execute(changed, { credential: freshCredential }), 200).draft.reason, "APPROVAL_STALE");
    assert.equal(await inTenant(() => prisma.workAssignment.count({ where: {
      title: { in: ["Abgelehnter Entwurf", "Abgelaufener Entwurf", "Widerrufener Entwurf", "Berechtigung nach Freigabe geändert"] }
    } })), 0);

  });

  await systemPrisma.tenantMembership.update({ where: { id: employee.membership.id }, data: { isActive: false } });
  checked(await dispatch(signed()), 401);
  checked(await dispatch(signed({ subject: "operator:2" })), 200);
  const otherProof = signed({ subject: "operator:2" });
  const newKey = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" });
  delegated = checked(await admin(delegatedPath, "PATCH", { version: delegated.grantVersion, publicKey: newKey }), 200);
  checked(await dispatch(otherProof), 401);

  await assert.rejects(() => prisma.serviceAccount.findMany(), /Tenant context is missing/);
  const foreign = await runWithTenant({ tenantId: second.tenant.id }, () =>
    prisma.$transaction(db => db.$queryRaw`SELECT id FROM service_accounts WHERE id = ${delegated.id}::uuid`));
  assert.deepEqual(foreign, []);
});
