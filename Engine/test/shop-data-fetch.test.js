import assert from "node:assert/strict";
import test from "node:test";

import {
    groupCatalogEntriesBySupplier,
    runShopDataFetch
} from "../src/procurement/shop-data-fetch.js";
import { buildEdgeItems, normalizeShopSettings } from "../src/procurement/procurement.js";

const suppliers = [
    { id: "wuerth", name: "Würth", procurementType: "datanorm" },
    { id: "haefele", name: "Häfele", procurementType: "av-firefox-extension" }
];

test("Katalogeinträge werden nach Lieferant und numerischer Artikelnummer gruppiert", () => {
    const groups = groupCatalogEntriesBySupplier([
        { id: "3", sku: "20", supplierId: "wuerth" },
        { id: "1", sku: "100", supplierId: "haefele" },
        { id: "2", sku: "3", supplierId: "wuerth" }
    ], suppliers);

    assert.deepEqual(groups.map(group => group.supplier.name), ["Häfele", "Würth"]);
    assert.deepEqual(groups[1].entries.map(entry => entry.sku), ["3", "20"]);
});

test("der Script-Block isoliert fehlende Plugins und behält die Sortierung", async () => {
    const calls = [];
    const result = await runShopDataFetch({
        entries: [
            { id: "2", sku: "20", supplierId: "wuerth" },
            { id: "3", sku: "1", supplierId: "wuerth" },
            { id: "1", sku: "10", supplierId: "haefele" }
        ],
        suppliers,
        plugins: {
            datanorm: {
                fetchArticles: async ({ entries }) => {
                    calls.push(entries.map(entry => entry.sku));
                    return entries.map(entry => ({ entryId: entry.id, ok: true, data: { name: entry.sku } }));
                }
            }
        }
    });

    assert.deepEqual(calls, [["1", "20"]]);
    assert.equal(result.results.filter(item => item.ok).length, 2);
    assert.match(result.results.find(item => item.entryId === "1").error, /kein Plugin/i);
});

test("Shop-Einstellungen bewahren die konfigurierten Herstellerwebsites", () => {
    const normalized = normalizeShopSettings({
        manufacturerWebsites: [{ id: "website-1", name: "Häfele", baseUrl: "https://www.haefele.de" }]
    });

    assert.deepEqual(normalized.manufacturerWebsites, [
        { id: "website-1", name: "Häfele", baseUrl: "https://www.haefele.de" }
    ]);
});


test("Kantenbedarf nutzt den eigenen Kantenartikel auch bei einer alten Plattenreferenz", async () => {
    const { buildEdgeItems } = await import("../src/procurement/procurement.js");
    const storage = [
        { id: "board", kind: "plate", materialNumber: "P01", edgeMaterialId: "edge", edgeArticleNumber: "OLD" },
        {
            id: "edge", kind: "edge", materialNumber: "P01-K", name: "Eiche",
            edgeArticleNumber: "KA-42", edgePricePerMeter: 1.2, edgePurchaseLength: 50, edgeSupplierId: "edge-supplier"
        }
    ];
    const items = buildEdgeItems([{ plates: [{ width: 1000, height: 1000, EdgeT: "board", EdgeB: "P01-K" }] }], storage, {
        edgeWastePercentage: 0,
        suppliers: [{ id: "edge-supplier", name: "Kantenlieferant" }]
    });
    assert.equal(items.length, 1);
    assert.equal(items[0].sku, "KA-42");
    assert.equal(items[0].quantity, 2);
    assert.equal(items[0].purchaseLength, 50);
    assert.equal(items[0].supplierId, "edge-supplier");
});
