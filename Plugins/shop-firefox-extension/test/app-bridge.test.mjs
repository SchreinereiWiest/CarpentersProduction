import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

test("Die Dev-Bridge verbindet den Einkauf nach einer Navigation ohne Seitenneuladen", async () => {
    const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
    const bridge = manifest.content_scripts.find(script => script.js.includes("app-bridge.js"));
    assert.ok(bridge.matches.includes("*://av.localhost/*"));
    assert.ok(manifest.host_permissions.includes("http://av.localhost/*"));

    const source = await readFile(new URL("../app-bridge.js", import.meta.url), "utf8");
    const appMessages = [];
    const extensionMessages = [];
    let receiveFromApp;
    let receiveFromExtension;
    const window = {
        location: { origin: "http://av.localhost", pathname: "/Dashboard" },
        addEventListener(_type, listener) { receiveFromApp = listener; },
        postMessage({ message }) { appMessages.push(message.type); }
    };
    const browser = { runtime: {
        onMessage: { addListener(listener) { receiveFromExtension = listener; } },
        async sendMessage(message) { extensionMessages.push(message.type); }
    } };
    const send = type => receiveFromApp({
        source: window,
        origin: window.location.origin,
        data: { channel: "carpenters:product-fetch", direction: "to-extension", message: { type } }
    });
    vm.runInNewContext(source, { window, browser });
    send("ping");
    send("configure");
    assert.deepEqual(appMessages, []);
    assert.deepEqual(extensionMessages, []);

    window.location.pathname = "/Purchasing";
    send("ping");
    send("configure");
    assert.deepEqual(appMessages, ["ready"]);
    assert.deepEqual(extensionMessages, ["CONFIGURE_SHOPS"]);

    window.location.pathname = "/Dashboard";
    receiveFromExtension({ type: "APP_EVENT", payload: { type: "progress" } });
    send("configure");
    assert.deepEqual(appMessages, ["ready"]);
    assert.deepEqual(extensionMessages, ["CONFIGURE_SHOPS"]);
});
