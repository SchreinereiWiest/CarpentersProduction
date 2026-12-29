"use strict";

const FIELD_LABELS = {
    name: "Bezeichnung", sku: "Artikelnummer", netPrice: "Nettopreis in EUR", unit: "Einheit",
    description: "Beschreibung", imageUrl: "Artikelbild (Link)", category: "Kategorie", groupId: "Artikelgruppe"
};
const LABELS = { editing: "Entwurf", pending: "Zu prüfen", ready: "Freigegeben", transferring: "Übertragung",
    failed: "Fehler", done: "Übertragen", created: "Angelegt", updated: "Aktualisiert", catalog: "Vorgemerkt" };
const MODES = { haefele: "Häfele-Automatik", generic: "Generische Erkennung", manual: "Manuelle Erfassung" };
const MEDIA_LABELS = { image: "Produktbilder", pdf: "Datenblätter", manual: "Anleitungen", cad: "CAD / 3D", link: "Herstellerlinks" };
const $ = id => document.getElementById(id);
let state = { scopeKey: "local", drafts: [], context: {}, knownShops: [] };
let tab = "capture";
let editor = null;
let jobEditorId = null;
let settingsOpen = false;
let selected = new Set();
let batchSelected = new Set();
let search = { q: "", supplierId: "", page: 0 };
let searchSequence = 0;
let autosave;
let paintTicket = 0;
let transferInProgress = false;

function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
        if (value === undefined || value === null || value === false) continue;
        if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
        else if (name === "className") node.className = value;
        else if (name === "checked" || name === "value") node[name] = value;
        else node.setAttribute(name, value === true ? "" : value);
    }
    node.append(...children.filter(child => child !== null && child !== undefined && child !== false));
    return node;
}

const replace = (container, ...children) => container.replaceChildren(...children.filter(child => child != null && child !== false));

const button = (label, action, props) => el("button", { type: "button", ...props,
    onclick: event => { void run(() => action(event)); } }, label);
const link = (label, url) => /^https:\/\//i.test(url || "")
    ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer", referrerpolicy: "no-referrer" }, label) : null;
const message = (type, payload = {}) => browser.runtime.sendMessage({ type, scopeKey: state.scopeKey, ...payload });

function feedback(text, warning = false) {
    $("feedback").textContent = text || "";
    $("feedback").className = warning ? "warning" : "";
    $("feedback").hidden = !text;
}

async function run(action) {
    try { await action(); } catch (error) { feedback(error.message || "Die Aktion ist fehlgeschlagen.", true); }
}

async function refresh(redraw = true) {
    const ticket = ++paintTicket;
    const updated = await message("ASSISTANT_STATE");
    if (ticket !== paintTicket) return;
    if (state.scopeKey !== updated.scopeKey) {
        clearTimeout(autosave);
        editor = null;
        selected = new Set();
        batchSelected = new Set();
        jobEditorId = null;
        search = { q: "", supplierId: "", page: 0 };
    }
    state = updated;
    if (redraw) render();
    else renderHeader();
}

function renderHeader() {
    $("connection-status").textContent = state.connected ? "CP verbunden" : "CP offline";
    const context = state.context;
    $("vendor-status").textContent = context.shop?.supplierName || (context.ambiguous ? "Mehrdeutige Shopdomain" : "Keine Shopzuordnung");
    $("vendor-status").title = context.url || "";
    const count = state.drafts.filter(item => item.status !== "done").length + (state.job?.status === "review" ? state.job.results.length : 0);
    $("queue-count").textContent = count ? `(${count})` : "";
    $("settings-toggle").setAttribute("aria-expanded", String(settingsOpen));
    for (const control of document.querySelectorAll("nav button")) {
        if (!settingsOpen && control.dataset.tab === tab) control.setAttribute("aria-current", "page");
        else control.removeAttribute("aria-current");
    }
}

function render() {
    renderHeader();
    $("settings").hidden = !settingsOpen;
    for (const id of ["capture", "queue", "catalog"]) $(id).hidden = settingsOpen || tab !== id;
    if (settingsOpen) renderSettings();
    else if (tab === "capture") renderCapture();
    else if (tab === "queue") renderQueue();
    else renderCatalog();
}

async function changeTab(next) {
    if (editor?.dirty) await saveEditor(false, { quiet: true });
    tab = next;
    settingsOpen = false;
    feedback("");
    await refresh();
}

