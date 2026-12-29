(() => {
    "use strict";

    if (globalThis.__carpentersProductFetchBridgeLoaded) return;
    globalThis.__carpentersProductFetchBridgeLoaded = true;
    const CHANNEL = "carpenters:product-fetch";
    const isPurchasingPage = () => /^\/Purchasing\/?$/i.test(window.location.pathname);

    const sendToApplication = message => {
        if (!isPurchasingPage()) return;
        window.postMessage({ channel: CHANNEL, direction: "to-application", message }, window.location.origin);
    };

    window.addEventListener("message", event => {
        if (event.source !== window || event.origin !== window.location.origin) return;
        if (event.data?.channel !== CHANNEL || event.data?.direction !== "to-extension") return;
        if (!isPurchasingPage()) return;
        const message = event.data.message;
        if (!message || typeof message !== "object") return;
        if (message.type === "ping") {
            sendToApplication({ type: "ready", requestId: message.requestId });
            return;
        }
        if (message.type === "configure") {
            browser.runtime.sendMessage({
                type: "CONFIGURE_SHOPS",
                scope: message.scope,
                canEdit: message.canEdit,
                shops: Array.isArray(message.shops) ? message.shops : []
            }).catch(() => {});
            return;
        }
        if (message.type === "assistant-response") {
            browser.runtime.sendMessage({ ...message, type: "ASSISTANT_RESPONSE" }).catch(() => {});
            return;
        }
        if (message.type !== "start") return;
        browser.runtime.sendMessage({
            type: "START_JOB",
            requestId: message.requestId,
            scope: message.scope,
            entries: Array.isArray(message.entries) ? message.entries : []
        }).catch(error => sendToApplication({
            type: "error",
            requestId: message.requestId,
            error: error.message || "Erweiterung konnte nicht gestartet werden"
        }));
    });

    browser.runtime.onMessage.addListener(message => {
        if (message?.type !== "APP_EVENT") return;
        sendToApplication(message.payload || {});
    });

    sendToApplication({ type: "configuration-request" });
})();
