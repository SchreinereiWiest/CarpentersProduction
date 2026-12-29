import { isIP } from "node:net";

export function shopWebUrl(value, { stripQuery = false } = {}) {
    if (typeof value !== "string" || value.length > 2048) return null;
    try {
        const url = new URL(value.trim());
        const host = url.hostname.replace(/\.$/, "");
        if (url.protocol !== "https:" || url.username || url.password || url.port ||
            !host.includes(".") || isIP(host) || host === "localhost" ||
            /\.(?:localhost|local|internal|lan|home|onion|arpa)$/i.test(host)) return null;
        url.hostname = host;
        url.hash = "";
        if (stripQuery) url.search = "";
        return url;
    } catch { return null; }
}

export const shopDomain = value => {
    if (typeof value !== "string") return null;
    const url = shopWebUrl(value.includes("://") ? value : `https://${value}`);
    return url?.pathname === "/" && !url.search ? url.hostname : null;
};

export const supplierHosts = supplier => [
    shopWebUrl(supplier.shopUrl)?.hostname,
    ...(supplier.shopDomains || []).map(shopDomain)
].filter(Boolean);

export const supplierMatchesUrl = (supplier, url) => supplierHosts(supplier)
    .some(host => url.hostname === host || url.hostname.endsWith(`.${host}`));