const supplierName = id => state.knownShops.find(shop => shop.supplierId === id)?.supplierName || "Lieferant offen";
const shopOption = (label, supplierId, onChange, allowEmpty = true) => {
    const control = el("select", { "aria-label": label, onchange: event => onChange(event.target.value) },
        el("option", { value: "" }, allowEmpty ? "Alle Lieferanten" : "Lieferant auswählen"),
        ...state.knownShops.map(shop => el("option", { value: shop.supplierId }, shop.supplierName)));
    control.value = supplierId || "";
    return control;
};

function openDraft(draft, current = null) {
    editor = { draft, current, candidates: null, groups: [], dirty: false,
        patch: new Set(draft.patchFields || []), values: { ...draft.values },
        supplierId: draft.supplierId, intent: draft.intent || "shop",
        media: { ...draft.attachmentModes } };
    jobEditorId = null;
    tab = "capture";
    settingsOpen = false;
    render();
    $("capture-title")?.focus();
}

async function startDraft(options = {}) {
    if (editor?.dirty) await saveEditor(false, { quiet: true });
    feedback(options.capture ? "Produktseite wird eingelesen …" : "");
    const draft = await message("ASSISTANT_NEW", options);
    feedback("");
    openDraft(draft, options.article || null);
    await refresh(false);
}

function scheduleSave() {
    editor.dirty = true;
    clearTimeout(autosave);
    autosave = setTimeout(() => { if (editor?.dirty) void run(() => saveEditor(false, { quiet: true })); }, 350);
}

async function saveEditor(ready, { quiet = false } = {}) {
    clearTimeout(autosave);
    const active = editor;
    if (!active) return;
    if (ready && active.candidates === null && active.intent === "shop" && !active.current) {
        throw new Error("Bitte zuerst mit dem CP-Katalog abgleichen.");
    }
    if (ready && active.candidates?.length && !active.current) throw new Error("Bitte einen vorhandenen Artikel auswählen.");
    const patchFields = [...active.patch];
    if (!active.current && active.intent === "catalog" && active.values.name && !patchFields.includes("name")) patchFields.push("name");
    active.dirty = false;
    try {
        const draft = await message("ASSISTANT_SAVE", { id: active.draft.id, update: {
            values: { ...active.values }, supplierId: active.supplierId, patchFields,
            attachmentModes: { ...active.media }, intent: active.intent, summary: active.current?.name || "",
            articleId: active.current?.id || active.draft.articleId, revision: active.current?.revision || active.draft.revision, ready
        } });
        if (editor === active) active.draft = draft;
        if (quiet) return;
        editor = null;
        tab = "queue";
        if (ready) selected.add(draft.id);
        feedback(ready ? "Artikel ist zur Übertragung ausgewählt." : "Entwurf ist in der Prüfliste gespeichert.");
        await refresh();
    } catch (error) {
        active.dirty = true;
        throw error;
    }
}

function renderSettings() {
    const job = state.job;
    const mappings = Object.values(state.mappings || {});
    replace($("settings"),
        el("h1", {}, "Einstellungen"),
        el("div", { className: "card stack" },
            el("label", { className: "option" },
                el("input", { type: "checkbox", checked: state.settings?.reviewBeforeSubmit,
                    onchange: event => void run(async () => {
                        await message("SET_REVIEW_SETTING", { value: event.target.checked });
                        await refresh();
                    }) }), "Häfele-Preisjob vor Übertragung prüfen"),
            button("Einkauf in CP öffnen", () => message("ASSISTANT_OPEN_CP")),
            ...(state.localDraftCount ? [button(`${state.localDraftCount} lokale Entwürfe in diese Sitzung übernehmen`, async () => {
                await message("ASSISTANT_ADOPT_LOCAL");
                await changeTab("queue");
            })] : []),
            job ? button("Aktuellen Abruf schließen", async () => { await message("CLEAR_PANEL"); await refresh(); }) : null),
        el("details", { className: "card" }, el("summary", {}, `Artikelverknüpfungen (${mappings.length})`),
            el("div", { className: "stack" }, ...mappings.map(mapping => el("div", { className: "row" },
                el("small", {}, `${mapping.supplierName} · ${mapping.sourceSku} → ${mapping.targetSku}`),
                button("Entfernen", async () => { await message("DELETE_MAPPING", { entryId: mapping.entryId }); await refresh(); }))))),
        button("Zurück", () => changeTab(tab)));
}

