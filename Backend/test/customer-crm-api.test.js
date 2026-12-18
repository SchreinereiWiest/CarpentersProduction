import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";

const testUrl = process.env.CRM_TEST_DATABASE_URL;

test("CRM API speichert Kontaktdaten und ordnet dauerhafte Datei-Uploads mandantengetrennt zu", {
  skip: !testUrl && "CRM_TEST_DATABASE_URL für die migrierte, isolierte Datenbank fehlt"
}, async t => {
  const database = new URL(testUrl);
  assert.ok(["localhost", "127.0.0.1"].includes(database.hostname) && database.pathname === "/carpenters_crm");
  process.env.DATABASE_URL = testUrl;
  process.env.JWT_ACCESS_SECRET = "crm-api-tests";
  process.env.LICENSE_PROVIDER = "database";
  process.env.TENANT_SECRET_ENCRYPTION_KEY = "11".repeat(32);
  process.env.S3_BUCKET = "crm-tests";
  process.env.S3_ENDPOINT = "http://127.0.0.1:29999";
  process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT;
  process.env.S3_ACCESS_KEY = "test-key";
  process.env.S3_SECRET_KEY = "test-secret";

  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.LICENSE_PUBLIC_KEY = publicKey.export({ type: "spki", format: "pem" });

  const [
    { default: express }, { default: cookieParser }, { default: jwt },
    { default: prisma, systemPrisma }, { runWithTenant }, { default: customerRoutes },
    { default: paperlessRoutes }, { default: fileRoutes }, { setTenantSecret }, { s3Upload },
    { processCustomerPaperlessUploads }
  ] = await Promise.all([
    import("express"), import("cookie-parser"), import("jsonwebtoken"),
    import("../src/infrastructure/database/prisma.js"), import("../src/infrastructure/database/tenant-context.js"),
    import("../src/modules/customers/customer.routes.js"), import("../src/modules/paperless/paperless.routes.js"),
    import("../src/modules/files/file.routes.js"), import("../src/modules/secrets/tenant-secrets.service.js"),
    import("../src/infrastructure/storage/s3.js"), import("../src/modules/paperless/paperless-customer-upload.service.js")
  ]);

  const app = express();
  app.use(express.json(), cookieParser());
  app.use("/customers", customerRoutes);
  app.use("/files", fileRoutes);
  app.use("/paperless", paperlessRoutes);
  app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await systemPrisma.$disconnect();
  });
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;

  async function makeTenant(features) {
    const name = `CRM ${randomUUID()}`;
    const tenant = await systemPrisma.tenant.create({ data: { name, slug: randomUUID() } });
    const claims = { licenseId: randomUUID(), companyName: name, tenantId: tenant.id, plan: "test", features };
    await systemPrisma.tenantLicense.create({ data: { ...claims, certificate: jwt.sign(claims, privateKey, { algorithm: "RS256" }) } });
    return tenant;
  }

  async function makeSession(tenant, role) {
    const id = randomUUID();
    const user = await systemPrisma.user.create({ data: { id, login: id, email: `${id}@crm.test`, passwordHash: "fixture" } });
    await systemPrisma.tenantMembership.create({ data: { userId: id, tenantId: tenant.id, role } });
    return {
      actor: user,
      cookie: `token=${jwt.sign({ id, tenantId: tenant.id, authVersion: user.authVersion }, process.env.JWT_ACCESS_SECRET)}`,
      inTenant: operation => runWithTenant({ tenantId: tenant.id, userId: user.id }, operation)
    };
  }

  const tenant = await makeTenant(["crm", "business-management"]);
  const admin = await makeSession(tenant, "admin");
  const user = await makeSession(tenant, "user");
  const foreign = await makeSession(await makeTenant(["crm"]), "manager");

  async function request(path, { body, session = admin } = {}) {
    const multipart = body instanceof FormData;
    const response = await fetch(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { cookie: session.cookie, ...(multipart ? {} : { "content-type": "application/json" }) },
      body: body === undefined || multipart ? body : JSON.stringify(body)
    });
    return { status: response.status, data: await response.json() };
  }

  const created = await request("/customers/new", { body: {
    firstName: " ", lastName: " Müller ", name2: " Büro Süd ", academicTitle: "Dr.", salutation: "frau",
    street: "Poststraße", postalCode: "12345", city: "Ulm"
  } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const customer = created.data;
  const addressId = customer.addresses[0].id;

  const other = await admin.inTenant(() => prisma.customer.create({ data: {
    companyName: "Altbestand",
    addresses: { create: { tenantId: tenant.id, street: "Fremde Straße" } }
  }, include: { addresses: true } }));
  const foreignCustomer = await foreign.inTenant(() => prisma.customer.create({ data: { lastName: "Fremd" } }));
  const project = await admin.inTenant(() => prisma.project.create({ data: { customerId: customer.id, title: "Werkstatt" } }));
  const otherProject = await admin.inTenant(() => prisma.project.create({ data: { customerId: other.id, title: "Fremdes Projekt" } }));

  await t.test("Namensregeln, Postadresse, Einwilligung und bestehende Clients", async () => {
    assert.equal(customer.firstName, null);
    assert.equal(customer.lastName, "Müller");
    assert.equal(customer.name2, "Büro Süd");
    assert.equal(customer.preferredPostalAddressId, addressId);
    assert.equal(customer.newsletterOptIn, false);
    assert.equal((await request("/customers/new", { body: { companyName: "Firma", lastName: " " } })).status, 400);
    assert.equal((await request(`/customers/update/${other.id}`, { body: { lastName: null, notes: "Altbestand" } })).status, 200);

    const otherAddress = other.addresses[0].id;
    const updatePath = `/customers/update/${customer.id}`;
    assert.equal((await request(updatePath, { body: { preferredPostalAddressId: otherAddress } })).status, 400);
    assert.equal((await request(updatePath, { body: { addressId: otherAddress, street: "Falsch" } })).status, 400);
    assert.equal((await request(updatePath, { body: {}, session: foreign })).status, 404);

    const optedIn = await request(updatePath, { body: { newsletterOptIn: true } });
    assert.ok(optedIn.data.newsletterOptInAt);
    const oldClient = await request(updatePath, { body: { addressId, street: "Poststraße 2" } });
    assert.equal(oldClient.data.newsletterOptInAt, optedIn.data.newsletterOptInAt);
    assert.equal(oldClient.data.preferredPostalAddressId, addressId);
    assert.equal(oldClient.data.name2, "Büro Süd");
    const optedOut = await request(updatePath, { body: { newsletterOptIn: false } });
    assert.equal(optedOut.data.newsletterOptInAt, null);
    await admin.inTenant(() => prisma.customerAddress.update({ where: { id: addressId }, data: { deletedAt: new Date() } }));
    const loaded = await request(`/customers/get/${customer.id}`);
    assert.equal(loaded.data.customer.preferredPostalAddressId, null);
    assert.deepEqual(loaded.data.customer.addresses, []);
    assert.equal((await request(updatePath, { body: { preferredPostalAddressId: addressId } })).status, 400);
  });

  await t.test("Carpenters speichert PDF und andere Dateiformate mit geprüftem Kundenkontext", async () => {
    const storage = t.mock.method(s3Upload, "send", async () => ({}));
    const upload = (target, file, projectId, requestId = randomUUID()) => {
      const body = new FormData();
      body.append("entity", "customer");
      body.append("entityId", target);
      body.append("requestId", requestId);
      if (projectId) body.append("projectId", projectId);
      body.append("file", file);
      return request("/files/upload?entity=customer", { body });
    };
    const pdf = new File(["%PDF-1.7"], "Auftrag.pdf", { type: "application/pdf" });
    const csv = new File(["a,b"], "Tabelle.csv", { type: "text/csv" });
    assert.equal((await upload(foreignCustomer.id, pdf)).status, 404);
    assert.equal((await upload(customer.id, pdf, otherProject.id)).status, 400);
    for (const file of [pdf, csv]) {
      const requestId = randomUUID();
      const result = await upload(customer.id, file, null, requestId);
      assert.equal(result.status, 200, JSON.stringify(result.data));
      const repeated = await upload(customer.id, file, null, requestId);
      assert.equal(repeated.data.fileEntry.id, result.data.fileEntry.id);
      assert.equal(result.data.fileEntry.customerId, customer.id);
      assert.equal(result.data.fileEntry.projectId, null);
      assert.ok(result.data.objectKey.startsWith(`tenants/${tenant.id}/customers/${customer.id}/`));
    }
    assert.equal(storage.mock.callCount(), 2);
    const snapshots = await request(`/customers/crm/${customer.id}`);
    assert.deepEqual(new Set(snapshots.data.customer.files.map(file => file.mimeType)), new Set(["application/pdf", "text/csv"]));
  });

  await t.test("Paperless prüft Rechte, verarbeitet PDF und JPEG und setzt eine wartende Zuordnung idempotent fort", async () => {
    const paperless = "http://paperless.crm.test";
    const configuration = await admin.inTenant(async () => {
      await setTenantSecret("paperless.api-token", "fixture-token");
      return prisma.paperlessConfiguration.create({ data: { baseUrl: paperless, enabled: true } });
    });
    let upstreamPosts = 0;
    let mode = "processing";
    let taskId = randomUUID();
    let remoteId = 51;
    const fetchHttp = globalThis.fetch;
    t.mock.method(globalThis, "fetch", async (url, options) => {
      const address = new URL(url);
      if (address.origin !== paperless) return fetchHttp(url, options);
      if (address.pathname === "/api/documents/post_document/") {
        upstreamPosts += 1;
        if (mode === "interrupted") throw new Error("Verbindung unterbrochen");
        return Response.json(taskId);
      }
      if (address.pathname === "/api/tasks/") {
        return Response.json([{ task_id: taskId, status: mode === "processing" ? "STARTED" : "SUCCESS", related_document: remoteId }]);
      }
      if (address.pathname === `/api/documents/${remoteId}/`) {
        return Response.json({ id: remoteId, title: "Dokument", original_file_name: "Zeichnung.pdf" });
      }
      return Response.json({ results: [] });
    });
    const upload = (file, { id = customer.id, session, projectId, requestId = randomUUID() } = {}) => {
      const body = new FormData();
      body.append("document", file);
      body.append("requestId", requestId);
      if (projectId) body.append("projectId", projectId);
      return request(`/paperless/upload?customerId=${id}`, { body, session });
    };
    const pdf = new File(["%PDF-1.7"], "Beleg.pdf", { type: "application/pdf" });
    const jpeg = new File([Uint8Array.of(0xff, 0xd8, 0xff, 0x00)], "Bild.jpg", { type: "image/jpeg" });
    const statusPath = `/paperless/customer-uploads/${customer.id}`;

    assert.equal((await request("/paperless/customer-uploads/availability")).status, 200);
    assert.equal((await upload(pdf, { session: user })).status, 403);
    assert.equal((await upload(pdf, { id: foreignCustomer.id })).status, 404);
    assert.equal((await upload(pdf, { id: foreignCustomer.id, session: foreign })).status, 403);
    assert.equal((await upload(pdf, { projectId: otherProject.id })).status, 400);
    assert.equal((await upload(new File(["JPEG"], "ungültig.jpg", { type: "image/jpeg" }))).status, 415);
    assert.equal(upstreamPosts, 0);

    const [first, repeated] = await Promise.all([upload(pdf, { projectId: project.id }), upload(pdf, { projectId: project.id })]);
    assert.equal(first.status, 202, JSON.stringify(first.data));
    assert.equal(first.data.upload.id, repeated.data.upload.id);
    assert.equal(upstreamPosts, 1);
    const pending = (await request(statusPath)).data.uploads.find(item => item.id === first.data.upload.id);
    assert.equal(pending.status, "processing");
    assert.equal(pending.documentId, null);

    const existing = await admin.inTenant(() => prisma.paperlessDocument.create({ data: {
      remoteDocumentId: remoteId, configurationId: configuration.id, title: "Schon zugeordnet", status: "linked", customerId: other.id
    } }));
    mode = "imported";
    await admin.inTenant(async () => {
      await prisma.paperlessCustomerUpload.update({ where: { id: pending.id }, data: { nextAttemptAt: new Date(0) } });
      await processCustomerPaperlessUploads();
    });
    const incomplete = (await request(statusPath)).data.uploads.find(item => item.id === pending.id);
    assert.equal(incomplete.status, "assignment_pending");
    assert.ok(incomplete.error);
    await admin.inTenant(() => prisma.paperlessDocument.update({
      where: { id: existing.id }, data: { status: "inbox", customerId: null }
    }));

    const retryPath = `${statusPath}/${pending.id}/retry`;
    assert.equal((await request(retryPath, { body: {} })).data.upload.status, "linked");
    assert.equal((await request(retryPath, { body: {} })).data.upload.status, "linked");
    const linked = await admin.inTenant(() => prisma.paperlessDocument.findUnique({ where: { id: existing.id } }));
    assert.equal(linked.customerId, customer.id);
    assert.equal(linked.projectId, project.id);
    assert.equal(upstreamPosts, 1);

    taskId = randomUUID();
    remoteId += 1;
    const immediate = await upload(jpeg);
    assert.equal(immediate.status, 201, JSON.stringify(immediate.data));
    assert.equal(immediate.data.upload.status, "linked");

    mode = "interrupted";
    const distinctFile = new File(["%PDF-1.7\nother"], "Weiterer Beleg.pdf", { type: "application/pdf" });
    const interrupted = await upload(distinctFile);
    assert.equal(interrupted.data.upload.status, "submission_unknown");
    assert.equal((await upload(distinctFile)).data.upload.id, interrupted.data.upload.id);
    assert.equal(upstreamPosts, 3);
  });
});
