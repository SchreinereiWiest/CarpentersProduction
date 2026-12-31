import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes, randomUUID, sign, X509Certificate } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer, request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { digest, normalizeDelegationKey } from "../src/modules/integration-api/credentials.js";
import {
  audienceFor, instanceSan, membershipNonce, membershipScope, verifyPairingProof
} from "../src/modules/integration-api/pairing/protocol.js";

const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const seconds = () => Math.floor(Date.now() / 1000);
const nonce = () => randomBytes(18).toString("base64url");
const keys = () => generateKeyPairSync("ed25519");
const pem = key => key.export({ type: "spki", format: "pem" });
const read = "integration.capabilities.read";
const verifyConnection = "integration.connection.verify";
const prepare = "integration.mutation.prepare";

function compact(key, typ, grant) {
  const format = normalizeDelegationKey(pem(key.publicKey));
  const protectedInput = `${encode({ alg: "EdDSA", typ, kid: format.keyId })}.${encode(grant)}`;
  return protectedInput + "." + sign(null, Buffer.from(protectedInput), key.privateKey).toString("base64url");
}
function proof(key, pairing, peer, operation, body, changes = {}) {
  const now = seconds();
  return compact(key, "cp-pairing+jwt", {
    version: "1", tenant: pairing.tenantId, pairing: pairing.id, instance: pairing.instanceId,
    aud: pairing.audience, operation, bodyHash: digest(body), fingerprint: peer.fingerprint,
    iat: now, exp: now + 30, jti: nonce(), ...changes
  });
}

test("Pairing proof is bound to the exact body, TLS certificate, audience and operation", () => {
  const signing = keys();
  const pairing = { id: randomUUID(), tenantId: randomUUID(), instanceId: randomUUID() };
  pairing.audience = audienceFor("design-suite", pairing.instanceId);
  assert.notEqual(pairing.audience, audienceFor("harness", pairing.instanceId));
  const peer = { fingerprint: digest("fixture-cert") };
  const ctx = { key: normalizeDelegationKey(pem(signing.publicKey)), pairing, peer, operation: "rotate", bodyHash: digest("{}") };
  assert.ok(verifyPairingProof(proof(signing, pairing, peer, "rotate", "{}"), ctx));
  for (const claims of [
    { aud: "different" }, { tenant: randomUUID() }, { instance: randomUUID() }, { operation: "exchange" },
    { exp: seconds() }, { exp: seconds() + 46 }, { fingerprint: digest("another-peer") }, { bodyHash: digest("{ }") }
  ]) assert.equal(verifyPairingProof(proof(signing, pairing, peer, "rotate", "{}", claims), ctx), null);
  assert.ok(membershipNonce(String(seconds()), nonce()));
  assert.equal(membershipNonce(String(seconds() - 45), nonce()), null);
});