async function compareEditor() {
    const active = editor;
    if (!active.supplierId || !active.values.sku?.trim()) throw new Error("Lieferant und Artikelnummer werden für den Abgleich benötigt.");
    const result = await message("ASSISTANT_PREVIEW", { payload: {
        sku: active.values.sku, supplierId: active.supplierId, articleId: active.current?.id || active.draft.articleId
    } });
    if (editor !== active) return;
    active.candidates = result.items;
    active.groups = result.groups || [];
    active.current = result.items.find(item => item.id === (active.current?.id || active.draft.articleId)) ||
        (result.items.length === 1 ? result.items[0] : null);
    if (active.current) {
        active.intent = "shop";
        active.patch.clear();
        active.draft.articleId = active.current.id;
        active.draft.revision = active.current.revision;
    } else {
        for (const [field, value] of Object.entries(active.values)) {
            if (value !== "" && FIELD_LABELS[field]) active.patch.add(field);
        }
    }
    if (result.catalogCount && !active.current) feedback("Diese Artikelnummer ist bereits im Recherchekatalog vorgemerkt.");
    else feedback(active.current ? "Carpenters-Werte geladen. Wähle die Felder, die du ändern möchtest." : "Kein zugehöriger Shopartikel gefunden.");
    scheduleSave();
    renderCapture();
}

function editField(field, { showWhenEqual = false } = {}) {
    const current = editor.current?.[field];
    const value = editor.values[field] ?? "";
    if (!showWhenEqual && editor.current && (value === "" || String(current ?? "") === String(value)) && !editor.patch.has(field)) return null;
    const changed = event => {
        editor.values[field] = event.target.value;
        if (field === "sku" && !editor.current) editor.candidates = null;
        scheduleSave();
    };
    const props = { "aria-label": FIELD_LABELS[field], value: String(value), oninput: changed };
    if (field === "groupId" && !editor.groups.length) return null;
    const input = field === "description" ? el("textarea", props, String(value)) : field === "groupId"
        ? el("select", { "aria-label": FIELD_LABELS[field], onchange: changed }, el("option", { value: "" }, "Gruppe auswählen"),
            ...editor.groups.map(group => el("option", { value: group.id }, group.name)))
        : el("input", { ...props,
        inputmode: field === "netPrice" ? "decimal" : undefined, type: field === "imageUrl" ? "url" : "text" });
    if (["description", "groupId"].includes(field)) input.value = String(value);
    const confidence = editor.draft.fields?.[field];
    const currentLabel = field === "imageUrl" && editor.current?.imageFileId ? "Gespeichertes Artikelbild"
        : field === "groupId" ? editor.current?.groupName : current;
    return el("div", { className: "field" },
        el("label", {}, FIELD_LABELS[field], input),
        currentLabel !== undefined && currentLabel !== null && currentLabel !== "" ? el("small", {}, `CP: ${currentLabel}`) : null,
        confidence?.source ? el("small", {}, `Quelle: ${confidence.source}${confidence.confidence ? " · " + confidence.confidence : ""}`) : null,
        el("label", { className: "option" },
            el("input", { type: "checkbox", checked: editor.patch.has(field), onchange: event => {
                if (event.target.checked) editor.patch.add(field);
                else editor.patch.delete(field);
                scheduleSave();
            } }), "Übernehmen"));
}

function renderMedia() {
    const draft = editor.draft;
    const groups = Object.entries(MEDIA_LABELS).map(([type, label]) => {
        const items = draft.attachments.filter(item => item.type === type);
        if (!items.length) return null;
        return el("div", { className: "stack" }, el("h3", {}, label), ...items.map(item => {
            const selector = el("select", { "aria-label": `Übernahme: ${item.name}`, onchange: event => {
                editor.media[item.url] = event.target.value;
                scheduleSave();
            } }, el("option", { value: "" }, "Auslassen"), el("option", { value: "link" }, "Als Link speichern"),
            item.direct ? el("option", { value: "file" }, "Datei importieren") : null,
            item.direct && item.type === "image" ? el("option", { value: "cover" }, "Datei als Artikelbild") : null);
            selector.value = editor.media[item.url] || "";
            return el("div", { className: "stack" }, link(item.name, item.url), selector);
        }));
    }).filter(Boolean);
    const url = el("input", { type: "url", placeholder: "https://…", "aria-label": "Herstellerlink" });
    return el("details", { className: "card", open: draft.attachments.length > 0 },
        el("summary", {}, `Anhänge (${draft.attachments.length})`),
        el("div", { className: "stack" }, ...groups,
            el("div", { className: "row" }, url, button("Link hinzufügen", async () => {
                if (!url.value.startsWith("https://")) throw new Error("Bitte eine HTTPS-Adresse eingeben.");
                editor.draft = await message("ASSISTANT_NOTE_ATTACHMENT", { id: draft.id, attachment: { url: url.value, type: "link" } });
                renderCapture();
            }))));
}

