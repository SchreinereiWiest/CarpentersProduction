"use strict";

const DRAFTS_KEY = "carpentersShopAssistantDraftsV1";
const DRAFT_LIFETIME = 90 * 24 * 60 * 60 * 1000;
const ASSISTANT_RPC = new Map();
const TRANSFERS = new Set();
const CAPTURE_FIELDS = { sku: 120, name: 500, description: 20000, netPrice: 40, unit: 50, imageUrl: 2048, category: 250, groupId: 36 };
const ATTACHMENT_TYPES = new Set(["image", "pdf", "manual", "cad", "link"]);
let draftWrites = Promise.resolve();

const assistantUrl = value => {
    const safe = safeShopUrl(value);
    if (!safe || safe.length > 2048 || !hostname(safe)) return "";
    const url = new URL(safe);
    if (url.port) return "";
    url.search = "";
    url.hash = "";
    return url.href;
};

const draftScope = connection => connection?.key || "local";
const scopeStorageKey = key => `${DRAFTS_KEY}:${key}`;
async function readDrafts(key) {
    const storageKey = scopeStorageKey(key);
    const saved = (await browser.storage.local.get(storageKey))[storageKey] || [];
    return saved.filter(draft => Date.now() - draft.updatedAt < DRAFT_LIFETIME);
}

function changeDrafts(key, operation) {
    const write = draftWrites.then(async () => {
        const drafts = await readDrafts(key);
        const result = await operation(drafts);
        await browser.storage.local.set({ [scopeStorageKey(key)]: drafts });
        return result;
    });
    draftWrites = write.catch(() => {});
    return write;
}

const newDraft = (context, suggestion = {}) => ({
    id: crypto.randomUUID(),
    updatedAt: Date.now(),
    status: "editing",
    supplierId: context.shop?.supplierId || "",
    sourceUrl: context.url,
    tabId: context.tabId,
    extractor: suggestion.extractor || "manual",
    values: { ...suggestion.values },
    fields: suggestion.fields || {},
    warnings: suggestion.warnings || [],
    attachments: suggestion.attachments || []
});

async function shopContext(shops) {
    const [tab] = await browser.tabs.query({ currentWindow: true, active: true });
    const url = assistantUrl(tab?.url);
    const suppliers = shops.filter(shop => shopHostMatches(url, shop));
    return {
        url,
        tabId: tab?.id,
        shop: suppliers.length === 1 ? suppliers[0] : null,
        ambiguous: suppliers.length > 1,
        mode: suppliers.length === 1 ? isHaefeleShop(url) ? "haefele" : "generic" : "manual"
    };
}

async function liveAppTab(connection) {
    if (!connection?.key || !Number.isInteger(connection.appTabId)) return null;
    const tab = await browser.tabs.get(connection.appTabId).catch(() => null);
    return tab && isPurchasingPage(tab.url) && new URL(tab.url).origin === connection.origin ? tab : null;
}

async function assistantState() {
    const stored = await readStored();
    const connection = stored[APP_CONNECTION_KEY];
    const key = draftScope(connection);
    const [state, context, tab, drafts, local] = await Promise.all([
        publicState(), shopContext(stored[SHOPS_KEY] || []), liveAppTab(connection),
        readDrafts(key), key === "local" ? [] : readDrafts("local")
    ]);
    return { ...state, context, drafts, connected: Boolean(tab), canEdit: Boolean(tab && connection?.canEdit),
        scopeKey: key, appOrigin: connection?.origin || "", localDraftCount: local.length };
}

async function requestApplication(connection, action, payload) {
    const tab = await liveAppTab(connection);
    if (!tab) throw new Error("Bitte den Einkauf in Carpenters öffnen, um die Sitzung zu verbinden.");
    const requestId = crypto.randomUUID();
    let timeout;
    const response = new Promise((resolve, reject) => {
        timeout = setTimeout(() => reject(new Error("Carpenters hat nicht geantwortet. Der Entwurf bleibt gespeichert.")), 120000);
        ASSISTANT_RPC.set(requestId, { connection, resolve, reject });
    });
    try {
        await browser.tabs.sendMessage(tab.id, { type: "APP_EVENT",
            payload: { type: "assistant-request", requestId, action, scope: connection.scope, payload } });
        return await response;
    } finally {
        clearTimeout(timeout);
        ASSISTANT_RPC.delete(requestId);
    }
}

