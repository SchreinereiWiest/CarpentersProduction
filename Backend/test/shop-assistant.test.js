import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { shopDomain, shopWebUrl, supplierMatchesUrl } from "../src/modules/purchasing/shop-web-url.js";

test("Shopquellen bleiben an HTTPS-Hostgrenzen und speichern keine Zugangsdaten", () => {
    const supplier = { shopUrl: "https://shop.vendor.example/start", shopDomains: ["CAD.vendor.example"] };
    assert.ok(supplierMatchesUrl(supplier, shopWebUrl("https://cdn.shop.vendor.example/beschlag")));
    assert.ok(supplierMatchesUrl(supplier, shopWebUrl("https://cad.vendor.example/teil.step")));
    assert.ok(!supplierMatchesUrl(supplier, shopWebUrl("https://shop.vendor.example.attacker.example/")));
    for (const url of ["https://127.0.0.1", "https://[::1]", "https://localhost", "https://intranet.local",
        "https://user:password@shop.vendor.example", "https://shop.vendor.example:9000", "javascript:alert(1)"]) {
        assert.equal(shopWebUrl(url), null);
    }
    assert.equal(shopDomain("https://cad.vendor.example/start"), null);
    assert.equal(shopWebUrl("https://shop.vendor.example/a?session=ignored#details", { stripQuery: true }).href,
        "https://shop.vendor.example/a");
});

const testDatabase = process.env.SHOP_ASSISTANT_TEST_DATABASE_URL;