function renderCapture() {
    const panel = $("capture");
    const context = state.context;
    if (!editor) {
        const domain = context.url ? new URL(context.url).hostname : "";
        replace(panel, el("h1", {}, "Artikel erfassen"),
            el("div", { className: "card stack" },
                el("strong", {}, context.shop?.supplierName || (context.ambiguous ? "Lieferant auswählen" : domain || "Keine Produktseite aktiv")),
                el("p", { className: "muted" }, MODES[context.mode] || MODES.manual),
                button("Artikeldaten einlesen", () => startDraft({ capture: true }), { className: "primary", disabled: !context.url }),
                button("Artikel manuell anlegen", () => startDraft())),
            !state.connected ? button("Mit Carpenters verbinden", () => message("ASSISTANT_OPEN_CP"), { className: "link" }) : null,
            state.localDraftCount ? button("Lokale Entwürfe übernehmen", async () => {
                await message("ASSISTANT_ADOPT_LOCAL");
                await changeTab("queue");
            }) : null);
        return;
    }
    const { draft, current, values } = editor;
    if (draft.result) {
        replace(panel, el("h1", {}, values.name || "Übertragener Artikel"),
            el("p", {}, draft.error || LABELS[draft.result.status] || "Artikel übertragen."),
            draft.result.articleId ? button("In Carpenters öffnen", () => message("ASSISTANT_OPEN_CP", { articleId: draft.result.articleId })) : null,
            ...draft.attachments.filter(item => draft.attachmentModes?.[item.url] && !draft.attached?.[item.url]).map(item =>
                el("div", { className: "card stack" }, el("span", {}, item.name), el("div", { className: "actions" },
                    button("Als Link versuchen", async () => {
                        editor.draft = await message("ASSISTANT_ATTACHMENT_MODE", { id: draft.id, url: item.url, mode: "link" });
                        renderCapture();
                    }),
                    button("Auslassen", async () => {
                        editor.draft = await message("ASSISTANT_ATTACHMENT_MODE", { id: draft.id, url: item.url, mode: "remove" });
                        renderCapture();
                    })))),
            button("Zur Prüfliste", () => changeTab("queue")));
        return;
    }
    const supplier = shopOption("Lieferant", editor.supplierId, value => {
        editor.supplierId = value;
        editor.current = null;
        editor.draft.articleId = null;
        editor.draft.revision = null;
        editor.candidates = null;
        editor.patch.clear();
        scheduleSave();
        renderCapture();
    }, false);
    const additional = ["name", "sku", "netPrice", "unit", "description", "imageUrl", "category", "groupId"];
    const differences = additional.map(field => editField(field)).filter(Boolean);
    const chooseIntent = el("select", { "aria-label": "Ziel", onchange: event => {
        editor.intent = event.target.value;
        scheduleSave();
    } }, el("option", { value: "shop" }, current ? "Shopartikel aktualisieren" : "Im Shop anlegen"),
    current ? null : el("option", { value: "catalog" }, "Nur vormerken"));
    chooseIntent.value = editor.intent;
    const useSafe = () => {
        for (const field of additional) if (editor.values[field] && editor.draft.fields?.[field]?.confidence === "hoch") editor.patch.add(field);
        scheduleSave();
        renderCapture();
    };
    replace(panel,
        el("div", { className: "row" },
            el("h1", { id: "capture-title", tabindex: "-1" }, current ? "Artikel abgleichen" : "Artikelentwurf"),
            button("Zur Übersicht", async () => {
                if (editor.dirty) await saveEditor(false, { quiet: true });
                editor = null;
                renderCapture();
            }, { className: "link" })),
        el("div", { className: "card stack" },
            el("div", { className: "row" },
                el("div", {}, el("strong", {}, values.name || current?.name || "Manueller Artikel"),
                    el("p", { className: "muted" }, [values.sku, values.netPrice ? `${values.netPrice} € netto` : "", values.unit].filter(Boolean).join(" · "))),
                values.imageUrl ? el("img", { src: values.imageUrl, alt: "", referrerpolicy: "no-referrer" }) : null),
            el("label", {}, "Lieferant", supplier),
            link("Produktquelle öffnen", draft.sourceUrl),
            ...(draft.warnings || []).map(warning => el("small", { className: "warning" }, warning))),
        current ? el("div", { className: "card stack" },
            el("strong", {}, current.name),
            el("small", {}, [current.sku, `${current.netPrice} € / ${current.unit}`, current.category, current.groupName].filter(Boolean).join(" · ")),
            button("In Carpenters öffnen", () => message("ASSISTANT_OPEN_CP", { articleId: current.id }), { className: "link" }),
            ...differences,
            button("Sichere Vorschläge wählen", useSafe),
            el("details", {}, el("summary", {}, "Weitere Felder bearbeiten"),
                el("div", { className: "stack" }, ...additional.filter(field => !editField(field)).map(field => editField(field, { showWhenEqual: true })))))
            : el("div", { className: "card stack" },
                ...["name", "sku"].map(field => editField(field, { showWhenEqual: true })),
                el("details", { open: !values.name }, el("summary", {}, "Preis, Einheit und weitere Felder"),
                    el("div", { className: "stack" }, ...additional.slice(2).map(field => editField(field, { showWhenEqual: true }))))),
        draft.sourceUrl ? el("details", { className: "card" }, el("summary", {}, "Markierten Seitentext übernehmen"),
            el("div", { className: "actions" }, ...["name", "sku", "description"].map(field =>
                button(FIELD_LABELS[field], async () => {
                    const value = await message("ASSISTANT_SELECTION");
                    if (!value) throw new Error("Markiere zuerst Text auf der Produktseite.");
                    editor.values[field] = value;
                    editor.patch.add(field);
                    if (field === "sku") editor.candidates = null;
                    scheduleSave();
                    renderCapture();
                })))) : null,
        editor.candidates?.length > 1 ? el("div", { className: "card stack" }, el("h2", {}, "Passenden Artikel auswählen"),
            ...editor.candidates.map(item => button(`${item.name} · ${item.sku}`, () => {
                editor.current = item;
                editor.intent = "shop";
                editor.patch.clear();
                scheduleSave();
                renderCapture();
            }))) : null,
        renderMedia(),
        el("label", {}, "Ziel", chooseIntent),
        draft.error ? el("small", { className: "warning" }, draft.error) : null,
        el("div", { className: "actions" },
            button("Mit CP abgleichen", compareEditor, { disabled: !state.connected }),
            button("Zur Prüfliste", () => saveEditor(false)),
            button("Freigeben", () => saveEditor(true), { className: "primary", disabled: !state.canEdit })));
}