const testDatabase = process.env.INTEGRATION_API_TEST_DATABASE_URL;
test("Online pairing, TLS rotation, scoped membership, and legacy cutover", {
  skip: !testDatabase && "INTEGRATION_API_TEST_DATABASE_URL fehlt", timeout: 60_000
}, async t => {
  const target = new URL(testDatabase);
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname) && target.pathname === "/integration_api_test");
  const dir = await mkdtemp(join(tmpdir(), "cp-pairing-tests-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = name => ({ key: join(dir, `${name}.key`), cert: join(dir, `${name}.crt`), csr: join(dir, `${name}.csr`) });
  const openssl = args => execFileSync("openssl", args, { stdio: "ignore" });
  async function ca(name) {
    const f = files(name);
    openssl(["req", "-x509", "-nodes", "-newkey", "ed25519", "-days", "1",
      "-subj", `/CN=${name}`, "-keyout", f.key, "-out", f.cert]);
    return { ...f, certificate: await readFile(f.cert) };
  }
  async function leaf(name, issuer, san, usage) {
    const f = files(name);
    const ext = join(dir, `${name}.ext`);
    await writeFile(ext, `basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=${usage}\nsubjectAltName=${san}\n`);
    openssl(["req", "-nodes", "-newkey", "ed25519", "-subj", `/CN=${name}`, "-keyout", f.key, "-out", f.csr]);
    openssl(["x509", "-req", "-in", f.csr, "-CA", issuer.cert, "-CAkey", issuer.key, "-CAcreateserial",
      "-days", "1", "-out", f.cert, "-extfile", ext]);
    const cert = await readFile(f.cert);
    return { cert, key: await readFile(f.key), fingerprint: digest(new X509Certificate(cert).raw) };
  }
  const caMain = await ca("trusted-test-ca");
  const caOther = await ca("separate-test-ca");
  const serverLeaf = await leaf("cp-test", caMain, "IP:127.0.0.1,DNS:cp.fixture.test", "serverAuth");
  const harnessInstance = randomUUID();
  const dsInstance = randomUUID();
  const legacyInstance = randomUUID();
  const peer = (name, inst, type = "harness", issuer = caMain) =>
    leaf(name, issuer, "URI:" + instanceSan(type, inst), "clientAuth");
  const harness = await peer("harness-initial", harnessInstance);
  const nextHarness = await peer("harness-next", harnessInstance);
  const rogue = await peer("rogue", harnessInstance, "harness", caOther);
  const ds = await peer("ds-initial", dsInstance, "design-suite");
  const legacy = await peer("legacy-replacement", legacyInstance);

  const licenseKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  Object.assign(process.env, {
    DATABASE_URL: testDatabase, NODE_ENV: "test", SERVICE_API_ENABLED: "true", SERVICE_PAIRING_ENABLED: "true",
    SERVICE_API_REQUIRE_PRIVATE: "false", SERVICE_API_AUDIENCE: "cp-test-install",
    JWT_ACCESS_SECRET: randomBytes(32).toString("hex"), LICENSE_PROVIDER: "database",
    LICENSE_PUBLIC_KEY: pem(licenseKeys.publicKey), TENANT_SECRET_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    S3_BUCKET: "integration-pairing-fixture"
  });
  const { default: jwt } = await import("jsonwebtoken");
  const { createApp } = await import("../src/app.js");
  const { createPrivateApp } = await import("../src/modules/integration-api/pairing/listener.js");
  const { default: prisma, systemPrisma } = await import("../src/infrastructure/database/prisma.js");
  const { runWithTenant } = await import("../src/infrastructure/database/tenant-context.js");
  const { POLICY_VERSION, OPERATIONS } = await import("../src/modules/integration-api/policy.js");
  const { MUTATION_OPERATIONS } = await import("../src/modules/integration-api/contracts.js");

  const sockets = new WeakMap();
  async function listen(server) {
    const connections = new Set();
    sockets.set(server, connections);
    server.on("connection", socket => {
      connections.add(socket);
      socket.once("close", () => connections.delete(socket));
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    return server;
  }
  const stop = server => new Promise(resolve => {
    server.close(resolve);
    for (const socket of sockets.get(server)) socket.destroy();
  });
  const browser = await listen(createHttpServer(createApp()));
  const tls = () => listen(createServer({
    cert: serverLeaf.cert, key: serverLeaf.key, ca: caMain.certificate, requestCert: true, rejectUnauthorized: true
  }, createPrivateApp()));
  let privateServer = await tls();
  t.after(async () => { await stop(browser); await stop(privateServer); await systemPrisma.$disconnect(); });

  async function fixture(licensed) {
    const name = randomUUID();
    const tenant = await systemPrisma.tenant.create({ data: { name, slug: name } });
    if (licensed) {
      const fixtureLicense = { tenantId: tenant.id, companyName: name, licenseId: name, plan: "fixture",
        features: ["service-api", "crm", "work-preparation"] };
      await systemPrisma.tenantLicense.create({ data: { ...fixtureLicense,
        certificate: jwt.sign(fixtureLicense, licenseKeys.privateKey, { algorithm: "RS256", expiresIn: "1h" }) } });
    }
    const add = async role => {
      const login = randomUUID();
      const user = await systemPrisma.user.create({ data: {
        login, email: `${login}@example.test`, passwordHash: "fixture", firstName: "Synthetic"
      } });
      await systemPrisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role } });
      return { user, cookie: jwt.sign({ id: user.id, tenantId: tenant.id, authVersion: user.authVersion },
        process.env.JWT_ACCESS_SECRET) };
    };
    return { tenant, owner: await add("admin"), member: await add("user"), add };
  }
  const first = await fixture(true);
  const second = await fixture(false);
  const csrf = nonce();
  async function admin(path, input, actor = first.owner, method = input ? "POST" : "GET") {
    const response = await fetch(`http://127.0.0.1:${browser.address().port}/api/settings/integrations${path}`, {
      method, headers: { cookie: `token=${actor.cookie}; XSRF-TOKEN=${csrf}`, "x-xsrf-token": csrf,
        ...(input ? { "content-type": "application/json" } : {}) },
      body: input ? JSON.stringify(input) : undefined
    });
    return { status: response.status, body: await response.json() };
  }
  function https(path, {
    client, secret, body, headers = {}, trust = caMain.certificate, method = body === undefined ? "GET" : "POST"
  } = {}) {
    return new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: privateServer.address().port, path, method,
        ca: trust, key: client?.key, cert: client?.cert, agent: false, headers: {
          ...(secret ? { authorization: `Bearer ${secret}` } : {}),
          ...(body !== undefined ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {}), ...headers
        } }, async res => {
        try {
          const parts = [];
          for await (const part of res) parts.push(part);
          const text = Buffer.concat(parts).toString();
          const body = res.headers["content-type"]?.includes("application/json") ? JSON.parse(text) : text;
          resolve({ status: res.statusCode, headers: res.headers, body });
        } catch (error) { reject(error); }
      });
      req.setTimeout(6000, () => req.destroy(new Error(`Fixture request timed out: ${path}`)));
      req.on("error", reject);
      req.end(body);
    });
  }
  const ok = (outcome, status = 200) => {
    assert.equal(outcome.status, status, JSON.stringify(outcome.body?.error));
    return outcome.body;
  };
  const open = async ({ target = "harness", instanceId = harnessInstance, mode = "delegated", scopes = [read, verifyConnection],
    owner = first.owner, legacyTokenId } = {}) => ok(await admin("/pairings", {
    name: "Synthetic fixture", purpose: "Contract test", target, instanceId, mode, scopes,
    ...(legacyTokenId ? { legacyTokenId } : {})
  }, owner), 201);
  const call = (row, key, op, client, input = {}, secret, options = {}) => {
    const body = JSON.stringify(input);
    return https(`/api/pairing/v1/pairings/${row.tenantId}/${row.id}/${op}`, {
      client, body, secret, headers: { "x-cp-pairing-proof": proof(key, row, client, op, body), ...options.headers },
      ...("trust" in options ? { trust: options.trust } : {})
    });
  };
  const change = (row, op, input, actor) => admin(`/pairings/${row.id}/${op}`, { version: row.version, ...input }, actor);
  const tenantDb = (tenantId, op) => runWithTenant({ tenantId }, () => prisma.$transaction(op));
  const publicCall = async (path, secret, headers = {}) => (await fetch(
    `http://127.0.0.1:${browser.address().port}${path}`, { headers: { authorization: `Bearer ${secret}`, ...headers } }
  )).status;

  async function provision(start, client, signing, delegated, actor) {
    const { pairing: row, enrollment } = start;
    const input = { code: enrollment.code, challenge: enrollment.challenge, proofKey: pem(signing.publicKey),
      ...(delegated ? { delegationKey: pem(delegated.publicKey) } : {}) };
    ok(await call(row, signing, "exchange", client), 401);
    ok(await call(row, signing, "claim", client, { ...input, code: "incorrect" }), 401);
    const claimed = ok(await call(row, signing, "claim", client, input), 202);
    ok(await call(row, signing, "claim", client, input), 401);
    assert.equal(ok(await call(row, signing, "status", client)).status, "claimed");
    const approved = ok(await change({ ...row, version: claimed.revision }, "approve", { fingerprint: client.fingerprint }, actor));
    const issuance = await Promise.all([call(row, signing, "exchange", client), call(row, signing, "exchange", client)]);
    assert.deepEqual(issuance.map(({ status }) => status).sort(), [201, 409]);
    const issued = issuance.find(({ status }) => status === 201).body;
    // Simulate a lost delivery and confirm that the first secret cannot survive reissue.
    const reissued = ok(await call(row, signing, "reissue", client), 201);
    ok(await call(row, signing, "verify", client, {}, issued.secret), 401);
    ok(await change({ ...row, version: approved.version }, "activate", {}, actor), 409);
    const verified = ok(await call(row, signing, "verify", client, {}, reissued.secret));
    assert.equal(verified.secret, undefined);
    const active = ok(await change({ ...row, version: verified.revision }, "activate", {}, actor));
    const stored = await tenantDb(row.tenantId, db => db.apiToken.findUniqueOrThrow({ where: { id: reissued.tokenId } }));
    assert.equal(stored.verifier, digest(reissued.secret));
    return { row: active, credential: reissued };
  }

  await t.test("AI-Harness adapter pairs and rotates against this private listener", {
    skip: !process.env.AI_HARNESS_CHECKOUT && "AI_HARNESS_CHECKOUT fehlt"
  }, async () => {
    const { tsImport } = await import("tsx/esm/api");
    const { pairedCpClient, cpStatus, cpReceipt } = await tsImport(
      pathToFileURL(resolve(process.env.AI_HARNESS_CHECKOUT, "apps/backend/src/modules/security/pairing/cp-protocol.ts")).href,
      import.meta.url
    );
    const instanceId = randomUUID();
    const certificate = await peer("wire-initial", instanceId);
    const replacement = await peer("wire-rotated", instanceId);
    const wrongIdentity = { key: ds.key.toString(), certificate: ds.cert.toString() };
    const firstTls = { key: certificate.key.toString(), certificate: certificate.cert.toString() };
    const nextTls = { key: replacement.key.toString(), certificate: replacement.cert.toString() };
    const { pairing: row, enrollment } = await open({ instanceId });
    const key = generateKeyPairSync("ed25519");
    const delegation = generateKeyPairSync("ed25519");
    const target = { url: new URL(`https://cp.fixture.test:${privateServer.address().port}`),
      address: ip => ip === "127.0.0.1" };
    const identity = { aud: row.audience, instance: instanceId, pairing: row.id, tenant: row.tenantId };
    const lookup = async () => [{ address: "127.0.0.1", family: 4 }];
    const client = pairedCpClient(target, caMain.certificate.toString(), identity,
      key.privateKey.export({ type: "pkcs8", format: "pem" }), lookup);
    await client.discover(firstTls);
    await assert.rejects(client.discover(wrongIdentity));
    const input = { code: enrollment.code, challenge: enrollment.challenge, proofKey: pem(key.publicKey),
      delegationKey: pem(delegation.publicKey) };
    await assert.rejects(client.operation("claim", firstTls, 202, cpStatus, { ...input, code: "incorrect" }),
      { code: "CP_PAIRING_DENIED" });
    const claimed = await client.operation("claim", firstTls, 202, cpStatus, input);
    assert.equal(claimed.status, "claimed");
    await assert.rejects(client.operation("claim", firstTls, 202, cpStatus, input), { code: "CP_PAIRING_DENIED" });
    await assert.rejects(client.operation("exchange", firstTls, 201, cpReceipt));
    ok(await change({ ...row, version: claimed.revision }, "approve", { fingerprint: certificate.fingerprint }));
    const firstIssue = await client.operation("exchange", firstTls, 201, cpReceipt);
    client.checkReceipt(firstIssue);
    const issued = await client.operation("reissue", firstTls, 201, cpReceipt);
    client.checkReceipt(issued);
    await assert.rejects(client.operation("verify", firstTls, 200, cpReceipt, {}, firstIssue.secret),
      { code: "CP_PAIRING_DENIED" });
    const verify = await client.operation("verify", firstTls, 200, cpReceipt, {}, issued.secret);
    assert.equal(verify.status, "provisioned");
    const active = ok(await change({ ...row, version: verify.revision }, "activate", {}));
    const staged = await client.operation("rotate", firstTls, 201, cpReceipt, { revision: active.version,
      fingerprint: replacement.fingerprint, expiresInDays: 30, overlapMinutes: 15 }, issued.secret);
    client.checkReceipt(staged);
    await assert.rejects(client.operation("verify", firstTls, 200, cpReceipt, {}, staged.secret),
      { code: "CP_PAIRING_DENIED" });
    const rotated = await client.operation("verify", nextTls, 200, cpReceipt, {}, staged.secret);
    client.checkReceipt(rotated, staged.secret);
    assert.equal(rotated.tokenId, staged.tokenId);
    assert.equal((await client.operation("verify", nextTls, 200, cpReceipt, {}, staged.secret)).tokenId, staged.tokenId);
    assert.equal((await client.operation("status", firstTls, 200, cpReceipt, {}, issued.secret)).tokenId, issued.tokenId);
    const revoked = await client.operation("revoke", nextTls, 200, cpStatus, {}, staged.secret);
    assert.equal(revoked.status, "revoked");
    await assert.rejects(client.operation("status", nextTls, 200, cpReceipt, {}, staged.secret), { code: "CP_PAIRING_DENIED" });
  });

  ok(await admin("/pairings", {}, first.member), 403);
  ok(await admin("/pairings", { target: "harness", targetUrl: "https://unverified.example.test" }), 400);
  const discovery = ok(await https("/api/pairing/v1/discovery", { client: harness }));
  assert.equal(discovery.audience, audienceFor("harness", harnessInstance));
  assert.equal(discovery.instanceId, harnessInstance);
  const harnessStart = await open({ scopes: [read, verifyConnection, "customers.list.basic"] });
  const signing = keys();
  const delegated = keys();
  await assert.rejects(call(harnessStart.pairing, signing, "status", harness, {}, undefined, { trust: caOther.certificate }));
  await assert.rejects(call(harnessStart.pairing, signing, "status", rogue));
  ok(await call(harnessStart.pairing, signing, "claim", ds, {}), 401);
  ok(await change(harnessStart.pairing, "approve", { fingerprint: harness.fingerprint }, second.owner), 404);
  const expiredInstance = randomUUID();
  const expired = await open({ instanceId: expiredInstance });
  const expiredPeer = await peer("expired-code", expiredInstance);
  await tenantDb(first.tenant.id, db => db.servicePairing.update({ where: { id: expired.pairing.id }, data: { exchangeDeadline: new Date(0) } }));
  ok(await call(expired.pairing, signing, "claim", expiredPeer, {
    code: expired.enrollment.code, challenge: expired.enrollment.challenge, proofKey: pem(signing.publicKey),
    delegationKey: pem(delegated.publicKey)
  }), 401);
  let paired = await provision(harnessStart, harness, signing, delegated, first.owner);
  const old = paired.credential;
  const accountPath = `/accounts/${old.serviceId}`;
  ok(await admin(accountPath + "/bindings", { subject: "synthetic-operator", membershipId: randomUUID(), verified: true }), 400);
  const membership = await systemPrisma.tenantMembership.findUniqueOrThrow({
    where: { tenantId_userId: { tenantId: first.tenant.id, userId: first.owner.user.id } }
  });
  const account = ok(await admin(accountPath));
  ok(await admin(accountPath + "/bindings", {
    version: account.grantVersion, membershipId: membership.id, subject: "synthetic-operator", verified: true
  }), 201);

  async function business(credential, operation, input, client = harness, key = delegated, grantOverrides = {}) {
    const service = ok(await admin(`/accounts/${credential.serviceId}`));
    const token = (ok(await admin(`/accounts/${credential.serviceId}/tokens`))).items.find(item => item.id === credential.tokenId);
    const descriptor = OPERATIONS[operation] ?? MUTATION_OPERATIONS[operation];
    const body = descriptor.method === "GET" ? undefined : JSON.stringify(input ?? {});
    const now = seconds();
    const grant = { iss: service.issuer, aud: service.audience, sub: "synthetic-operator", tenant: service.tenantId,
      service: service.id, token: token.id, run: randomUUID(), step: randomUUID(), operation, bodyHash: digest(body ?? ""),
      serviceGrantVersion: service.grantVersion, tokenGrantVersion: token.grantVersion, policyVersion: POLICY_VERSION,
      iat: now, nbf: now, exp: now + 30, jti: nonce(), ...grantOverrides };
    return https("/api/service/v1" + descriptor.path, { client, secret: credential.secret, body,
      headers: { "x-cp-delegation": compact(key, "cp-delegation+jwt", grant) } });
  }
  ok(await business(old, read));
  ok(await business(old, "customers.list.basic", {}));
  ok(await business(old, "customers.read.personal", { id: randomUUID() }), 403);
  const draftInput = { operation: "customers.create", args: { lastName: "Synthetic customer" }, idempotencyKey: randomUUID() };
  ok(await business(old, prepare, draftInput), 403);
  ok(await business(old, read, undefined, harness, delegated, { exp: seconds() }), 401);
  const repeatedNonce = nonce();
  ok(await business(old, read, undefined, harness, delegated, { jti: repeatedNonce }));
  ok(await business(old, read, undefined, harness, delegated, { jti: repeatedNonce }), 409);
  ok(await business(old, read, undefined, nextHarness), 401);
  assert.equal(await publicCall("/api/service/v1/capabilities", old.secret, {
    "x-forwarded-proto": "https", "x-forwarded-client-cert": harness.fingerprint
  }), 401);
  assert.equal(await publicCall("/api/identity/v1/membership", old.secret), 404);

  const interrupted = ok(await call(paired.row, signing, "rotate", harness, {
    revision: paired.row.version, expiresInDays: 2, overlapMinutes: 0, fingerprint: nextHarness.fingerprint
  }, old.secret), 201);
  ok(await call(paired.row, signing, "recover", harness, { revision: interrupted.revision }, old.secret));
  ok(await call(paired.row, signing, "verify", nextHarness, {}, interrupted.secret), 401);
  paired.row = ok(await admin("/pairings")).items.find(row => row.id === paired.row.id);
  ok(await business(old, read));

  const expanded = [...paired.row.scopes, prepare, "customers.create"];
  paired.row = ok(await change(paired.row, "grants", { scopes: expanded }));
  ok(await business(old, prepare, draftInput), 403);
  const rotateInput = { revision: paired.row.version, expiresInDays: 2, overlapMinutes: 2,
    fingerprint: nextHarness.fingerprint, scopes: expanded };
  const rotated = ok(await call(paired.row, signing, "rotate", harness, rotateInput, old.secret), 201);
  ok(await business(rotated, read, undefined, nextHarness), 401);
  ok(await call(paired.row, signing, "verify", harness, {}, rotated.secret), 401);
  const verified = ok(await call(paired.row, signing, "verify", nextHarness, {}, rotated.secret));
  assert.equal(verified.tokenId, rotated.tokenId);
  ok(await business(old, read));
  ok(await business(rotated, read, undefined, nextHarness));
  const newDelegation = keys();
  const replacement = ok(await call(paired.row, signing, "rotate", nextHarness, {
    revision: verified.revision, expiresInDays: 2, overlapMinutes: 0,
    fingerprint: nextHarness.fingerprint, delegationKey: pem(newDelegation.publicKey)
  }, rotated.secret), 201);
  ok(await call(paired.row, signing, "verify", nextHarness, {}, replacement.secret));
  ok(await business(replacement, read, undefined, nextHarness, delegated), 401);
  ok(await business(rotated, read, undefined, nextHarness, newDelegation), 401);
  const draft = ok(await business(replacement, prepare, draftInput, nextHarness, newDelegation));
  assert.ok(draft.draft?.id ?? draft.id);
  ok(await business(replacement, "integration.mutation.execute", { id: draft.draft?.id ?? draft.id,
    fingerprint: draft.draft?.fingerprint ?? draft.fingerprint }, nextHarness, newDelegation), 403);

  const dsStart = await open({ target: "design-suite", instanceId: dsInstance, mode: "machine", scopes: [membershipScope], owner: second.owner });
  const dsProvisioned = await provision(dsStart, ds, keys(), null, second.owner);
  const dsSecret = dsProvisioned.credential.secret;
  const membershipRequest = (tenantId, userId, {
    client = ds, secret = dsSecret, jti = nonce(), time = seconds(), headers = {}
  } = {}) => https("/api/identity/v1/membership", { client, secret, body: JSON.stringify({ tenantId, userId }),
    headers: { "x-cp-request-time": String(time), "x-cp-request-nonce": jti, ...headers }
  });
  const expected = { tenantId: second.tenant.id, userId: second.member.user.id, role: "user", active: true, policyVersion: 1 };
  process.env.SERVICE_API_ENABLED = "false";
  assert.deepEqual(ok(await membershipRequest(second.tenant.id, second.member.user.id)), expected);
  process.env.SERVICE_API_ENABLED = "true";
  const oneNonce = nonce();
  assert.deepEqual(ok(await membershipRequest(second.tenant.id, second.member.user.id, { jti: oneNonce })), expected);
  ok(await membershipRequest(second.tenant.id, second.member.user.id, { jti: oneNonce }), 409);
  ok(await membershipRequest(second.tenant.id, second.member.user.id, { time: seconds() - 60 }), 401);
  const dsExpiry = new Date(dsProvisioned.credential.expiresAt);
  await tenantDb(second.tenant.id, db => db.apiToken.update({
    where: { id: dsProvisioned.credential.tokenId }, data: { expiresAt: new Date(0) }
  }));
  ok(await membershipRequest(second.tenant.id, second.member.user.id), 401);
  await tenantDb(second.tenant.id, db => db.apiToken.update({
    where: { id: dsProvisioned.credential.tokenId }, data: { expiresAt: dsExpiry }
  }));
  ok(await membershipRequest(second.tenant.id, second.member.user.id, { client: harness, secret: old.secret }), 401);
  ok(await membershipRequest(second.tenant.id, second.member.user.id, { headers: { "x-user-id": second.member.user.id } }), 401);
  const absent = ok(await membershipRequest(second.tenant.id, first.member.user.id), 404).error.code;
  assert.equal(ok(await membershipRequest(first.tenant.id, first.member.user.id), 404).error.code, absent);
  await systemPrisma.tenantMembership.update({ where: { tenantId_userId: { tenantId: second.tenant.id, userId: second.member.user.id } },
    data: { isActive: false } });
  assert.equal(ok(await membershipRequest(second.tenant.id, second.member.user.id), 404).error.code, absent);
  await systemPrisma.tenantMembership.update({ where: { tenantId_userId: { tenantId: second.tenant.id, userId: second.member.user.id } },
    data: { isActive: true, role: "manager" } });
  assert.equal(ok(await membershipRequest(second.tenant.id, second.member.user.id)).role, "manager");

  const oldAccount = ok(await admin("/accounts", { name: "Legacy fixture", purpose: "Migration", mode: "machine",
    scopes: [read, verifyConnection] }), 201);
  const enabled = ok(await admin(`/accounts/${oldAccount.id}`, { version: oldAccount.grantVersion, active: true }, first.owner, "PATCH"));
  const oldToken = ok(await admin(`/accounts/${oldAccount.id}/tokens`, { version: enabled.grantVersion, name: "Legacy token",
    requestsPerMinute: 60, expiresInDays: 2, scopes: [read, verifyConnection] }), 201);
  const legacyStart = await open({ instanceId: legacyInstance, mode: "machine", legacyTokenId: oldToken.token.id });
  const legacyPaired = await provision(legacyStart, legacy, keys(), null, first.owner);
  assert.equal(legacyPaired.credential.serviceId, oldAccount.id);
  assert.equal(await publicCall("/api/service/v1/capabilities", oldToken.secret), 200);
  ok(await change(legacyPaired.row, "cutover", {}), 409);
  ok(await https("/api/service/v1/connection/verify", { client: legacy, secret: legacyPaired.credential.secret, body: "{}" }));
  ok(await change(legacyPaired.row, "cutover", {}));
  assert.equal(await publicCall("/api/service/v1/capabilities", oldToken.secret), 401);

  const list = ok(await admin("/pairings"));
  const harnessRow = list.items.find(row => row.id === paired.row.id);
  const audit = ok(await admin(`/audit?serviceId=${old.serviceId}`));
  for (const value of [old.secret, rotated.secret, dsSecret, harnessStart.enrollment.code]) {
    assert.equal(JSON.stringify({ list, audit }).includes(value), false);
  }
  ok(await change(harnessRow, "revoke", { status: "lost" }));
  await stop(privateServer);
  privateServer = await tls();
  ok(await business(replacement, read, undefined, nextHarness, newDelegation), 401);
  assert.equal(ok(await membershipRequest(second.tenant.id, second.member.user.id)).role, "manager");
  ok(await change(dsProvisioned.row, "revoke", { status: "revoked" }, second.owner));
  ok(await membershipRequest(second.tenant.id, second.member.user.id), 401);
  assert.equal((await admin("/pairings", undefined, second.owner)).body.items.length, 1);
});