function cleanCandidates(items) {
    return (Array.isArray(items) ? items : []).slice(0, 50).flatMap(item => {
        const url = assistantUrl(item?.url);
        return url ? [{
            url, name: cleanText(item.name, 240) || new URL(url).hostname,
            fileName: cleanText(item.fileName, 240).replace(/[\\/\x00-\x1f]/g, "_"),
            type: ATTACHMENT_TYPES.has(item.type) ? item.type : "link", direct: item.direct === true
        }] : [];
    }).filter((item, index, list) => list.findIndex(candidate => candidate.url === item.url) === index);
}

const cleanDraftValues = source => Object.fromEntries(Object.entries(CAPTURE_FIELDS).map(([field, limit]) => [
    field, field === "imageUrl" ? assistantUrl(source?.[field]) : cleanText(source?.[field], limit)
]));

async function captureCurrent(context) {
    if (!context.url || !Number.isInteger(context.tabId)) return { warnings: ["Öffne eine HTTPS-Produktseite, um Daten auszulesen."] };
    await ensureShopPageScript(context.tabId);
    if (!context.shop) {
        const attachments = await browser.tabs.sendMessage(context.tabId, { type: "ATTACHMENT_CANDIDATES" });
        return { attachments: cleanCandidates(attachments), warnings: ["Wähle einen Lieferanten für die manuelle Erfassung."] };
    }
    const result = await browser.tabs.sendMessage(context.tabId, { type: "CAPTURE_PAGE" });
    const data = result?.data || {};
    const currentTab = await browser.tabs.get(context.tabId);
    if (context.url !== assistantUrl(currentTab.url)) throw new Error("Die Produktseite hat gewechselt. Bitte erneut einlesen.");
    return {
        extractor: result?.ok ? context.mode : "manual",
        values: cleanDraftValues({ ...data, sku: data.productSku }),
        fields: Object.fromEntries(Object.keys(CAPTURE_FIELDS).flatMap(field => {
            const source = data.fields?.[field];
            if (source) return [[field, { source: cleanText(source.source, 80), confidence: cleanText(source.confidence, 12) }]];
            return data[field] || field === "sku" && data.productSku ? [[field, { source: "Häfele-Produktseite" }]] : [];
        })),
        warnings: [...(Array.isArray(data.warnings) ? data.warnings : []), result?.error].filter(Boolean).map(value => cleanText(value, 500)),
        attachments: cleanCandidates(result?.attachments)
    };
}

function getDraft(drafts, id) {
    const draft = drafts.find(item => item.id === id);
    if (!draft) throw new Error("Der Entwurf ist in dieser Sitzung nicht verfügbar.");
    return draft;
}