function renderBatch(job) {
    if (!job) return null;
    const command = (type, payload) => async () => { await message(type, payload); await refresh(); };
    return el("div", { className: "card stack" },
        el("h2", {}, "Katalogabruf"),
        el("p", { className: "muted" }, job.message || ""),
        el("div", { className: "actions" },
            job.status === "running" ? button("Pausieren", command("PAUSE_JOB")) : null,
            job.status === "paused" ? button("Fortsetzen", command("RESUME_JOB")) : null,
            ["running", "paused"].includes(job.status) ? button("Überspringen", command("SKIP_ENTRY")) : null,
            ["running", "paused", "review"].includes(job.status) ? button("Abbrechen", command("CANCEL_JOB")) : null,
            job.status === "review" ? button("Ausgewählte Abrufe übertragen", async () => {
                await command("SUBMIT_JOB", { entryIds: [...batchSelected] })();
                batchSelected.clear();
                renderQueue();
            }) : null,
            job.status === "review" ? button("Abruf beenden", command("SUBMIT_JOB", { finish: true })) : null),
        ...job.results.map(result => {
            const entry = job.entries.find(candidate => candidate.entryId === result.entryId);
            const special = /(^|\.)(?:haefele\.de|haefele\.com|hafele\.com)$/i.test(new URL(entry?.shopUrl || "https://invalid.invalid").hostname);
            const review = result.ok && !result.receipt?.ok && (special || entry?.origin === "storage" && result.data?.netPrice != null) && job.status === "review";
            const selector = review ? el("input", { type: "checkbox", "aria-label": `Abruf freigeben: ${entry.sku}`, checked: batchSelected.has(entry.entryId),
                onchange: event => event.target.checked ? batchSelected.add(entry.entryId) : batchSelected.delete(entry.entryId) }) : el("span");
            const title = result.data?.name || entry?.name || result.sku;
            return el("div", { className: "stack" }, el("div", { className: "queue-entry" }, selector,
                el("div", {}, el("p", {}, title), el("small", {}, `${entry?.supplierName || ""} · ${result.sku}${result.data?.netPrice == null ? "" : ` · ${result.data.netPrice} € / ${result.data.unit || "?"}`}`),
                    result.receipt?.ok ? el("p", { className: "muted" }, "Übertragen") :
                        result.receipt?.error || result.error ? el("p", { className: "warning" }, result.receipt?.error || result.error) : null),
                special && ["review", "paused"].includes(job.status)
                    ? button("Bearbeiten", () => { jobEditorId = entry.entryId; renderQueue(); }, { className: "link" })
                    : entry?.origin !== "storage" ? button("Prüfen", () => startDraft({ jobEntryId: entry.entryId }), { className: "link" }) : null),
                jobEditorId === entry?.entryId ? renderBatchEditor(job, entry, result, command) : null,
                !result.ok && ["paused", "review"].includes(job.status) ? button("Erneut abrufen", command("RETRY_ENTRY", { entryId: entry.entryId }), { className: "link" }) : null);
        }));
}