test("Assistent prüft Identität, Teilupdates, Zeitrevision, Dateityp und Mandant", {
    skip: !testDatabase && "SHOP_ASSISTANT_TEST_DATABASE_URL fehlt"
}, async () => {
    const url = new URL(testDatabase);
    assert.ok(["localhost", "127.0.0.1"].includes(url.hostname) && url.pathname === "/shop_assistant_test");
    process.env.DATABASE_URL = testDatabase;
    process.env.S3_BUCKET = "shop-assistant-test";
    const { default: prisma, systemPrisma } = await import("../src/infrastructure/database/prisma.js");
    const { runWithTenant } = await import("../src/infrastructure/database/tenant-context.js");
    const { applyAssistantArticle, previewAssistantArticle, searchAssistantArticles } = await import("../src/modules/purchasing/shop-assistant.controller.js");
    const { addShopAttachment, listShopAttachments } = await import("../src/modules/purchasing/shop-attachments.js");
    const { s3Upload } = await import("../src/infrastructure/storage/s3.js");
    const put = s3Upload.send;
    const uploads = [];
    s3Upload.send = async command => { uploads.push(command.input); return {}; };
    const newTenant = async () => {
        const name = `shop-test-${randomUUID()}`;
        return systemPrisma.tenant.create({ data: { name, slug: name } });
    };
    try {
        const tenant = await newTenant();
        const externalTenant = await newTenant();
        const login = `shop-test-${randomUUID()}`;
        const user = await systemPrisma.user.create({ data: { login, email: `${login}@example.test`, passwordHash: "fixture" } });
        await systemPrisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role: "manager" } });
        const scope = `${tenant.id}:${user.id}`;
        const inTenant = callback => runWithTenant({ tenantId: tenant.id }, callback);
        const supplier = await inTenant(() => prisma.supplier.create({
            data: { name: "Lieferant", shopUrl: "https://shop.vendor.example", procurementType: "datanorm" }
        }));
        async function call(handler, options = {}, targetTenant = tenant) {
            const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(data) { this.data = data; return this; } };
            await runWithTenant({ tenantId: targetTenant.id }, () =>
                handler({ tenant: targetTenant, user, params: {}, body: {}, ...options }, response));
            return response;
        }
        const payload = {
            scope, supplierId: supplier.id, sku: "0010-15", extractor: "generic",
            sourceUrl: "https://shop.vendor.example/produkt?session=secret", submissionId: randomUUID()
        };
        const marked = await call(applyAssistantArticle, { body: { ...payload, intent: "catalog", patch: { name: "Muster" } } });
        assert.equal(marked.data.status, "catalog", JSON.stringify(marked.data));
        assert.equal(await inTenant(() => prisma.shopArticle.count()), 0);
        const create = { ...payload, submissionId: randomUUID(), intent: "shop",
            patch: { name: "Eigener Name", description: "Eigener Text", category: "Eigene Kategorie", unit: "m²", netPrice: 55.8 } };
        const created = await call(applyAssistantArticle, { body: create });
        assert.equal(created.data.status, "created", JSON.stringify(created.data));
        assert.equal(created.data.catalogId, marked.data.catalogId);
        assert.deepEqual((await call(applyAssistantArticle, { body: create })).data, created.data);
        assert.equal((await call(applyAssistantArticle, { body: { ...create, sku: "001015", submissionId: randomUUID() } })).statusCode, 409);
        const articleId = created.data.articleId;
        const preview = await call(previewAssistantArticle, { body: { ...payload, sku: "001015" } });
        assert.equal(preview.data.items[0].id, articleId);
        assert.equal(preview.data.items[0].sourceUrl, "https://shop.vendor.example/produkt");
        const update = { ...payload, articleId, revision: preview.data.items[0].revision,
            intent: "shop", submissionId: randomUUID(), patch: { netPrice: 52.15 } };
        assert.equal((await call(applyAssistantArticle, { body: update })).data.status, "updated");
        assert.equal((await call(applyAssistantArticle, { body: { ...update, submissionId: randomUUID() } })).statusCode, 409);
        const after = await call(searchAssistantArticles, { query: { scope, q: "Eigener" } });
        assert.deepEqual(after.data.items.map(item => [item.name, item.description, item.category, item.netPrice]),
            [["Eigener Name", "Eigener Text", "Eigene Kategorie", 52.15]]);
        assert.equal((await call(searchAssistantArticles, { query: { scope } }, externalTenant)).statusCode, 409);

        const params = { id: articleId };
        const invalid = await call(addShopAttachment, { params, body: { scope }, file: {
            originalname: "test.pdf", mimetype: "application/pdf", buffer: Buffer.from("<html>Login</html>"), size: 18
        } });
        assert.equal(invalid.statusCode, 415);
        assert.equal(uploads.length, 0);
        const fixture = (name, mimetype, content) => {
            const buffer = Buffer.from(content, "latin1");
            return { originalname: name, mimetype, buffer, size: buffer.length };
        };
        const files = [
            fixture("produkt.jpg", "image/jpeg", "\xff\xd8\xffSample"),
            fixture("datenblatt.pdf", "application/pdf", "%PDF-1.6\n%%EOF"),
            fixture("beschlag.step", "application/octet-stream", "ISO-10303-21;\nHEADER;\nENDSEC;")
        ];
        for (const [index, file] of files.entries()) {
            const body = { scope, cover: String(index === 0), sourceUrl: "https://shop.vendor.example/download" };
            const stored = await call(addShopAttachment, { params, body, file });
            assert.equal(stored.statusCode, 200, JSON.stringify(stored.data));
            const duplicate = await call(addShopAttachment, { params, body, file });
            assert.equal(duplicate.data.id, stored.data.fileEntry.attachment.id);
        }
        const media = await call(listShopAttachments, { params });
        assert.deepEqual(media.data.map(item => item.type), ["image", "pdf", "cad"]);
        assert.equal(uploads.length, 3);
        assert.equal((await inTenant(() => prisma.shopArticle.findUnique({ where: { id: articleId } }))).imageFileId, media.data[0].fileId);
        assert.equal((await call(listShopAttachments, { params }, externalTenant)).statusCode, 404);
    } finally {
        s3Upload.send = put;
        await systemPrisma.$disconnect();
    }
});
