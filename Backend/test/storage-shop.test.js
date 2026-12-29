import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { changedMaterialShopEntries, materialShopEntries, storageNetPrice } from "../src/modules/inventory/storage-shop.js";

const material = {
    id: randomUUID(),
    name: "Dekorplatte",
    materialNumber: "CAD-42",
    width: 2500,
    height: 1200,
    plateArticleNumber: " PL-001 ",
    edgeArticleNumber: "KA-009",
    supplierId: randomUUID(),
    edgeSupplierId: randomUUID(),
    edgePurchaseLength: 75,
    pricePerSquareMeter: null,
    edgePricePerMeter: 0
};

test("Lagerartikel benötigen Lieferant und Artikelnummer und behalten ihre ID bei Preisänderungen", () => {
    const [plate, edge] = materialShopEntries(material);
    assert.deepEqual([plate.sku, plate.unit, plate.netPrice], ["PL-001", "m²", null]);
    assert.deepEqual([edge.sku, edge.unit, edge.netPrice], ["KA-009", "m", 0]);
    assert.deepEqual(materialShopEntries({ ...material, plateArticleNumber: null }), [edge]);
    assert.deepEqual(materialShopEntries({ ...material, edgeSupplierId: null }), [plate]);
    assert.deepEqual(changedMaterialShopEntries({ ...material, pricePerSquareMeter: 10 }, material), []);
    assert.deepEqual(changedMaterialShopEntries({ ...material, width: 1000 }, material), [plate]);
    const [relabeled] = changedMaterialShopEntries({ ...material, plateArticleNumber: "PL-002" }, material);
    assert.notEqual(relabeled.id, plate.id);
});

test("Lagerpreise werden aus Netto-Stück-, Rollen- und Flächenpreisen berechnet", () => {
    assert.equal(storageNetPrice(material, "plate", { unit: "PCE", netPrice: 75 }), "25.00");
    assert.equal(storageNetPrice(material, "plate", { unit: "m²", netPrice: 12.35 }), "12.35");
    assert.equal(storageNetPrice(material, "edge", { unit: "Rolle", netPrice: 63.75 }), "0.85");
    assert.equal(storageNetPrice(material, "edge", { unit: "lfm", netPrice: 0 }), "0.00");
    assert.throws(() => storageNetPrice(material, "edge", { unit: "m", netPrice: null }), /keinen Nettopreis/);
    assert.throws(() => storageNetPrice(material, "plate", { unit: "Packung", netPrice: 75 }), /umgerechnet/);
    assert.throws(() => storageNetPrice({ ...material, width: 0 }, "plate", { unit: "ST", netPrice: 75 }), /umgerechnet/);
});

const testDatabase = process.env.STORAGE_SHOP_TEST_DATABASE_URL;