function renderBatchEditor(job, entry, result, command) {
    const fields = { ...(result.data || {}), targetSku: result.data?.productSku || state.mappings?.[entry.entryId]?.targetSku || entry.sku,
        productUrl: result.data?.productUrl || state.mappings?.[entry.entryId]?.productUrl || "" };
    return el("div", { className: "card stack" },
        el("h3", {}, "Abrufdaten und Verknüpfung"),
        ...Object.entries({ name: "Bezeichnung", targetSku: "Shop-Artikelnummer", netPrice: "Nettopreis in EUR", unit: "Einheit", productUrl: "Shop-Link", description: "Beschreibung", imageUrl: "Bild-Link" }).map(([field, label]) =>
            el("label", {}, label, el("input", { value: fields[field] ?? "", oninput: event => { fields[field] = event.target.value; } }))),
        el("div", { className: "actions" },
            button("Shop-Tab öffnen", command("OPEN_SHOP")),
            button("Shop-Tab einlesen", async () => {
                await message("COMPARE_CURRENT_PAGE");
                await refresh();
            }),
            button("Korrektur speichern", async () => {
                await message("SAVE_MANUAL_RESULT", { entryId: entry.entryId,
                    data: { ...fields, extractor: "manual", netPrice: fields.netPrice === "" || fields.netPrice == null ? null : Number(String(fields.netPrice).replace(",", ".")) },
                    mapping: { targetSku: fields.targetSku, productUrl: fields.productUrl } });
                jobEditorId = null;
                await refresh();
            }, { className: "primary" })));
}

function renderQueue() {
    const drafts = state.drafts || [];
    const panel = $("queue");
    replace(panel, el("h1", {}, "Prüfliste"),
        ...drafts.map(draft => {
            const ready = ["ready", "failed", "transferring"].includes(draft.status);
            const label = draft.values.name || draft.values.sku || "Unvollständiger Entwurf";
            const checkbox = ready ? el("input", { type: "checkbox", "aria-label": `${label} auswählen`, checked: selected.has(draft.id),
                onchange: event => { if (event.target.checked) selected.add(draft.id); else selected.delete(draft.id);
                    $("transfer-selected").disabled = !state.canEdit || selected.size === 0 || transferInProgress; } }) : el("span");
            return el("div", { className: "card queue-entry" }, checkbox,
                el("div", {}, button(label, () => openDraft(draft), { className: "link" }),
                    el("p", { className: "muted" }, `${supplierName(draft.supplierId)} · ${draft.result && draft.status === "done" ? LABELS[draft.result.status] : LABELS[draft.status] || draft.status}`),
                    draft.error ? el("p", { className: "warning" }, draft.error) : null),
                button("×", async () => {
                    await message("ASSISTANT_REMOVE", { id: draft.id });
                    selected.delete(draft.id);
                    await refresh();
                }, { "aria-label": `Entwurf entfernen: ${label}`, disabled: draft.status === "transferring" && transferInProgress }));
        }),
        drafts.length ? button("Ausgewählte übertragen", async () => {
            transferInProgress = true;
            renderQueue();
            try {
                feedback("Carpenters verarbeitet die ausgewählten Artikel …");
                const ids = [...selected];
                const result = await message("ASSISTANT_TRANSFER", { ids });
                selected = new Set(result.drafts.filter(item => ids.includes(item.id) && item.status !== "done").map(item => item.id));
                const complete = result.drafts.filter(item => ids.includes(item.id) && item.status === "done").length;
                feedback(`${complete} von ${ids.length} Einträgen übertragen.`, complete < ids.length);
            } finally { transferInProgress = false; await refresh(); }
        }, { id: "transfer-selected", className: "primary", disabled: !state.canEdit || selected.size === 0 || transferInProgress }) : null,
        !drafts.length && !state.job ? el("p", { className: "muted" }, "Noch keine Artikel zur Prüfung vorgemerkt.") : null,
        renderBatch(state.job));
}

