import axios from "axios";

const CHANNEL = "carpenters:product-fetch";

const requestId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;

const waitForResponse = ({ id, acceptedTypes, timeoutMs, onProgress }) => new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
        window.removeEventListener("message", listener);
        reject(new Error("Die AV Firefox-Erweiterung antwortet nicht. Bitte das Add-on unter about:debugging neu laden und anschließend diesen Einkauf-Tab neu laden oder das Add-on-Symbol einmal bei aktivem Einkauf-Tab anklicken."));
    }, timeoutMs);
    const listener = event => {
        if (event.source !== window || event.origin !== window.location.origin) return;
        if (event.data?.channel !== CHANNEL || event.data?.direction !== "to-application") return;
        const message = event.data.message || {};
        if (message.requestId !== id) return;
        if (message.type === "progress") {
            onProgress?.(message.message || "Shop wird verarbeitet …");
            return;
        }
        if (!acceptedTypes.includes(message.type)) return;
        window.clearTimeout(timeout);
        window.removeEventListener("message", listener);
        if (message.type === "error") reject(new Error(message.error || "AV Product Fetch meldete einen Fehler"));
        else resolve(message);
    };
    window.addEventListener("message", listener);
});

const send = message => window.postMessage({
    channel: CHANNEL,
    direction: "to-extension",
    message
}, window.location.origin);

export const firefoxShopScope = user => user?.tenant?.id && user?.id ? `${user.tenant.id}:${user.id}` : "";

export const configureAvFirefoxExtension = (suppliers, user) => {
    send({
        type: "configure",
        scope: firefoxShopScope(user),
        canEdit: ["admin", "manager"].includes(user?.role),
        shops: (Array.isArray(suppliers) ? suppliers : [])
            .map(supplier => ({
                supplierId: supplier.id,
                supplierName: supplier.name,
                procurementType: supplier.procurementType,
                shopUrl: supplier.shopUrl,
                shopDomains: supplier.shopDomains
            }))
    });
};

export const subscribeToFirefoxShopAssistant = (user, onChange) => {
    const scope = firefoxShopScope(user);
    const listener = async event => {
        if (event.source !== window || event.origin !== window.location.origin) return;
        if (event.data?.channel !== CHANNEL || event.data?.direction !== "to-application") return;
        const { type, action, requestId, scope: requestedScope, payload } = event.data.message || {};
        if (type !== "assistant-request") return;
        try {
            if (!scope || scope !== requestedScope) throw new Error("Die Carpenters-Sitzung hat gewechselt.");
            let response;
            if (action === "search") {
                response = await axios.get("/api/shop/assistant/v1/articles", { params: { ...payload, scope } });
            } else if (action === "preview" || action === "apply") {
                response = await axios.post(`/api/shop/assistant/v1/${action}`, { ...payload, scope });
            } else if (action === "batch") {
                response = await axios.post("/api/shop/article-catalog/browser-results", { ...payload, scope });
            } else {
                const { articleId, sourceUrl, displayName, cover, type, file } = payload;
                if (action !== "attachment" || !/^[0-9a-f-]{36}$/i.test(articleId)) throw new Error("Unbekannte Aktion.");
                let body = { scope, sourceUrl, displayName };
                if (file?.bytes instanceof ArrayBuffer) {
                    body = new FormData();
                    body.append("scope", scope);
                    if (sourceUrl) body.append("sourceUrl", sourceUrl);
                    if (type) body.append("type", type);
                    body.append("cover", String(cover === true));
                    body.append("file", new Blob([file.bytes], { type: file.mimeType }), file.name);
                }
                response = await axios.post(`/api/shop/articles/${articleId}/attachments`, body);
            }
            send({ type: "assistant-response", requestId, scope, result: response.data?.fileEntry?.attachment ?? response.data });
            if (action === "apply") onChange?.();
        } catch (error) {
            send({ type: "assistant-response", requestId, scope: requestedScope,
                error: error.response?.data?.error || error.message || "Carpenters ist nicht erreichbar." });
        }
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
};

export const subscribeToAvFirefoxStandaloneResults = (onResults, onConfigurationRequest) => {
    const listener = event => {
        if (event.source !== window || event.origin !== window.location.origin) return;
        if (event.data?.channel !== CHANNEL || event.data?.direction !== "to-application") return;
        const message = event.data.message || {};
        if (message.type === "configuration-request") {
            onConfigurationRequest?.();
            return;
        }
        if (message.type !== "complete" || message.standalone !== true) return;
        void onResults(Array.isArray(message.results) ? message.results : []);
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
};

export const fetchWithAvFirefoxExtension = async (entries, suppliers, onProgress, user) => {
    const suppliersById = new Map(suppliers.map(supplier => [supplier.id, supplier]));
    const pingId = requestId();
    const ready = waitForResponse({ id: pingId, acceptedTypes: ["ready", "error"], timeoutMs: 1500 });
    send({ type: "ping", requestId: pingId });
    await ready;

    const jobId = requestId();
    const result = waitForResponse({
        id: jobId,
        acceptedTypes: ["complete", "error"],
        timeoutMs: 8 * 60 * 60 * 1000,
        onProgress
    });
    send({
        type: "start",
        scope: firefoxShopScope(user),
        requestId: jobId,
        entries: entries.map(entry => {
            const supplier = suppliersById.get(entry.supplierId);
            return {
                entryId: entry.id,
                supplierId: entry.supplierId,
                supplierName: supplier?.name || "Lieferant",
                shopUrl: supplier?.shopUrl || "",
                shopDomains: supplier?.shopDomains,
                origin: entry.origin,
                sku: entry.sku,
                name: entry.name
            };
        })
    });
    const response = await result;
    if (response.report) return response.report;
    return Array.isArray(response.results) ? response.results : [];
};
