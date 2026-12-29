(() => {
    "use strict";

    if (globalThis.__carpentersProductFetchShopPageLoaded) return;
    globalThis.__carpentersProductFetchShopPageLoaded = true;

    const normalizeSku = value => String(value || "").replace(/[^\p{L}\p{N}]/gu, "").toLocaleLowerCase("de");
    const cleanArticleNumber = value => {
        const text = String(value || "")
            .replace(/\u00a0/g, " ")
            .replace(/^\s*(?:Art(?:ikel)?\.?\s*[-–—]?\s*Nr\.?|Artikelnummer)\s*:?\s*/i, "")
            .replace(/\s*(?:Artikelnummer\s+)?kopiert\b[\s\S]*$/i, "")
            .trim();
        const token = text.match(/[\p{L}\p{N}]+(?:[.\-/][\p{L}\p{N}]+)+|[\p{L}\p{N}]{4,}/u)?.[0];
        return token || text.split(/\s+/)[0] || "";
    };
    const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
    const visible = element => Boolean(element && (element.offsetWidth || element.offsetHeight || element.getClientRects().length));
    const visiblePasswordField = () => [...document.querySelectorAll("input[type='password'], input[autocomplete='current-password']")].some(visible);
    const visibleLoginLink = () => [...document.querySelectorAll("a[href*='account/login' i], a[href*='/login/' i], a[href*='signin' i], a[href*='anmelden' i]")]
        .find(link => visible(link) && /anmelden|login|konto/i.test(link.textContent || link.getAttribute("aria-label") || ""));

    const pageHasChallenge = () => (
        /just a moment|einen moment|security check/i.test(document.title) ||
        Boolean(document.querySelector("#challenge-running, #challenge-form, iframe[src*='challenges.cloudflare.com']"))
    );

    const waitForChallenge = async () => {
        for (let attempt = 0; attempt < 180 && pageHasChallenge(); attempt += 1) await sleep(500);
        if (pageHasChallenge()) throw new Error("Die Sicherheitsprüfung wurde nicht innerhalb von 90 Sekunden abgeschlossen");
    };

    const productObjects = () => [...document.querySelectorAll('script[type="application/ld+json"]')]
        .flatMap(script => {
            try {
                const flatten = value => {
                    if (Array.isArray(value)) return value.flatMap(flatten);
                    if (!value || typeof value !== "object") return [];
                    return [value, ...flatten(value["@graph"]), ...flatten(value.itemListElement), ...flatten(value.mainEntity), ...flatten(value.item)];
                };
                return flatten(JSON.parse(script.textContent || ""));
            } catch { return []; }
        })
        .filter(item => {
            const types = Array.isArray(item?.["@type"]) ? item["@type"] : [item?.["@type"]];
            return types.some(type => /(?:^|[/:#])product$/i.test(String(type || "")));
        });

    const content = selector => document.querySelector(selector)?.getAttribute("content") || "";
    const text = selectors => selectors.map(selector => document.querySelector(selector)?.textContent?.trim()).find(Boolean) || "";
    const priceNumber = value => {
        if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
        const raw = String(value ?? "").replace(/\u00a0/g, " ").trim();
        if (!raw) return null;
        const numberPattern = "-?\\d{1,3}(?:[. '\\s]\\d{3})*(?:,\\d{1,4})|-?\\d+(?:[.,]\\d{1,4})?";
        const currencyAfter = raw.match(new RegExp(`(${numberPattern})\\s*(?:€|EUR)`, "i"));
        const currencyBefore = raw.match(new RegExp(`(?:€|EUR)\\s*(${numberPattern})`, "i"));
        const plain = raw.match(new RegExp(`(${numberPattern})`, "i"));
        const token = (currencyAfter || currencyBefore || plain)?.[1];
        if (!token) return null;
        let normalized = token.replace(/[ '\s]/g, "");
        if (normalized.includes(",")) normalized = normalized.replace(/\./g, "").replace(",", ".");
        else if (/^-?\d{1,3}(?:\.\d{3})+$/.test(normalized)) normalized = normalized.replace(/\./g, "");
        const number = Number(normalized);
        return Number.isFinite(number) && number >= 0 ? number : null;
    };

    const extractPrice = offers => {
        const candidates = [];
        const add = (value, score, source, context = "") => {
            const price = priceNumber(value);
            if (price === null) return;
            const words = `${context} ${value}`.toLocaleLowerCase("de");
            let weightedScore = score;
            if (/netto|net price|kundenpreis|ihr preis|einkaufspreis/.test(words)) weightedScore += 80;
            if (/brutto|uvp|listenpreis|statt/.test(words)) weightedScore -= 35;
            candidates.push({ value: price, score: weightedScore, source });
        };

        add(offers?.price ?? offers?.lowPrice, 10, "structured", "schema.org offer");
        add(content('meta[itemprop="price"]'), 25, "meta", "itemprop price");
        add(content('meta[property="product:price:amount"]'), 25, "meta", "product price");

        const bodyText = document.body?.innerText || "";
        const netPatterns = [
            /(?:netto(?:preis)?|kundenpreis|ihr preis|einkaufspreis)[^\d€]{0,60}(\d[\d. '\u00a0]*(?:,\d{1,4})?)\s*(?:€|EUR)/i,
            /(\d[\d. '\u00a0]*(?:,\d{1,4})?)\s*(?:€|EUR)[^\n]{0,35}(?:netto|kundenpreis|ihr preis)/i,
            /(\d[\d. '\u00a0]*(?:,\d{1,4})?)\s*(?:€|EUR)[\s\S]{0,140}(?:netto|kundenpreis|ihr preis)/i
        ];
        for (const pattern of netPatterns) {
            const match = bodyText.match(pattern);
            if (match) add(match[0], 120, "net-text", match[0]);
        }

        const priceSelectors = [
            '[itemprop="price"]',
            '[data-testid*="price" i]',
            '[data-test*="price" i]',
            '[data-qa*="price" i]',
            '[data-price]',
            '[class*="net-price" i]',
            '[class*="netprice" i]',
            '[class*="customer-price" i]',
            '[class*="price-value" i]',
            '[class*="product-price" i]',
            '[class*="price" i]',
            '[id*="price" i]'
        ];
        const seen = new Set();
        for (const element of document.querySelectorAll(priceSelectors.join(","))) {
            if (seen.has(element) || !visible(element)) continue;
            seen.add(element);
            const value = element.getAttribute("content") ||
                element.getAttribute("data-price") ||
                element.getAttribute("data-value") ||
                element.getAttribute("aria-label") ||
                element.textContent;
            const context = `${element.id} ${element.className || ""} ${element.parentElement?.textContent?.slice(0, 180) || ""}`;
            const baseScore = element.matches('[itemprop="price"], [data-price], [data-testid*="price" i], [data-test*="price" i], [data-qa*="price" i]') ? 55 : 40;
            add(value, baseScore, "visible-dom", context);
        }
        return candidates.sort((left, right) => right.score - left.score)[0] || { value: null, score: 0, source: "missing" };
    };

    const pageArticleIdentifiers = products => {
        const identifiers = [];
        const add = (value, source) => {
            const raw = cleanArticleNumber(value);
            const normalized = normalizeSku(raw);
            if (normalized && !identifiers.some(item => item.normalized === normalized)) {
                identifiers.push({ raw, normalized, source });
            }
        };
        // Only the first structured product belongs to the current detail page.
        // Further Product entries can be component articles from a bill of materials.
        const pageProduct = products[0];
        add(pageProduct?.sku, "structured-sku");
        add(pageProduct?.productID, "structured-product-id");
        add(pageProduct?.mpn, "structured-mpn");
        const url = new URL(window.location.href);
        for (const parameter of ["MasterSKU", "mastersku", "SKU", "sku", "ArticleNumber"]) {
            add(url.searchParams.get(parameter), `url-${parameter}`);
        }
        for (const match of url.pathname.matchAll(/\/(\d{6,})(?:\/|$)/g)) add(match[1], "url-article-number");

        const bodyText = document.body?.innerText || document.body?.textContent || "";
        const explicitArticlePattern = /Art(?:ikel)?\.?\s*[-–—]?\s*Nr\.?\s*:?\s*([A-Z0-9][A-Z0-9.\-/]{2,})/gi;
        const genericArticlePattern = /Artikelnummer\s*:?\s*([A-Z0-9][A-Z0-9.\-/]{2,})/gi;
        for (const match of bodyText.matchAll(explicitArticlePattern)) add(cleanArticleNumber(match[1]), "visible-article-number");
        for (const match of bodyText.matchAll(genericArticlePattern)) add(cleanArticleNumber(match[1]), "visible-generic-number");
        const articleElement = document.querySelector([
            '[itemprop="sku"]',
            '[data-testid*="article-number" i]',
            '[data-test*="article-number" i]',
            '[class*="article-number" i]',
            '[class*="articleNumber" i]'
        ].join(","));
        if (articleElement) add(cleanArticleNumber(articleElement.getAttribute("content") || articleElement.textContent), "article-element");
        return identifiers;
    };

    const extractUnit = () => {
        const bodyText = document.body?.innerText || document.body?.textContent || "";
        const afterPrice = bodyText.match(/(?:€|EUR)\s*(?:pro|je)\s*[^\n(]{0,40}\(([A-ZÄÖÜ]{1,8})\)/i);
        return afterPrice?.[1] || "Stk.";
    };

    const isHaefelePage = () => /(^|\.)(?:haefele\.de|haefele\.com|hafele\.com)$/i.test(window.location.hostname);
    const limited = (value, limit) => typeof value === "string" ? value.trim().slice(0, limit) : "";

    const httpsUrl = (value, { keepQuery = false } = {}) => {
        if (typeof value !== "string" || !value || value.length > 2048) return "";
        try {
            const url = new URL(value, window.location.href);
            if (url.protocol !== "https:" || url.username || url.password || url.port ||
                !url.hostname.includes(".") || /^(?:\d+\.){3}\d+$/.test(url.hostname) ||
                /\.(?:localhost|local|internal|lan|home|onion|arpa)\.?$/i.test(url.hostname)) return "";
            url.hash = "";
            if (!keepQuery) url.search = "";
            return url.href;
        } catch { return ""; }
    };

    const usableImage = value => httpsUrl(typeof value === "string" ? value : value?.url || value?.contentUrl);
    const imageList = value => (Array.isArray(value) ? value : [value]).map(usableImage).filter(Boolean);
    const itemValue = element => element?.getAttribute("content") || element?.getAttribute("href") || element?.textContent?.trim() || "";
    const localizedAmount = value => {
        if (typeof value === "number") return value >= 0 && Number.isFinite(value) ? value : null;
        const label = String(value ?? "");
        const amount = /-?\d+(?:[.,'\u00a0 ]\d{3})*(?:[.,]\d{1,2})?/u;
        const currency = "(?:€|EUR|CHF|USD|GBP|PLN|SEK|NOK)";
        const token = label.match(new RegExp(`(${amount.source})\\s*${currency}`, "iu"))?.[1] ||
            label.match(new RegExp(`${currency}\\s*(${amount.source})`, "iu"))?.[1] ||
            label.match(amount)?.[0];
        if (!token || token.startsWith("-")) return null;
        const digits = token.replace(/['\u00a0 ]/gu, "");
        const normalized = /[.,]\d{1,2}$/.test(digits)
            ? digits.slice(0, digits.search(/[.,]\d{1,2}$/)).replace(/[.,]/g, "") + "." + digits.split(/[.,]/).at(-1)
            : digits.replace(/[.,]/g, "");
        return Number(normalized);
    };

    const normalizeUnit = value => {
        const unit = limited(value, 50).toLowerCase();
        if (/(?:^|\b)(?:stk\.?|stück|piece|pce|c62|h87)(?:$|\b)/i.test(unit)) return "Stk.";
        if (/^(?:m²|m2|qm|mtk|quadratmeter)$/i.test(unit)) return "m²";
        if (/^(?:m|lfm|mtr|meter|laufmeter)$/i.test(unit)) return "m";
        if (/^(?:kg|kgm|kilogramm)$/i.test(unit)) return "kg";
        if (/^(?:paket|packung|pack|pkg)$/i.test(unit)) return "Packung";
        if (/^(?:rol|rolle|roll)$/i.test(unit)) return "Rolle";
        return "";
    };

    const genericPrice = (product, root) => {
        const candidates = [];
        const add = (value, source, { context = "", currency = "", tax, unit = "", tier = false } = {}) => {
            const amount = localizedAmount(value);
            if (value === "" || amount === null || amount > 9999999999.99) return;
            const label = `${value} ${context}`;
            const gross = /\bbrutto\b|(?:inkl\.?|incl\.?)\s*(?:der\s*)?(?:mwst|ust|vat)/i.test(label) || tax === true || tax === "true";
            const net = /\bnetto(?:preis)?\b|\bnet price\b|(?:zzgl\.?|excl\.?)\s*(?:der\s*)?(?:mwst|ust|vat)/i.test(label) || tax === false || tax === "false";
            const packaging = /\b(?:vpe|pack(?:ung|age)?|gebinde|karton)\b/i.test(label) || unit === "Packung";
            const tiered = tier || /(?:\bab\s+\d+\s*(?:stk|stück|pack)|staffel|\bmindestmenge\b)/i.test(label);
            const resolvedUnit = unit || normalizeUnit(label.match(/(?:€|EUR)\s*(?:\/|pro|je)\s*(m²|m2|lfm|meter|m|kg|stk\.?|stück|rolle|packung)(?![\p{L}\p{N}])/iu)?.[1]);
            const type = gross === net ? "unbekannt" : gross ? "brutto" : "netto";
            const currencyCode = String(currency || label.match(/\b(?:EUR|CHF|USD|GBP|PLN|SEK|NOK)\b/i)?.[0] || (label.includes("€") ? "EUR" : "")).toUpperCase();
            candidates.push({ amount, source, currency: currencyCode, type, unit: resolvedUnit, packaging, tiered,
                safe: type === "netto" && currencyCode === "EUR" && Boolean(resolvedUnit) && !packaging && !tiered });
        };
        const offers = Array.isArray(product?.offers) ? product.offers : [product?.offers].filter(Boolean);
        for (const offer of offers.slice(0, 15)) {
            const specifications = Array.isArray(offer?.priceSpecification) ? offer.priceSpecification : [offer?.priceSpecification].filter(Boolean);
            if (specifications.length) {
                for (const spec of specifications.slice(0, 15)) {
                    const quantity = spec.referenceQuantity || spec.eligibleQuantity;
                    add(spec.price, "JSON-LD", {
                        currency: spec.priceCurrency || offer.priceCurrency, tax: spec.valueAddedTaxIncluded ?? offer.valueAddedTaxIncluded,
                        context: limited(spec.description || spec.name, 240), unit: normalizeUnit(quantity?.unitCode || quantity?.unitText),
                        tier: Number(quantity?.value || quantity?.minValue || 1) !== 1 || offer.eligibleQuantity != null
                    });
                }
            } else add(offer?.price ?? offer?.lowPrice, "JSON-LD", {
                currency: offer?.priceCurrency, tax: offer?.valueAddedTaxIncluded,
                unit: normalizeUnit(offer?.unitCode || offer?.unitText),
                tier: offer?.eligibleQuantity != null || offer?.lowPrice != null || offers.length > 1
            });
        }
        const currency = itemValue(root?.querySelector('[itemprop="priceCurrency"]')) || content('meta[property="product:price:currency"]');
        const selectors = '[itemprop="price"], [data-price], [class*="product-price" i], [class*="net-price" i], [class*="netprice" i], [class*="netto" i]';
        for (const element of [...(root?.querySelectorAll(selectors) || [])].slice(0, 24)) {
            const parent = element.parentElement?.textContent?.trim() || "";
            const context = parent.length <= 160 ? parent : "";
            const offer = element.closest('[itemprop="offers"], [itemtype*="schema.org/Offer"]');
            const offerUnit = normalizeUnit(itemValue(offer?.querySelector('[itemprop="unitCode"], [itemprop="unitText"]')));
            const tax = itemValue(offer?.querySelector('[itemprop="valueAddedTaxIncluded"]'));
            add(element.getAttribute("content") || element.textContent?.trim() || element.getAttribute("data-price"), "Produktbereich", {
                context: `${element.className || ""} ${context}`,
                currency: itemValue(offer?.querySelector('[itemprop="priceCurrency"]')) || currency,
                tax, unit: offerUnit, tier: Boolean(offer?.querySelector('[itemprop="eligibleQuantity"]'))
            });
        }
        add(content('meta[property="product:price:amount"]'), "Meta", { currency });
        const safe = candidates.filter(item => item.safe);
        const distinct = new Set(safe.map(item => `${item.amount}:${item.unit}`));
        const firstPrice = safe[0] || candidates[0] || null;
        return { candidate: firstPrice, safe: distinct.size === 1 && !candidates.some(item => item.tiered), conflict: distinct.size > 1 };
    };

    const extractGeneric = (expectedSku, allowMismatch) => {
        const products = productObjects();
        const root = document.querySelector('[itemtype*="schema.org/Product"], [data-testid*="product-detail" i], .product-detail') ||
            document.querySelector("main");
        const metaTitle = content('meta[property="og:title"]');
        const normalizedPage = httpsUrl(window.location.href);
        const onPage = products.filter(product => httpsUrl(product.url || product.mainEntityOfPage?.["@id"]) === normalizedPage);
        const product = (onPage.length === 1 && onPage[0]) || (products.length === 1 && products[0]) || null;
        const skuElement = root?.querySelector('[itemprop="sku"], [data-article-number], [class*="article-number" i]');
        const rootText = (root?.innerText || root?.textContent || "").slice(0, 80000);
        const visibleSku = skuElement?.getAttribute("data-article-number") || itemValue(skuElement) ||
            rootText.match(/(?:Artikelnummer|Art(?:ikel)?\.?\s*[-–]?\s*Nr\.?|SKU)\s*[:#]?\s*([\p{L}\p{N}][\p{L}\p{N}./_-]{1,119})/iu)?.[1];
        const ids = [[limited(product?.sku, 120), "JSON-LD"], [visibleSku && cleanArticleNumber(visibleSku), "Produktbereich"]]
            .filter(([value]) => normalizeSku(value));
        const conflict = new Set(ids.map(([value]) => normalizeSku(value))).size > 1;
        const sku = conflict ? "" : limited(ids[0]?.[0], 120);
        const isProduct = Boolean(product || visibleSku || /\bproduct\b/i.test(content('meta[property="og:type"]')) ||
            root?.matches('[itemtype*="schema.org/Product"], [data-testid*="product-detail" i], .product-detail'));
        if (!isProduct || (!allowMismatch && (!sku || normalizeSku(sku) !== normalizeSku(expectedSku)))) return null;

        const field = (value, source, confidence = "mittel") => ({ value, source, confidence });
        const DOMName = itemValue(root?.querySelector('[itemprop="name"], h1')) || text(["h1"]);
        const name = limited(product?.name || metaTitle || DOMName, 500);
        const DOMDescription = itemValue(root?.querySelector('[itemprop="description"], [class*="product-description" i]'));
        const description = limited(product?.description || DOMDescription || content('meta[name="description"]'), 20000);
        const structuredImages = imageList(product?.image);
        const metaImage = usableImage(content('meta[property="og:image"]'));
        const DOMImage = usableImage(root?.querySelector('[itemprop="image"], [class*="gallery" i] img[src]')?.getAttribute("src"));
        const imageUrl = structuredImages[0] || metaImage || DOMImage || "";
        const price = genericPrice(product, root);
        const warnings = [];
        if (conflict || (products.length > 1 && !product)) warnings.push("Mehrere Artikelnummern gefunden. Bitte die richtige Nummer prüfen.");
        if (price.conflict) warnings.push("Widersprüchliche Nettopreise gefunden.");
        if (price.candidate && !price.safe) {
            const candidate = price.candidate;
            warnings.push(`Preisvorschlag: ${candidate.amount} ${candidate.currency || "(Währung offen)"} · ${candidate.type}${candidate.packaging ? " · Verpackung" : ""}${candidate.tiered ? " · Staffel/Menge" : ""}. Bitte Preis und Einheit prüfen.`);
        }
        const unit = price.candidate?.unit || "";
        const fields = {
            sku: field(sku, ids[0]?.[1] || "", sku ? "hoch" : "offen"),
            name: field(name, product?.name ? "JSON-LD" : metaTitle ? "Open Graph" : "Produktbereich"),
            description: field(description, product?.description ? "JSON-LD" : DOMDescription ? "Produktbereich" : "Meta"),
            imageUrl: field(imageUrl, structuredImages.length ? "JSON-LD" : metaImage ? "Open Graph" : "Produktbereich"),
            unit: field(unit, price.candidate?.source || ""),
            netPrice: { ...field(price.safe ? price.candidate.amount : null, price.candidate?.source || "", price.safe ? "hoch" : "offen"),
                currency: price.candidate?.currency, priceType: price.candidate?.type, unit }
        };
        return { name, description, imageUrl, unit, netPrice: fields.netPrice.value, productSku: sku, productUrl: normalizedPage,
            priceSource: price.candidate?.source, priceConfidence: price.safe ? 100 : 0, extractor: "generic",
            observedAt: new Date().toISOString(), fields, warnings };
    };

    const extractProduct = (expectedSku, { allowMismatch = false } = {}) => {
        if (!isHaefelePage()) return extractGeneric(expectedSku, allowMismatch);
        const expected = normalizeSku(expectedSku);
        const products = productObjects();
        const identifiers = pageArticleIdentifiers(products);
        const pageIdentifiers = new Set(identifiers.map(item => item.normalized));
        const product = products.find(item => (
            [item.sku, item.productID, item.mpn].map(normalizeSku).filter(Boolean).some(value => pageIdentifiers.has(value))
        )) || products[0];
        const offers = Array.isArray(product?.offers) ? product.offers[0] : product?.offers;
        const urlArticleIdentifier = identifiers.filter(item => item.source === "url-article-number").at(-1);
        const visibleIdentifier = identifiers.find(item => item.source === "visible-article-number" && !/^p[-.]?\d/i.test(item.raw)) ||
            identifiers.find(item => item.source === "article-element" && !/^p[-.]?\d/i.test(item.raw));
        const structuredIdentifier = identifiers.find(item => item.source.startsWith("structured-"));
        const sku = String(urlArticleIdentifier?.raw || visibleIdentifier?.raw || structuredIdentifier?.raw || identifiers[0]?.raw || product?.sku || product?.productID || product?.mpn || "").trim();
        if (!allowMismatch && (!likelyProductPage() || !identifiers.some(item => item.normalized === expected))) return null;
        if (allowMismatch && !product && identifiers.length === 0) return null;
        const name = String(product?.name || content('meta[property="og:title"]') || text(["h1", '[itemprop="name"]']) || "").trim();
        if (!name) return null;
        const rawImage = typeof product?.image === "object" && !Array.isArray(product.image)
            ? product.image.url || product.image.contentUrl
            : Array.isArray(product?.image) ? product.image[0] : product?.image;
        const imageElement = document.querySelector('[itemprop="image"], main img[src], .product-detail img[src]');
        const price = extractPrice(offers);
        return {
            name,
            description: String(product?.description || content('meta[name="description"]') || text([
                '[itemprop="description"]', '[class*="product-description"]'
            ]) || "").trim(),
            imageUrl: String(rawImage || content('meta[property="og:image"]') || imageElement?.src || "").trim(),
            netPrice: price.value,
            unit: extractUnit(),
            productSku: sku,
            productUrl: window.location.href,
            extractor: "haefele",
            priceConfidence: price.score,
            priceSource: price.source
        };
    };

    const likelyProductPage = () => (
        /\/(?:produkt|product)\//i.test(window.location.pathname) ||
        productObjects().length > 0 ||
        Boolean(document.querySelector("h1") && /(?:Art(?:ikel)?\.?\s*-?\s*Nr\.?|Artikelnummer)\s*:?\s*[A-Z0-9]/i.test(document.body?.innerText || "")) ||
        Boolean(document.querySelector('[itemtype*="schema.org/Product"], [data-testid*="product-detail" i], [class*="product-detail" i]'))
    );

    const waitForCompleteProduct = async (expectedSku, { allowMismatch = false, timeout = 15000 } = {}) => {
        const startedAt = Date.now();
        let best = null;
        let stablePrice = null;
        let stableSince = 0;
        const requiresVisiblePrice = isHaefelePage();
        while (Date.now() - startedAt < timeout) {
            const current = extractProduct(expectedSku, { allowMismatch });
            if (current) {
                if (!requiresVisiblePrice && Date.now() - startedAt >= 1000) return current;
                if (!best || current.priceConfidence >= best.priceConfidence) best = current;
                else best = {
                    ...current,
                    netPrice: best.netPrice,
                    priceConfidence: best.priceConfidence,
                    priceSource: best.priceSource
                };
                if (current.netPrice !== null && (current.priceConfidence >= 40 || !requiresVisiblePrice)) {
                    if (stablePrice !== current.netPrice) {
                        stablePrice = current.netPrice;
                        stableSince = Date.now();
                    }
                    const minimumPageTimeReached = Date.now() - startedAt >= 5000;
                    if (minimumPageTimeReached && Date.now() - stableSince >= 700) return best;
                }
            }
            await sleep(250);
        }
        return best;
    };

    const sendItemResult = (entry, payload) => browser.runtime.sendMessage({
        type: "ITEM_RESULT",
        entryId: entry.entryId,
        ...payload
    });

    const exactProductLink = sku => {
        const expected = normalizeSku(sku);
        return [...document.querySelectorAll("main a[href], a[href*='/product/'], a[href*='/produkt/']")].find(link => {
            const candidate = normalizeSku(`${link.textContent || ""} ${link.getAttribute("href") || ""}`);
            return candidate.includes(expected) && visible(link);
        });
    };

    const searchInput = () => [...document.querySelectorAll([
        "input[type='search']",
        "input[name='query']",
        "input[name*='search' i]",
        "input[placeholder*='Suche' i]"
    ].join(","))].find(visible);

    const processItem = async ({ entry, phase }) => {
        try {
            await waitForChallenge();
            if (visiblePasswordField()) {
                await browser.runtime.sendMessage({ type: "LOGIN_REQUIRED" });
                for (let attempt = 0; attempt < 600 && visiblePasswordField(); attempt += 1) await sleep(1000);
                if (visiblePasswordField()) {
                    await sendItemResult(entry, { ok: false, error: "Die Shop-Anmeldung wurde nicht innerhalb von zehn Minuten abgeschlossen" });
                    return;
                }
                await processItem({ entry, phase: "home" });
                return;
            }
            const loginLink = phase === "home" ? visibleLoginLink() : null;
            if (loginLink) {
                await browser.runtime.sendMessage({ type: "NAVIGATING", phase: "login" });
                loginLink.click();
                await sleep(1500);
                await processItem({ entry, phase: "login" });
                return;
            }
            await sleep(500);
            const lookupSku = entry.lookupSku || entry.sku;
            let product = extractProduct(lookupSku);
            if (product || phase === "product" || likelyProductPage()) {
                product = await waitForCompleteProduct(lookupSku);
            }
            if (product) {
                await sendItemResult(entry, { ok: true, data: product });
                return;
            }
            if (phase === "product") {
                await sendItemResult(entry, { ok: false, error: "Die Produktseite enthält keine eindeutigen Artikeldaten" });
                return;
            }
            let link = exactProductLink(lookupSku);
            if (!link && phase === "search-results") {
                const resultDeadline = Date.now() + 10000;
                while (Date.now() < resultDeadline && !link) {
                    const lateProduct = extractProduct(lookupSku);
                    if (lateProduct || likelyProductPage()) {
                        product = await waitForCompleteProduct(lookupSku);
                        if (product) {
                            await sendItemResult(entry, { ok: true, data: product });
                            return;
                        }
                    }
                    link = exactProductLink(lookupSku);
                    if (!link) await sleep(250);
                }
            }
            if (link) {
                await browser.runtime.sendMessage({ type: "NAVIGATING", phase: "product" });
                link.click();
                await sleep(1500);
                await processItem({ entry, phase: "product" });
                return;
            }
            if (phase === "search-results") {
                await sendItemResult(entry, { ok: false, error: "Kein eindeutiger Shop-Artikel zur Artikelnummer gefunden" });
                return;
            }
            const input = searchInput();
            if (!input) {
                await sendItemResult(entry, { ok: false, error: "Shop-Suchfeld wurde nicht gefunden" });
                return;
            }
            input.focus();
            input.value = String(entry.lookupSku || entry.sku).trim();
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("change", { bubbles: true }));
            await browser.runtime.sendMessage({ type: "NAVIGATING", phase: "search-results" });
            const form = input.closest("form");
            if (form?.requestSubmit) form.requestSubmit();
            else input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
            await sleep(1500);
            await processItem({ entry, phase: "search-results" });
        } catch (error) {
            await sendItemResult(entry, { ok: false, error: error.message || "Shopseite konnte nicht verarbeitet werden" });
        }
    };

    const attachmentCandidates = () => {
        const candidates = new Map();
        const add = (value, label, explicitType) => {
            const url = httpsUrl(value, { keepQuery: true });
            if (!url || candidates.has(url) || candidates.size >= 45) return;
            const path = new URL(url).pathname;
            const extension = path.split(".").at(-1).toLowerCase();
            const fileName = path.split("/").at(-1);
            const name = limited(label || fileName, 240) || "Herstellerlink";
            const type = explicitType ||
                (/^(?:png|jpe?g|gif|webp)$/.test(extension) ? "image" :
                    extension === "pdf" ? (/montage|anleitung|install/i.test(name) ? "manual" : "pdf") :
                        /^(?:step|stp|dxf|dwg|iges|igs|skp|ifc|stl|zip)$/.test(extension) ? "cad" : "link");
            candidates.set(url, { url, name, fileName, type, direct: type !== "link" && /\.[a-z0-9]{2,5}$/i.test(path) });
        };

        const products = productObjects();
        const primary = products.find(product => httpsUrl(product.url) === httpsUrl(window.location.href)) ||
            (products.length === 1 ? products[0] : null);
        for (const image of (Array.isArray(primary?.image) ? primary.image : [primary?.image])) {
            add(typeof image === "string" ? image : image?.url || image?.contentUrl, "", "image");
        }
        add(content('meta[property="og:image"]'), "Produktbild", "image");
        const root = document.querySelector('[itemtype*="schema.org/Product"], .product-detail, main') || document.body;
        if (!root) return [];
        for (const image of [...root.querySelectorAll('[itemprop="image"], [class*="gallery" i] img[src], [class*="galerie" i] img[src]')].slice(0, 40)) {
            add(image.getAttribute("data-src") || image.getAttribute("src") || image.getAttribute("content"), image.getAttribute("alt"), "image");
        }
        for (const link of [...root.querySelectorAll("a[href]")].slice(0, 600)) {
            const href = link.getAttribute("href");
            const label = link.textContent?.trim() || link.getAttribute("title") || "";
            if (/datenschutz|privacy|cookies|agb|impressum|allgemeine geschäftsbedingungen/i.test(label + " " + href)) continue;
            const download = link.getAttribute("download");
            if (download !== null || /\.(?:png|jpe?g|gif|webp|pdf|stp|step|dxf|dwg|iges|igs|skp|ifc|stl|zip)(?:[?#]|$)/i.test(href) ||
                /\b(?:CAD|3D|STEP|DXF|Datenblatt|Montageanleitung|Maßzeichnung|Zertifikat)\b/i.test(label)) {
                add(href, download || label);
            }
        }
        return [...candidates.values()];
    };

    const downloadAttachment = async value => {
        const url = httpsUrl(value, { keepQuery: true });
        if (!url || new URL(url).origin !== window.location.origin) {
            throw new Error("Für diese Datei bitte den Hersteller-Tab öffnen oder die Datei manuell hochladen.");
        }
        const response = await fetch(url, { credentials: "same-origin", redirect: "error", signal: AbortSignal.timeout(30000) });
        if (!response.ok || !response.body) throw new Error("Datei ist im Händler-Tab nicht verfügbar.");
        const mimeType = response.headers.get("content-type")?.split(";")[0] || "application/octet-stream";
        if (mimeType.startsWith("text/html") || mimeType.includes("javascript")) throw new Error("Die URL liefert eine Webseite statt einer Datei.");
        const limit = 20 * 1024 * 1024;
        if (Number(response.headers.get("content-length")) > limit) throw new Error("Die Datei ist größer als 20 MB.");
        const reader = response.body.getReader();
        let size = 0;
        const chunks = [];
        try {
            for (;;) {
                const { done, value: chunk } = await reader.read();
                if (done) break;
                size += chunk.length;
                if (size > limit) throw new Error("Die Datei ist größer als 20 MB.");
                chunks.push(chunk);
            }
        } catch (error) {
            await reader.cancel().catch(() => {});
            throw error;
        }
        return { mimeType, bytes: await new Blob(chunks).arrayBuffer() };
    };

    let processing = false;
    browser.runtime.onMessage.addListener(message => {
        if (message?.type === "ATTACHMENT_CANDIDATES") return Promise.resolve(attachmentCandidates());
        if (message?.type === "SELECTED_TEXT") return Promise.resolve(String(window.getSelection?.() || "").slice(0, 20000));
        if (message?.type === "DOWNLOAD_ATTACHMENT") return downloadAttachment(message.url);
        if (message?.type === "CAPTURE_PAGE") {
            if (pageHasChallenge()) return Promise.resolve({ ok: false, error: "Bitte die Sicherheitsprüfung im Shop-Tab abschließen" });
            if (visiblePasswordField()) return Promise.resolve({ ok: false, error: "Bitte im Shop-Tab anmelden" });
            const read = isHaefelePage()
                ? waitForCompleteProduct("", { allowMismatch: true, timeout: 15000 })
                : Promise.resolve(extractGeneric("", true));
            return read.then(product => product
                ? { ok: true, data: product, productSku: product.productSku, productUrl: product.productUrl, attachments: attachmentCandidates() }
                : { ok: false, error: "Keine Produktdaten erkannt. Die Angaben können manuell erfasst werden.", attachments: attachmentCandidates() });
        }
        if (message?.type !== "PROCESS_ITEM" || processing) return;
        processing = true;
        void processItem(message).finally(() => { processing = false; });
    });
    void browser.runtime.sendMessage({ type: "PAGE_READY" });
})();