test("Material- und Shop-Controller aktualisieren Lagerpreise mandantenbezogen", {
    skip: !testDatabase && "STORAGE_SHOP_TEST_DATABASE_URL fehlt"
}, async () => {
    const url = new URL(testDatabase);
    assert.ok(["localhost", "127.0.0.1"].includes(url.hostname) && url.pathname === "/storage_shop_test");
    process.env.DATABASE_URL = testDatabase;

    const { default: prisma, systemPrisma } = await import("../src/infrastructure/database/prisma.js");
    const { runWithTenant } = await import("../src/infrastructure/database/tenant-context.js");
    const { createMaterial, deleteMaterial, getMaterials, releaseMaterial, updateMaterial } = await import("../src/modules/inventory/storage.controller.js");
    const { fetchArticleCatalog, getArticleCatalog, saveArticleCatalog, saveBrowserArticleCatalogResults } =
        await import("../src/modules/purchasing/article-catalog.controller.js");

    const tenants = [];
    const tenant = async () => {
        const name = `storage-${randomUUID()}`;
        const created = await systemPrisma.tenant.create({ data: { name, slug: name } });
        tenants.push(created.id);
        return created.id;
    };
    const call = (tenantId, controller, body, params = {}, features = ["shop", "work-preparation"]) => {
        const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(data) { this.data = data; } };
        return runWithTenant({ tenantId }, async () => {
            await controller({ body, params, license: { features } }, response);
            return response;
        });
    };
    try {
        const tenantId = await tenant();
        const otherTenantId = await tenant();
        const { plateSupplier, edgeSupplier, plateRecord } = await runWithTenant({ tenantId }, async () => {
            const plateSupplier = await prisma.supplier.create({ data: { name: "Plattenlieferant", procurementType: "datanorm" } });
            const edgeSupplier = await prisma.supplier.create({ data: { name: "Kantenlieferant", procurementType: "av-firefox-extension" } });
            const plateRecord = await prisma.supplierCatalogArticle.create({
                data: { supplierId: plateSupplier.id, sku: "PL-001", normalizedSku: "pl001", name: "Dekorplatte", unit: "ST", netPrice: 75 }
            });
            return { plateSupplier, edgeSupplier, plateRecord };
        });
        const foreignSupplier = await runWithTenant({ tenantId: otherTenantId }, () =>
            prisma.supplier.create({ data: { name: "Fremder Lieferant" } }));
        const payload = {
            name: material.name, materialNumber: material.materialNumber, width: material.width, height: material.height,
            plateArticleNumber: material.plateArticleNumber, edgeArticleNumber: material.edgeArticleNumber,
            supplierId: plateSupplier.id, edgeSupplierId: edgeSupplier.id, edgePricePerMeter: 1
        };
        assert.equal((await call(tenantId, createMaterial, { ...payload, supplierId: foreignSupplier.id })).statusCode, 400);

        const create = await call(tenantId, createMaterial, payload);
        assert.equal(create.statusCode, 201);
        const { id, plateArticleNumber, pricePerSquareMeter, edgePricePerMeter } = create.data.material;
        assert.equal(plateArticleNumber, "PL-001");
        assert.equal(Number(pricePerSquareMeter), 25);
        assert.equal(Number(edgePricePerMeter), 1);

        const { storageEntries } = (await call(tenantId, getArticleCatalog)).data;
        const plate = storageEntries.find(entry => entry.kind === "plate");
        const edge = storageEntries.find(entry => entry.kind === "edge");
        assert.equal(storageEntries.length, 2);
        assert.deepEqual((await call(otherTenantId, getArticleCatalog)).data.storageEntries, []);
        assert.deepEqual((await call(tenantId, getArticleCatalog, {}, {}, ["shop"])).data.storageEntries, []);
        const saved = await call(tenantId, saveArticleCatalog, { entries: [] });
        assert.deepEqual(saved.data.storageEntries, storageEntries);

        await runWithTenant({ tenantId }, () => prisma.supplierCatalogArticle.update({
            where: { id: plateRecord.id },
            data: { netPrice: 90 }
        }));
        const fetched = await call(tenantId, fetchArticleCatalog, { entryIds: [plate.id, edge.id] });
        assert.equal(fetched.data.updated, 1);
        assert.equal(fetched.data.browserExtensionEntries, 1);

        const browserResult = {
            entryId: edge.id, supplierId: edge.supplierId, sku: edge.sku, ok: true,
            data: { name: "Kante", unit: "Rolle", netPrice: 120 }
        };
        assert.equal((await call(otherTenantId, saveBrowserArticleCatalogResults, { results: [browserResult] })).data.failed, 1);
        assert.equal((await call(tenantId, saveBrowserArticleCatalogResults, { results: [browserResult] })).data.updated, 1);
        const persisted = await runWithTenant({ tenantId }, () => prisma.material.findFirst({ where: { id } }));
        assert.equal(Number(persisted.pricePerSquareMeter), 30);
        assert.equal(Number(persisted.edgePricePerMeter), 1.6);
        assert.equal(await runWithTenant({ tenantId }, () => prisma.shopArticle.count()), 0);

        await call(tenantId, updateMaterial, { edgeArticleNumber: null }, { id });
        assert.equal((await call(tenantId, saveBrowserArticleCatalogResults, { results: [browserResult] })).data.failed, 1);
        assert.deepEqual((await call(tenantId, getArticleCatalog)).data.storageEntries.map(entry => entry.id), [plate.id]);

        const newPlatePayload = {
            kind: "plate", name: "Korpusplatte", materialNumber: "P01", width: 2500, height: 1200,
            plateArticleNumber: "PL-001", supplierId: plateSupplier.id,
            edge: {
                materialNumber: "P01-K", name: "Korpuskante", edgeArticleNumber: "KA-42", edgePurchaseLength: 50,
                edgePricePerMeter: 0.8, edgeSupplierId: edgeSupplier.id
            }
        };
        assert.equal((await call(tenantId, createMaterial, { kind: "edge", name: "Kante ohne Nummer" })).statusCode, 400);
        const createdTogether = await call(tenantId, createMaterial, newPlatePayload);
        assert.equal(createdTogether.statusCode, 201);
        const { material: linkedPlate, linkedEdge } = createdTogether.data;
        assert.equal(linkedPlate.edgeMaterialId, linkedEdge.id);
        assert.equal(linkedEdge.kind, "edge");
        assert.equal(linkedEdge.width, 0);
        const duplicateEdge = await call(tenantId, createMaterial, { ...newPlatePayload.edge, kind: "edge", materialNumber: "p01-k" });
        assert.equal(duplicateEdge.statusCode, 409);

        const linkedEntries = (await call(tenantId, getArticleCatalog)).data.storageEntries.filter(entry => entry.sku === "KA-42");
        assert.deepEqual(linkedEntries.map(entry => entry.materialId), [linkedEdge.id]);
        await call(tenantId, updateMaterial, { edgePricePerMeter: 1.2 }, { id: linkedEdge.id });
        const catalog = (await call(tenantId, getMaterials)).data.materials;
        assert.equal(Number(catalog.find(item => item.id === linkedPlate.id).edgePricePerMeter), 1.2);

        assert.equal((await call(tenantId, releaseMaterial, { quantity: 0.5 }, { id: linkedEdge.id })).statusCode, 400);
        assert.equal((await call(otherTenantId, releaseMaterial, { quantity: 2 }, { id: linkedEdge.id })).statusCode, 404);
        assert.equal((await call(tenantId, releaseMaterial, { quantity: 2 }, { id: linkedEdge.id })).statusCode, 201);
        assert.equal((await call(tenantId, releaseMaterial, { quantity: 3 }, { id: linkedPlate.id })).statusCode, 201);
        const purchases = await runWithTenant({ tenantId }, () => prisma.nonProjectPurchase.findMany({ orderBy: { unit: "asc" } }));
        assert.deepEqual(purchases.map(item => [item.status, item.unit, Number(item.quantity), Number(item.netPrice), item.supplierId]), [
            ["released", "Rolle", 2, 60, edgeSupplier.id],
            ["released", "Stk.", 3, 90, plateSupplier.id]
        ]);
        assert.equal(await runWithTenant({ tenantId }, () => prisma.material.findFirst({ where: { id: linkedEdge.id } })).then(item => item.quantity), null);

        assert.equal((await call(tenantId, deleteMaterial, null, { id: "ungültig" })).statusCode, 400);
        assert.equal((await call(otherTenantId, deleteMaterial, null, { id: linkedEdge.id })).statusCode, 404);
        const secondPlate = await runWithTenant({ tenantId }, () => prisma.material.create({
            data: {
                name: "Zweite Platte", width: 2800, height: 2070, edgeMaterialId: linkedEdge.id,
                edgeArticleNumber: "Alt-KA-42", edgePricePerMeter: 0.8, edgeSupplierId: edgeSupplier.id,
                edgePurchaseLength: 50
            }
        }));
        const deletedPlate = await call(tenantId, deleteMaterial, null, { id: linkedPlate.id });
        assert.equal(deletedPlate.statusCode, 200);
        assert.deepEqual(deletedPlate.data.updatedPlates, []);
        const deletedEdge = await call(tenantId, deleteMaterial, null, { id: linkedEdge.id });
        assert.equal(deletedEdge.statusCode, 200);
        assert.deepEqual(deletedEdge.data.updatedPlates.map(item => item.id), [secondPlate.id]);
        const remaining = (await call(tenantId, getMaterials)).data.materials;
        assert.equal(remaining.some(item => item.id === linkedEdge.id || item.id === linkedPlate.id), false);
        const unlinked = remaining.find(item => item.id === secondPlate.id);
        assert.equal(unlinked.edgeMaterialId, null);
        assert.equal(unlinked.edgeArticleNumber, null);
        assert.equal(unlinked.edgePricePerMeter, null);
        assert.equal(unlinked.edgeSupplierId, null);
        assert.equal(unlinked.edgePurchaseLength, 75);
        assert.equal(await runWithTenant({ tenantId }, () => prisma.nonProjectPurchase.count()), purchases.length);
        assert.equal((await call(tenantId, deleteMaterial, null, { id: linkedEdge.id })).statusCode, 404);

    } finally {
        for (const tenantId of tenants) {
            await runWithTenant({ tenantId }, async () => {
                await prisma.nonProjectPurchase.deleteMany();
                await prisma.material.deleteMany();
                await prisma.supplier.deleteMany();
            });
            await systemPrisma.tenant.delete({ where: { id: tenantId } });
        }
        await systemPrisma.$disconnect();
    }
});