const mergeDraft = (draft, update, shops, context) => {
    if (draft.result || draft.status === "transferring") throw new Error("Der Artikel wurde bereits zur Übertragung freigegeben.");
    const supplier = shops.find(shop => shop.supplierId === update.supplierId);
    const supplierId = supplier?.supplierId || "";
    const values = cleanDraftValues(update.values);
    const patchFields = (Array.isArray(update.patchFields) ? update.patchFields : [])
        .filter(field => Object.hasOwn(CAPTURE_FIELDS, field) && values[field] !== "");
    const attachmentModes = Object.fromEntries(draft.attachments.flatMap(item => {
        const choice = update.attachmentModes?.[item.url];
        return ["link", "file", "cover"].includes(choice) ? [[item.url, choice]] : [];
    }));
    const revised = {
        values, patchFields, attachmentModes, supplierId,
        extractor: supplierId === draft.supplierId ? draft.extractor : "manual",
        articleId: typeof update.articleId === "string" ? update.articleId : null,
        revision: typeof update.revision === "string" ? update.revision : null,
        intent: update.intent === "catalog" ? "catalog" : "shop"
    };
    const changed = ["values", "patchFields", "articleId", "revision", "intent", "supplierId", "extractor"]
        .some(field => JSON.stringify(revised[field]) !== JSON.stringify(draft[field]));
    if (revised.articleId && !revised.revision) revised.articleId = null;
    if (!revised.articleId && revised.intent === "shop" && !patchFields.includes("netPrice") && update.ready) {
        throw new Error("Für die Shopanlage ist ein bestätigter Nettopreis erforderlich. Als Vormerkung kann der Artikel ohne Preis gespeichert werden.");
    }
    if (update.ready && (!supplierId || !normalizeSku(values.sku) || (!revised.articleId && !values.name))) {
        throw new Error("Bitte Lieferant, Artikelnummer und Bezeichnung angeben.");
    }
    if (update.ready && patchFields.includes("netPrice") && !/^(?:0|[1-9]\d{0,9})(?:[.,]\d{1,2})?$/.test(values.netPrice)) {
        throw new Error("Der Nettopreis muss als Eurobetrag mit höchstens zwei Nachkommastellen angegeben werden.");
    }
    if (update.ready && Object.values(attachmentModes).filter(choice => choice === "cover").length > 1) {
        throw new Error("Bitte höchstens ein Bild als Artikelbild wählen.");
    }
    Object.assign(draft, revised, {
        submissionId: changed ? crypto.randomUUID() : draft.submissionId || crypto.randomUUID(), status: update.ready ? "ready" : "pending",
        updatedAt: Date.now(), error: "", summary: cleanText(update.summary, 300),
        tabId: draft.tabId ?? context.tabId
    });
};

async function sendAttachment(connection, draft, item, mode) {
    const payload = { articleId: draft.result.articleId, sourceUrl: item.url, displayName: item.name, cover: mode === "cover", type: item.type };
    if (mode === "link") return requestApplication(connection, "attachment", payload);
    const origin = new URL(item.url).origin;
    const tabs = await browser.tabs.query({});
    const canRead = tab => assistantUrl(tab?.url) && new URL(tab.url).origin === origin;
    const tab = tabs.find(candidate => candidate.id === draft.tabId && canRead(candidate)) ||
        tabs.find(candidate => canRead(candidate) && [draft.sourceUrl, item.url].includes(assistantUrl(candidate.url)));
    if (!tab) throw new Error("Öffne die Produktseite im angemeldeten Shop-Tab oder speichere den Anhang als Link.");
    await ensureShopPageScript(tab.id);
    const candidates = await browser.tabs.sendMessage(tab.id, { type: "ATTACHMENT_CANDIDATES" });
    const current = (candidates || []).filter(candidate => assistantUrl(candidate.url) === item.url);
    const downloadUrl = current.length === 1 ? current[0].url : item.url;
    const file = await browser.tabs.sendMessage(tab.id, { type: "DOWNLOAD_ATTACHMENT", url: downloadUrl });
    payload.file = { ...file, name: item.fileName || item.name };
    return requestApplication(connection, "attachment", payload);
}

async function transferDraft(connection, id) {
    const key = draftScope(connection);
    const transferKey = `${key}:${id}`;
    if (TRANSFERS.has(transferKey)) return;
    TRANSFERS.add(transferKey);
    try {
        const draft = await changeDrafts(key, drafts => {
            const item = getDraft(drafts, id);
            if (!["ready", "transferring", "failed"].includes(item.status)) return null;
            item.status = "transferring";
            item.updatedAt = Date.now();
            return item;
        });
        if (!draft) return;
        try {
            if (!draft.result) {
                const patch = Object.fromEntries((draft.patchFields || []).map(field => [
                    field, field === "netPrice" ? Number(draft.values[field].replace(",", ".")) : draft.values[field]
                ]));
                draft.result = await requestApplication(connection, "apply", {
                    supplierId: draft.supplierId, sku: draft.values.sku, articleId: draft.articleId, revision: draft.revision,
                    submissionId: draft.submissionId, sourceUrl: draft.sourceUrl, extractor: draft.extractor, intent: draft.intent, patch
                });
                await changeDrafts(key, drafts => { getDraft(drafts, id).result = draft.result; });
            }
            const attached = { ...draft.attached };
            const errors = [];
            if (draft.result.articleId) {
                for (const item of draft.attachments) {
                    const mode = draft.attachmentModes?.[item.url];
                    if (!mode || attached[item.url]) continue;
                    try {
                        const result = await sendAttachment(connection, draft, item, mode);
                        attached[item.url] = result.id;
                        await changeDrafts(key, drafts => { getDraft(drafts, id).attached = attached; });
                    } catch (failure) { errors.push(`${item.name}: ${failure.message}`); }
                }
            }
            if (errors.length) throw new Error(errors.join(" · "));
            await changeDrafts(key, drafts => Object.assign(getDraft(drafts, id), { status: "done", error: "" }));
        } catch (failure) {
            await changeDrafts(key, drafts => Object.assign(getDraft(drafts, id), { status: "failed", error: cleanText(failure.message, 1200) }));
        }
    } finally { TRANSFERS.delete(transferKey); }
}

