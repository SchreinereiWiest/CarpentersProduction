import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const scripts = await Promise.all(["background.js", "assistant.js"].map(file =>
    readFile(new URL(`../${file}`, import.meta.url), "utf8")));

test("Konfigurierte Domains, lokale Entwürfe und getrennte Carpenters-Sitzungen", async () => {
    const storage = {};
    let activeTab;
    let receive;
    const cp = { id: 1, url: "http://av.localhost/Purchasing?tab=shop" };
    const cpSender = { tab: cp, url: "http://av.localhost/Dashboard", frameId: 0 };
    const tenantA = `${crypto.randomUUID()}:${crypto.randomUUID()}`;
    const tenantB = `${crypto.randomUUID()}:${crypto.randomUUID()}`;
    const event = { addListener() {} };
    const browser = {
        storage: { local: {
            async get(keys) { return Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(key => [key, structuredClone(storage[key])])); },
            async set(values) { Object.assign(storage, structuredClone(values)); }
        } },
        runtime: { onMessage: { addListener(callback) { receive = callback; } }, async sendMessage() {} },
        tabs: {
            async query() { return [activeTab]; },
            async get(id) { return id === 1 ? cp : activeTab; },
            onUpdated: event, onActivated: event, onRemoved: event
        },
        action: { onClicked: event }
    };
    const start = () => {
        const scope = vm.createContext({ browser, crypto, URL, console, setTimeout, clearTimeout });
        for (const script of scripts) vm.runInContext(script, scope);
    };
    const shops = [
        { supplierId: "1", supplierName: "Datanorm", procurementType: "datanorm", shopUrl: "https://shop.vendor.example", shopDomains: ["cad.vendor.example"] },
        { supplierId: "2", supplierName: "Manuell", shopUrl: "https://manual.vendor.example", shopDomains: ["shared.vendor.example"] },
        { supplierId: "3", supplierName: "Ohne Website", shopDomains: ["shared.vendor.example"] }
    ];
    const configure = (scope, sender = cpSender) => receive({ type: "CONFIGURE_SHOPS", scope, shops, canEdit: true }, sender);
    const read = () => receive({ type: "ASSISTANT_STATE" }, {});
    const visit = url => { activeTab = { id: 2, url }; };
    visit("https://cad.vendor.example/part");
    start();
    await configure(tenantA);
    const first = await read();
    assert.equal(first.connected, true);
    assert.equal(first.appOrigin, "http://av.localhost");
    assert.equal(first.context.shop.supplierId, "1");
    assert.equal(first.context.mode, "generic");
    await configure(tenantB, { ...cpSender, url: "https://cp.company.example/Purchasing" });
    assert.equal((await read()).scopeKey, first.scopeKey);
    await configure(tenantB, { ...cpSender, frameId: 2 });
    assert.equal((await read()).scopeKey, first.scopeKey);
    visit("https://shop.vendor.example.attacker.example/");
    assert.equal((await read()).context.shop, null);
    visit("https://shared.vendor.example/");
    assert.equal((await read()).context.ambiguous, true);
    assert.equal((await read()).context.mode, "manual");

    const scopeKey = first.scopeKey;
    const draft = await receive({ type: "ASSISTANT_NEW", scopeKey }, {});
    assert.equal(draft.supplierId, "");
    await receive({ type: "ASSISTANT_SAVE", scopeKey, id: draft.id, update: {
        supplierId: "3", values: { name: "Manueller Artikel", sku: "00010" }, intent: "catalog",
        patchFields: ["name"], ready: true
    } }, {});
    assert.equal((await read()).drafts[0].status, "ready");
    start();
    await configure(tenantB);
    assert.equal((await read()).drafts.length, 0);
    await assert.rejects(() => receive({ type: "ASSISTANT_TRANSFER", scopeKey, ids: [draft.id] }, {}), /Sitzung hat gewechselt/);
    await configure(tenantA);
    assert.equal((await read()).drafts[0].values.sku, "00010");
    assert.equal(await receive({ type: "ASSISTANT_STATE" }, { tab: activeTab }), undefined);
});