function renderCatalog() {
    const panel = $("catalog");
    const items = el("div", { className: "stack", id: "catalog-results", "aria-live": "polite" });
    const input = el("input", { type: "search", placeholder: "Name, Artikelnummer oder Lieferant", "aria-label": "Katalog durchsuchen", value: search.q,
        oninput: event => { search.q = event.target.value; search.page = 0; void run(() => loadCatalog(items, true)); } });
    replace(panel, el("h1", {}, "Katalog"), input,
        shopOption("Nach Lieferant filtern", search.supplierId, value => {
            search.supplierId = value;
            search.page = 0;
            void run(() => loadCatalog(items));
        }), items);
    void run(() => loadCatalog(items));
}

async function loadCatalog(container, debounce = false) {
    const id = ++searchSequence;
    if (!state.connected) {
        replace(container, el("p", { className: "muted" }, "Öffne den Einkauf in Carpenters, um den Katalog zu durchsuchen."));
        return;
    }
    if (debounce) await new Promise(resolve => setTimeout(resolve, 200));
    if (id !== searchSequence) return;
    const result = await message("ASSISTANT_SEARCH", { payload: { ...search } });
    if (id !== searchSequence || !container.isConnected) return;
    replace(container, ...result.items.map(article => el("article", { className: "card stack" },
        el("strong", {}, article.name),
        el("small", {}, [article.supplierName, article.sku, `${article.netPrice} € / ${article.unit}`, article.category,
            article.groupName, `${article.attachmentCount} Anhänge`].filter(Boolean).join(" · ")),
        article.checkedAt ? el("small", {}, `Geprüft am ${new Date(article.checkedAt).toLocaleDateString("de-DE")}`) : null,
        link("Produktquelle", article.sourceUrl),
        el("div", { className: "actions" },
            button("In Carpenters öffnen", () => message("ASSISTANT_OPEN_CP", { articleId: article.id }), { className: "link" }),
            article.supplierId && state.canEdit ? button("Aus Seite ergänzen", () => startDraft({ capture: true, article })) : null))),
        !result.items.length ? el("p", { className: "muted" }, "Keine Shopartikel gefunden.") : null,
        el("div", { className: "actions" },
            search.page > 0 ? button("Zurück", () => { search.page--; return loadCatalog(container); }) : null,
            result.hasMore ? button("Weiter", () => { search.page++; return loadCatalog(container); }) : null));
}

document.querySelectorAll("nav button").forEach(control => {
    control.addEventListener("click", () => void run(() => changeTab(control.dataset.tab)));
});
$("settings-toggle").addEventListener("click", () => void run(async () => {
    if (editor?.dirty) await saveEditor(false, { quiet: true });
    settingsOpen = !settingsOpen;
    render();
}));
browser.runtime.onMessage.addListener(update => {
    if (update?.type === "STATE_UPDATED") {
        void run(() => refresh(!(tab === "capture" && editor) && tab !== "catalog"));
    }
    if (update?.type === "ASSISTANT_ATTACHMENT_ADDED") {
        void run(async () => {
            await refresh(false);
            if (update.scopeKey !== state.scopeKey) return;
            const draft = state.drafts.find(item => item.id === update.id);
            if (draft && editor?.draft.id === draft.id) {
                editor.draft.attachments = draft.attachments;
                renderCapture();
            } else if (draft) openDraft(draft);
        });
    }
});
void run(() => refresh());