async function handleAssistantMessage(message, sender) {
    if (message.type === "ASSISTANT_RESPONSE") {
        const request = ASSISTANT_RPC.get(message.requestId);
        if (!request) return;
        const connection = request.connection;
        const url = sender.url || sender.tab?.url;
        if (sender.tab?.id !== connection.appTabId || !url || !isPurchasingPage(url) ||
            new URL(url).origin !== connection.origin || message.scope !== connection.scope) return;
        if (message.error) request.reject(new Error(cleanText(message.error, 1200)));
        else request.resolve(message.result);
        return;
    }
    if (!fromSidebar(sender) || message.type === "ASSISTANT_ATTACHMENT_ADDED") return;
    const stored = await readStored();
    const shops = stored[SHOPS_KEY] || [];
    const connection = stored[APP_CONNECTION_KEY];
    const key = draftScope(connection);
    if (message.type === "ASSISTANT_STATE") return assistantState();
    if (message.scopeKey !== key) throw new Error("Die Carpenters-Sitzung hat gewechselt. Bitte erneut öffnen.");
    if (message.type === "ASSISTANT_OPEN_CP") {
        if (!connection?.origin) throw new Error("Öffne den Einkauf in Carpenters, um den Assistenten zu verbinden.");
        const id = typeof message.articleId === "string" && /^[0-9a-f-]{36}$/i.test(message.articleId) ? message.articleId : "";
        const path = id ? `/Purchasing?tab=shop&article=${id}` : "/Purchasing";
        await browser.tabs.create({ url: connection.origin + path, active: true });
        return;
    }
    if (message.type === "ASSISTANT_SEARCH" || message.type === "ASSISTANT_PREVIEW") {
        return requestApplication(connection, message.type === "ASSISTANT_SEARCH" ? "search" : "preview", message.payload);
    }
    if (message.type === "ASSISTANT_TRANSFER") {
        if (!connection?.canEdit || !await liveAppTab(connection)) throw new Error("Für die Übertragung ist eine verbundene Einkaufsberechtigung nötig.");
        const ids = [...new Set(Array.isArray(message.ids) ? message.ids : [])].slice(0, 100);
        for (const id of ids) await transferDraft(connection, id);
        return assistantState();
    }
    const context = await shopContext(shops);
    if (message.type === "ASSISTANT_SELECTION") {
        if (!context.url) throw new Error("Auf dieser Seite ist keine Textübernahme möglich.");
        await ensureShopPageScript(context.tabId);
        return browser.tabs.sendMessage(context.tabId, { type: "SELECTED_TEXT" });
    }
    if (message.type === "ASSISTANT_ADOPT_LOCAL" && key !== "local") {
        const local = await readDrafts("local");
        await changeDrafts(key, drafts => {
            const existing = new Set(drafts.map(draft => draft.id));
            drafts.unshift(...local.filter(draft => !existing.has(draft.id)).map(draft => ({ ...draft, status: "pending" })));
        });
        await changeDrafts("local", drafts => { drafts.splice(0, drafts.length); });
        return assistantState();
    }
    if (message.type === "ASSISTANT_NEW") {
        const suggestion = message.capture ? await captureCurrent(context) : {};
        if (message.article?.id && context.shop && message.article.supplierId !== context.shop.supplierId) {
            throw new Error("Der Katalogartikel gehört zu einem anderen Lieferanten.");
        }
        const draft = newDraft(context, suggestion);
        if (message.article?.id) {
            draft.supplierId = message.article.supplierId;
            if (draft.values.sku && normalizeSku(draft.values.sku) !== normalizeSku(message.article.sku)) {
                draft.warnings.push("Die Shopseite zeigt eine andere Artikelnummer als der ausgewählte CP-Artikel. Bitte die Zuordnung prüfen.");
            }
            draft.values.sku ||= message.article.sku;
            draft.articleId = message.article.id;
            draft.revision = message.article.revision;
            if (!context.shop) draft.extractor = "manual";
        }
        if (message.jobEntryId) {
            const job = stored[JOB_KEY];
            const entry = job?.entries.find(item => item.entryId === message.jobEntryId);
            const result = job?.results.find(item => item.entryId === message.jobEntryId);
            if (!entry || !belongsToConnection(job, connection)) throw new Error("Kein Artikel in diesem Abruf gefunden.");
            draft.supplierId = entry.supplierId;
            draft.values = cleanDraftValues({ ...result?.data, sku: entry.sku, name: result?.data?.name || entry.name });
            draft.sourceUrl = assistantUrl(result?.data?.productUrl);
            draft.extractor = result?.data?.extractor || "manual";
            draft.warnings = result?.error ? [result.error] : [];
        }
        await changeDrafts(key, drafts => { drafts.unshift(draft); });
        return draft;
    }
    return changeDrafts(key, drafts => {
        const draft = getDraft(drafts, message.id);
        draft.updatedAt = Date.now();
        if (message.type === "ASSISTANT_SAVE") {
            mergeDraft(draft, message.update, shops, context);
        } else if (message.type === "ASSISTANT_NOTE_ATTACHMENT" && !draft.result && draft.status !== "transferring") {
            draft.attachments = cleanCandidates([...draft.attachments, message.attachment]);
        } else if (message.type === "ASSISTANT_ATTACHMENT_MODE" && draft.result && draft.status === "failed") {
            if (draft.attachments.some(item => item.url === message.url) && !draft.attached?.[message.url]) {
                if (message.mode === "link") draft.attachmentModes[message.url] = "link";
                else if (message.mode === "remove") delete draft.attachmentModes[message.url];
            }
        } else if (message.type === "ASSISTANT_REMOVE" && !TRANSFERS.has(`${key}:${draft.id}`)) {
            drafts.splice(drafts.indexOf(draft), 1);
            return null;
        } else throw new Error("Diese Aktion ist für den Entwurf nicht verfügbar.");
        return draft;
    });
}

if (browser.menus) {
    browser.runtime.onInstalled.addListener(() => browser.menus.create({
        id: "carpenters-shop-attachment", title: "Zu Carpenters-Artikel hinzufügen", contexts: ["link", "image"]
    }));
    browser.menus.onClicked.addListener((info, tab) => {
        if (info.menuItemId !== "carpenters-shop-attachment") return;
        void browser.sidebarAction.open();
        void (async () => {
            const stored = await readStored();
            const key = draftScope(stored[APP_CONNECTION_KEY]);
            const url = assistantUrl(info.srcUrl || info.linkUrl);
            if (!url) return;
            const sourceUrl = assistantUrl(tab?.url);
            const shop = knownShopForUrl(sourceUrl, stored[SHOPS_KEY] || []);
            const fileName = new URL(url).pathname.split("/").at(-1);
            const candidates = cleanCandidates([{ url, name: fileName, fileName, type: info.srcUrl ? "image" : "link", direct: Boolean(fileName?.includes(".")) }]);
            const draft = await changeDrafts(key, drafts => {
                const matching = drafts.find(item => item.sourceUrl === sourceUrl && item.status === "editing");
                const item = matching || newDraft({ url: sourceUrl, shop, tabId: tab?.id });
                item.attachments = cleanCandidates([...item.attachments, ...candidates]);
                if (!matching) drafts.unshift(item);
                return item;
            });
            await browser.runtime.sendMessage({ type: "ASSISTANT_ATTACHMENT_ADDED", id: draft.id, scopeKey: key }).catch(() => {});
        })();
    });
}
