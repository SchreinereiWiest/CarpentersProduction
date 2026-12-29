import { useSearchParams } from "react-router";
import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import SideBar from "../../shared/components/sideBar.jsx";
import { useAuth } from "../../app/providers/AuthContext.js";
import {
    addArticleToProcurement,
    createArticleId,
    createCatalogPayload,
    createProcurementPayload,
    normalizeCatalog,
    normalizeProcurementDocument,
    normalizeShopSettings
} from "@Engine/procurement/procurement.js";
import {
    activateArticleArchiveEntry,
    createArticleArchiveEntry,
    createPurchaseList,
    deleteArticleArchiveEntry,
    deletePurchaseList,
    loadArticleArchive,
    loadArticleCatalog,
    loadNonProjectPurchases,
    loadPurchaseLists,
    loadProcurementCatalog,
    loadProjectProcurement,
    loadShopSettings,
    loadShopImageUrl,
    processNonProjectPurchases,
    releasePurchaseList,
    saveProcurementCatalog,
    saveArticleCatalog,
    saveProjectProcurement,
    updateArticleArchiveEntry,
    updatePurchaseList,
    uploadShopImage,
    fetchArticleCatalogShopData,
    saveBrowserExtensionResults
} from "./procurementApi.js";
import {
    ArticleModal,
    GroupArticlesModal,
    GroupModal,
    ShopArticle,
    ShopGroup
} from "./shopComponents.jsx";
import {
    ArticleArchiveModal,
    ArticleArchiveView,
    PurchaseListModal,
    PurchaseListsView
} from "./purchasingExtensions.jsx";
import ArticleCatalogView, { StorageArticleCatalogView } from "./articleCatalog.jsx";
import ShopFetchSelectionModal from "./shopFetchSelectionModal.jsx";
import { formatShopFetchFailures } from "./shopFetchReport.js";
import {
    configureAvFirefoxExtension,
    fetchWithAvFirefoxExtension,
    subscribeToAvFirefoxStandaloneResults,
    subscribeToFirefoxShopAssistant
} from "./avFirefoxExtension.js";

const money = new Intl.NumberFormat("de-DE", {
    style: "currency",
    currency: "EUR"
});

const dateTime = new Intl.DateTimeFormat("de-DE", {
    dateStyle: "medium",
    timeStyle: "short"
});

const SHOP_COLUMNS_STORAGE_KEY = "purchasing.shopColumns";
const SHOP_GRID_CLASSES = {
    1: "grid-cols-1",
    2: "grid-cols-1 lg:grid-cols-2",
    3: "grid-cols-1 md:grid-cols-2 2xl:grid-cols-3",
    4: "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
};

const loadShopColumns = () => {
    try {
        const columns = Number(window.localStorage.getItem(SHOP_COLUMNS_STORAGE_KEY));
        return [1, 2, 3, 4].includes(columns) ? columns : 4;
    } catch {
        return 4;
    }
};

const getSupplierName = (item, suppliers) => (
    suppliers.find(supplier => supplier.id === item.supplierId)?.name ||
    item.supplierName ||
    "Ohne Lieferant"
);

const sortBySupplier = (items, suppliers) => [...items].sort((left, right) => (
    getSupplierName(left, suppliers).localeCompare(getSupplierName(right, suppliers), "de") ||
    String(left.name || "").localeCompare(String(right.name || ""), "de")
));

const groupNonProjectPurchases = items => Object.values(items.reduce((groups, item) => {
    const key = item.listId || item.listName || "allgemein";
    if (!groups[key]) {
        groups[key] = {
            project: {
                id: `non-project:${key}`,
                title: item.listName || "Projektfreie Bestellung",
                projectNumber: "Ohne Projekt",
                isNonProject: true
            },
            items: []
        };
    }
    groups[key].items.push(item);
    return groups;
}, {}));

function ReleasedTable({ rows, suppliers, showProject, selectedKeys, processing, onToggle }) {
    return (
        <div className="overflow-x-auto">
            <table className="responsive-card-table w-full min-w-[920px] text-left">
                <thead className="bg-gray-900/60 text-xs uppercase tracking-wide text-gray-400">
                    <tr>
                        <th className="px-5 py-3">Artikel</th>
                        {showProject && <th className="px-4 py-3">Projekt</th>}
                        {!showProject && <th className="px-4 py-3">Lieferant</th>}
                        <th className="px-4 py-3">Kategorie</th>
                        <th className="px-4 py-3 text-right">Menge</th>
                        <th className="px-4 py-3 text-right">Netto</th>
                        <th className="px-4 py-3 text-right">Summe</th>
                        <th className="px-5 py-3 text-right">Auswahl</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-gray-700">
                    {rows.map(({ item, project }) => {
                        const rowKey = `${project.id}:${item.sourceKey}`;
                        return (
                            <tr key={rowKey} className="hover:bg-gray-700/40">
                                <td data-label="Artikel" className="px-5 py-4">
                                    <div className="font-medium">{item.name}</div>
                                    <div className="mt-1 text-sm text-gray-500">{[item.sku, item.description].filter(Boolean).join(" · ")}</div>
                                </td>
                                {showProject ? (
                                    <td data-label="Projekt" className="px-4 py-4">
                                        <div className="font-medium text-gray-200">{project.title}</div>
                                        <div className="mt-1 text-xs text-gray-500">{project.projectNumber || "Ohne Projektnummer"}</div>
                                    </td>
                                ) : <td data-label="Lieferant" className="px-4 py-4 text-gray-300">{getSupplierName(item, suppliers)}</td>}
                                <td data-label="Kategorie" className="px-4 py-4 text-gray-300">{item.category}</td>
                                <td data-label="Menge" className="px-4 py-4 text-right">{item.quantity} {item.unit}</td>
                                <td data-label="Netto" className="px-4 py-4 text-right">{item.netPrice === null ? "–" : money.format(Number(item.netPrice))}</td>
                                <td data-label="Summe" className="px-4 py-4 text-right font-medium">{item.netPrice === null ? "–" : money.format(Number(item.netPrice) * Number(item.quantity || 0))}</td>
                                <td data-label="Auswahl" className="px-5 py-4 text-right">
                                    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-gray-300">
                                        <input
                                            type="checkbox"
                                            checked={selectedKeys.has(rowKey)}
                                            disabled={processing}
                                            onChange={() => onToggle(rowKey)}
                                            className="size-4 accent-blue-600 disabled:opacity-50"
                                        />
                                        Auswählen
                                    </label>
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

function ReleasedPurchases({ groups, suppliers, view, loading, selectedKeys, processing, onToggle }) {
    if (loading) {
        return <div className="rounded-xl border border-gray-700 bg-gray-800 p-10 text-center text-gray-400">Freigaben werden geladen …</div>;
    }

    if (groups.length === 0) {
        return (
            <div className="rounded-xl border border-dashed border-gray-700 bg-gray-800/60 p-12 text-center">
                <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-gray-700 text-gray-400">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className="size-6" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" d="M5 5h2l1.5 9h8l2-6H8m2 10a1 1 0 1 1-2 0 1 1 0 0 1 2 0Zm8 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z" />
                    </svg>
                </div>
                <h2 className="mt-4 font-semibold">Keine freigegebenen Artikel</h2>
                <p className="mt-1 text-sm text-gray-400">Freigaben erfolgen im Einkaufswagen des jeweiligen Projekts.</p>
            </div>
        );
    }

    if (view === "supplier") {
        const supplierGroups = new Map();
        for (const group of groups) {
            for (const item of group.items) {
                const name = getSupplierName(item, suppliers);
                const key = item.supplierId || `name:${name}`;
                if (!supplierGroups.has(key)) supplierGroups.set(key, { key, name, rows: [] });
                supplierGroups.get(key).rows.push({ item, project: group.project });
            }
        }

        return (
            <div className="space-y-5">
                {[...supplierGroups.values()].sort((left, right) => left.name.localeCompare(right.name, "de")).map(group => (
                    <section key={group.key} className="overflow-hidden rounded-xl border border-gray-700 bg-gray-800">
                        <div className="flex items-center justify-between gap-3 border-b border-gray-700 px-5 py-4">
                            <div><p className="text-xs uppercase tracking-wide text-gray-500">Lieferant</p><h2 className="mt-1 font-semibold">{group.name}</h2></div>
                            <span className="text-sm text-gray-400">{group.rows.length} Positionen</span>
                        </div>
                        <ReleasedTable rows={group.rows.sort((left, right) => left.project.title.localeCompare(right.project.title, "de"))} suppliers={suppliers} showProject selectedKeys={selectedKeys} processing={processing} onToggle={onToggle} />
                    </section>
                ))}
            </div>
        );
    }

    return (
        <div className="space-y-5">
            {groups.map(group => {
                const total = group.items.reduce((sum, item) => {
                    const price = Number(item.netPrice);
                    return sum + (Number.isFinite(price) ? price * Number(item.quantity || 0) : 0);
                }, 0);

                return (
                    <section key={group.project.id} className="overflow-hidden rounded-xl border border-gray-700 bg-gray-800">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-700 bg-gray-800 px-5 py-4">
                            <div>
                                <h2 className="font-semibold">{group.project.title}</h2>
                                <p className="mt-1 text-sm text-gray-400">
                                    {[group.project.projectNumber, group.project.customer?.companyName || group.project.customer?.lastName].filter(Boolean).join(" · ") || "Projekt"}
                                </p>
                            </div>
                            <div className="text-right">
                                <div className="text-sm text-gray-400">{group.items.length} Positionen</div>
                                <div className="font-semibold">{money.format(total)} netto</div>
                            </div>
                        </div>
                        <ReleasedTable rows={sortBySupplier(group.items, suppliers).map(item => ({ item, project: group.project }))} suppliers={suppliers} selectedKeys={selectedKeys} processing={processing} onToggle={onToggle} />
                    </section>
                );
            })}
        </div>
    );
}

function PurchasedHistory({ groups, suppliers, loading }) {
    if (loading) {
        return <div className="rounded-xl border border-gray-700 bg-gray-800 p-10 text-center text-gray-400">Einkaufsverlauf wird geladen …</div>;
    }

    const supplierGroups = new Map();
    for (const group of groups) {
        for (const item of group.items) {
            const name = getSupplierName(item, suppliers);
            const key = item.supplierId || `name:${name}`;
            if (!supplierGroups.has(key)) supplierGroups.set(key, { key, name, rows: [] });
            supplierGroups.get(key).rows.push({ item, project: group.project });
        }
    }

    if (supplierGroups.size === 0) {
        return (
            <div className="rounded-xl border border-dashed border-gray-700 bg-gray-800/60 p-12 text-center">
                <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-emerald-950/60 text-emerald-400">✓</div>
                <h2 className="mt-4 font-semibold">Noch keine gekauften Artikel</h2>
                <p className="mt-1 text-sm text-gray-400">Als gekauft markierte Positionen werden hier dauerhaft zur Nachverfolgung angezeigt.</p>
            </div>
        );
    }

    return (
        <div className="space-y-5">
            {[...supplierGroups.values()]
                .sort((left, right) => left.name.localeCompare(right.name, "de"))
                .map(group => {
                    const rows = group.rows.sort((left, right) => (
                        String(right.item.purchasedAt || "").localeCompare(String(left.item.purchasedAt || "")) ||
                        left.project.title.localeCompare(right.project.title, "de")
                    ));
                    const total = rows.reduce((sum, { item }) => {
                        const price = Number(item.netPrice);
                        return sum + (Number.isFinite(price) ? price * Number(item.quantity || 0) : 0);
                    }, 0);

                    return (
                        <section key={group.key} className="overflow-hidden rounded-xl border border-gray-700 bg-gray-800">
                            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-700 px-5 py-4">
                                <div><p className="text-xs uppercase tracking-wide text-gray-500">Lieferant</p><h2 className="mt-1 font-semibold">{group.name}</h2></div>
                                <div className="text-right"><div className="text-sm text-gray-400">{rows.length} Positionen</div><div className="font-semibold">{money.format(total)} netto</div></div>
                            </div>
                            <div className="overflow-x-auto">
                                <table className="responsive-card-table w-full min-w-[980px] text-left">
                                    <thead className="bg-gray-900/60 text-xs uppercase tracking-wide text-gray-400">
                                        <tr>
                                            <th className="px-5 py-3">Artikel</th>
                                            <th className="px-4 py-3">Projekt / Kommission</th>
                                            <th className="px-4 py-3 text-right">Menge</th>
                                            <th className="px-4 py-3 text-right">Netto</th>
                                            <th className="px-4 py-3 text-right">Summe</th>
                                            <th className="px-5 py-3 text-right">Gekauft am</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-700">
                                        {rows.map(({ item, project }) => {
                                            const purchasedDate = item.purchasedAt ? new Date(item.purchasedAt) : null;
                                            const validPurchasedDate = purchasedDate && !Number.isNaN(purchasedDate.getTime());
                                            return (
                                                <tr key={`${project.id}:${item.sourceKey}`} className="bg-emerald-950/10 hover:bg-emerald-950/20">
                                                    <td data-label="Artikel" className="px-5 py-4"><div className="font-medium">{item.name}</div><div className="mt-1 text-sm text-gray-500">{[item.sku, item.description].filter(Boolean).join(" · ")}</div></td>
                                                    <td data-label="Projekt" className="px-4 py-4"><div className="font-medium text-gray-200">{project.title}</div><div className="mt-1 text-xs text-gray-500">{project.projectNumber || "Ohne Kommissionsnummer"}</div></td>
                                                    <td data-label="Menge" className="px-4 py-4 text-right">{item.quantity} {item.unit}</td>
                                                    <td data-label="Netto" className="px-4 py-4 text-right">{item.netPrice === null ? "–" : money.format(Number(item.netPrice))}</td>
                                                    <td data-label="Summe" className="px-4 py-4 text-right font-medium">{item.netPrice === null ? "–" : money.format(Number(item.netPrice) * Number(item.quantity || 0))}</td>
                                                    <td data-label="Gekauft am" className="px-5 py-4 text-right text-sm text-gray-300">{validPurchasedDate ? dateTime.format(purchasedDate) : "Kein Zeitstempel"}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </section>
                    );
                })}
        </div>
    );
}

export default function Purchasing() {
    const { user } = useAuth();
    const canEdit = ["manager", "admin"].includes(user?.role);
    const [params, setParams] = useSearchParams();
    const availableTabs = ["released", "shop", "catalog", "purchased", "lists", "archive",
        ...(user?.features?.includes("work-preparation") ? ["storage"] : [])];
    const tab = params.get("tab");
    const activeTab = availableTabs.includes(tab) ? tab : "released";
    const setActiveTab = id => setParams(current => {
        if (id === "released") current.delete("tab");
        else current.set("tab", id);
        return current;
    });
    const [projects, setProjects] = useState([]);
    const [releasedGroups, setReleasedGroups] = useState([]);
    const [purchasedGroups, setPurchasedGroups] = useState([]);
    const [articles, setArticles] = useState([]);
    const [articleGroups, setArticleGroups] = useState([]);
    const [articleCatalogEntries, setArticleCatalogEntries] = useState([]);
    const [storageEntries, setStorageEntries] = useState([]);
    const [suppliers, setSuppliers] = useState([]);
    const [purchaseLists, setPurchaseLists] = useState([]);
    const [archiveEntries, setArchiveEntries] = useState([]);
    const [imageUrls, setImageUrls] = useState({});
    const [selectedProjectId, setSelectedProjectId] = useState("");
    const [search, setSearch] = useState("");
    const [shopColumns, setShopColumns] = useState(loadShopColumns);
    const [editMode, setEditMode] = useState(false);
    const [editingArticle, setEditingArticle] = useState(null);
    const [showArticleModal, setShowArticleModal] = useState(false);
    const [editingGroup, setEditingGroup] = useState(null);
    const [showGroupModal, setShowGroupModal] = useState(false);
    const [openGroupId, setOpenGroupId] = useState(null);
    const [loading, setLoading] = useState(true);
    const [catalogSaving, setCatalogSaving] = useState(false);
    const [articleCatalogSaving, setArticleCatalogSaving] = useState(false);
    const [fetchingShopData, setFetchingShopData] = useState(false);
    const [showShopFetchModal, setShowShopFetchModal] = useState(false);
    const [addingArticleId, setAddingArticleId] = useState(null);
    const [selectedReleaseKeys, setSelectedReleaseKeys] = useState(() => new Set());
    const [processingAction, setProcessingAction] = useState(null);
    const [processingListId, setProcessingListId] = useState(null);
    const [processingArchiveId, setProcessingArchiveId] = useState(null);
    const [editingPurchaseList, setEditingPurchaseList] = useState(null);
    const [showPurchaseListModal, setShowPurchaseListModal] = useState(false);
    const [editingArchiveEntry, setEditingArchiveEntry] = useState(null);
    const [showArchiveModal, setShowArchiveModal] = useState(false);
    const [releasedView, setReleasedView] = useState("project");
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");

    useEffect(() => {
        let active = true;

        const load = async () => {
            setLoading(true);
            setError("");

            try {
                const [projectResponse, catalogResponse, articleCatalogResponse, settingsResponse, loadedLists, loadedArchive, nonProjectReleased, nonProjectPurchased] = await Promise.all([
                    axios.get("/api/projects/getAll"),
                    loadProcurementCatalog(),
                    loadArticleCatalog(),
                    loadShopSettings(),
                    loadPurchaseLists(),
                    loadArticleArchive(),
                    loadNonProjectPurchases("released"),
                    loadNonProjectPurchases("purchased")
                ]);
                const loadedProjects = projectResponse.data.projects || [];
                const procurementDocuments = await Promise.all(
                    loadedProjects.map(project => loadProjectProcurement(project.id))
                );

                if (!active) return;
                const procurementByProject = procurementDocuments.map(document => normalizeProcurementDocument(document));
                const groups = loadedProjects
                    .map((project, index) => ({
                        project,
                        items: procurementByProject[index].items.filter(item => item.released && !item.purchased)
                    }))
                    .filter(group => group.items.length > 0)
                    .sort((left, right) => left.project.title.localeCompare(right.project.title, "de"));
                groups.push(...groupNonProjectPurchases(nonProjectReleased));
                const purchased = loadedProjects
                    .map((project, index) => ({
                        project,
                        items: procurementByProject[index].items.filter(item => item.purchased)
                    }))
                    .filter(group => group.items.length > 0);
                purchased.push(...groupNonProjectPurchases(nonProjectPurchased));

                const normalizedCatalog = normalizeCatalog(catalogResponse);
                const normalizedSettings = normalizeShopSettings(settingsResponse);
                const imageEntries = await Promise.all(
                    [...new Set(normalizedCatalog.articles.map(article => article.imageFileId).filter(Boolean))]
                        .map(async fileId => {
                            try {
                                return [fileId, await loadShopImageUrl(fileId)];
                            } catch (imageError) {
                                console.warn("Artikelbild konnte nicht geladen werden", imageError);
                                return [fileId, null];
                            }
                        })
                );

                if (!active) return;
                setProjects(loadedProjects);
                setSelectedProjectId(loadedProjects[0]?.id || "");
                setArticles(normalizedCatalog.articles);
                setArticleGroups(normalizedCatalog.groups);
                setArticleCatalogEntries(Array.isArray(articleCatalogResponse?.entries) ? articleCatalogResponse.entries : []);
                setStorageEntries(articleCatalogResponse?.storageEntries ?? []);
                setSuppliers(normalizedSettings.suppliers);
                setPurchaseLists(loadedLists);
                setArchiveEntries(loadedArchive);
                setImageUrls(Object.fromEntries(imageEntries));
                setReleasedGroups(groups);
                setPurchasedGroups(purchased);
            } catch (loadError) {
                console.error("Einkauf konnte nicht geladen werden", loadError);
                if (active) setError("Der Einkauf konnte nicht vollständig geladen werden.");
            } finally {
                if (active) setLoading(false);
            }
        };

        load();
        return () => { active = false; };
    }, []);

    useEffect(() => {
        if (!loading && user) configureAvFirefoxExtension(suppliers, user);
    }, [loading, suppliers, user]);

    useEffect(() => subscribeToFirefoxShopAssistant(user, () => {
        void Promise.all([loadProcurementCatalog(), loadArticleCatalog()]).then(([catalog, index]) => {
            const normalized = normalizeCatalog(catalog);
            setArticles(normalized.articles);
            setArticleGroups(normalized.groups);
            setArticleCatalogEntries(index?.entries || []);
        }).catch(console.error);
    }), [user]);

    useEffect(() => {
        const refresh = () => {
            if (document.visibilityState !== "visible") return;
            void loadShopSettings().then(settings => {
                if (settings) setSuppliers(normalizeShopSettings(settings).suppliers);
            });
        };
        document.addEventListener("visibilitychange", refresh);
        return () => document.removeEventListener("visibilitychange", refresh);
    }, []);

    const linkedArticleId = params.get("article");
    useEffect(() => {
        if (!linkedArticleId || loading || activeTab !== "shop") return;
        const linkedArticle = articles.find(article => article.id === linkedArticleId);
        if (linkedArticle) {
            setEditingArticle(linkedArticle);
            setShowArticleModal(true);
        } else setError("Der verknüpfte Shopartikel ist nicht verfügbar.");
    }, [linkedArticleId, loading, activeTab, articles]);

    useEffect(() => subscribeToAvFirefoxStandaloneResults(async results => {
        setFetchingShopData(true);
        setError("");
        try {
            const report = await saveBrowserExtensionResults(results);
            const [catalogResponse, articleCatalogResponse] = await Promise.all([
                loadProcurementCatalog(),
                loadArticleCatalog()
            ]);
            const normalizedCatalog = normalizeCatalog(catalogResponse);
            setArticles(normalizedCatalog.articles);
            setArticleGroups(normalizedCatalog.groups);
            setArticleCatalogEntries(Array.isArray(articleCatalogResponse?.entries) ? articleCatalogResponse.entries : []);
            setStorageEntries(articleCatalogResponse?.storageEntries ?? []);
            setMessage(`${report.updated} Artikel aktualisiert, ${report.created} neu im internen Shop und Katalog angelegt.`);
            setError(report.failed > 0 ? formatShopFetchFailures(report, suppliers) : "");
        } catch (importError) {
            console.error("Sidebar-Artikel konnte nicht übernommen werden", importError);
            setError("Der Artikel aus der Firefox-Sidebar konnte nicht übernommen werden.");
        } finally {
            setFetchingShopData(false);
        }
    }, () => { if (!loading && user) configureAvFirefoxExtension(suppliers, user); }), [loading, suppliers, user]);

    const shopEntries = useMemo(() => {
        const needle = search.trim().toLocaleLowerCase("de");
        const groupIds = new Set(articleGroups.map(group => group.id));
        const matchesArticle = article => !needle || [article.name, article.sku, article.category, article.description, suppliers.find(supplier => supplier.id === article.supplierId)?.name]
            .some(value => String(value || "").toLocaleLowerCase("de").includes(needle));
        const groups = articleGroups.filter(group => (
            !needle ||
            [group.name, group.description].some(value => String(value || "").toLocaleLowerCase("de").includes(needle)) ||
            articles.some(article => article.groupId === group.id && matchesArticle(article))
        ));
        const ungroupedArticles = articles.filter(article => (
            (!article.groupId || !groupIds.has(article.groupId)) && matchesArticle(article)
        ));

        return { groups, ungroupedArticles };
    }, [articleGroups, articles, search, suppliers]);

    const totalReleased = releasedGroups.reduce((count, group) => count + group.items.length, 0);
    const totalNet = releasedGroups.reduce((sum, group) => sum + group.items.reduce((groupSum, item) => {
        const price = Number(item.netPrice);
        return groupSum + (Number.isFinite(price) ? price * Number(item.quantity || 0) : 0);
    }, 0), 0);
    const totalPurchased = purchasedGroups.reduce((count, group) => count + group.items.length, 0);
    const totalPurchasedNet = purchasedGroups.reduce((sum, group) => sum + group.items.reduce((groupSum, item) => {
        const price = Number(item.netPrice);
        return groupSum + (Number.isFinite(price) ? price * Number(item.quantity || 0) : 0);
    }, 0), 0);
    const releaseKeys = releasedGroups.flatMap(group => group.items.map(item => `${group.project.id}:${item.sourceKey}`));
    const allReleasedSelected = releaseKeys.length > 0 && releaseKeys.every(key => selectedReleaseKeys.has(key));

    const changeShopColumns = columns => {
        setShopColumns(columns);
        try {
            window.localStorage.setItem(SHOP_COLUMNS_STORAGE_KEY, String(columns));
        } catch {
            // Die Ansicht bleibt für die aktuelle Sitzung aktiv, wenn lokaler Speicher gesperrt ist.
        }
    };

    const upsertArticle = async (article, imageFile) => {
        let nextArticle = article;

        if (imageFile) {
            const fileEntry = await uploadShopImage(imageFile);
            nextArticle = { ...article, imageFileId: fileEntry.id, imageUrl: "" };
            try {
                const imageUrl = await loadShopImageUrl(fileEntry.id);
                setImageUrls(current => ({ ...current, [fileEntry.id]: imageUrl }));
            } catch (imageError) {
                console.warn("Das neue Artikelbild wird erst nach dem Neuladen angezeigt", imageError);
            }
        }

        setArticles(current => current.some(item => item.id === nextArticle.id)
            ? current.map(item => item.id === nextArticle.id ? nextArticle : item)
            : [...current, nextArticle]);
        setShowArticleModal(false);
        setEditingArticle(null);
        setMessage("Katalog geändert. Zum Abschließen bitte speichern.");
    };

    const upsertGroup = (group, selectedArticleIds) => {
        setArticleGroups(current => current.some(item => item.id === group.id)
            ? current.map(item => item.id === group.id ? group : item)
            : [...current, group]);
        setArticles(current => current.map(article => {
            if (selectedArticleIds.has(article.id)) return { ...article, groupId: group.id };
            if (article.groupId === group.id) return { ...article, groupId: null };
            return article;
        }));
        setShowGroupModal(false);
        setEditingGroup(null);
        setMessage("Artikelgruppe geändert. Zum Abschließen bitte den Katalog speichern.");
    };

    const saveCatalog = async () => {
        setCatalogSaving(true);
        setError("");
        try {
            await saveProcurementCatalog(createCatalogPayload(articles, articleGroups));
            const refreshedArticleCatalog = await loadArticleCatalog();
            setArticleCatalogEntries(Array.isArray(refreshedArticleCatalog?.entries) ? refreshedArticleCatalog.entries : []);
            setStorageEntries(refreshedArticleCatalog?.storageEntries ?? []);
            setMessage("Shop-Katalog wurde gespeichert.");
        } catch (saveError) {
            console.error("Katalog konnte nicht gespeichert werden", saveError);
            setError("Der Shop-Katalog konnte nicht gespeichert werden.");
        } finally {
            setCatalogSaving(false);
        }
    };

    const addArticleCatalogEntry = () => {
        setArticleCatalogEntries(current => [...current, {
            id: createArticleId(),
            sku: "",
            name: "",
            supplierId: suppliers[0]?.id || null,
            shopArticleId: null,
            origin: "manual"
        }]);
        setMessage("Neuer Katalogeintrag angelegt. Zum Abschließen bitte speichern.");
    };

    const updateArticleCatalogEntry = (id, field, value) => {
        setArticleCatalogEntries(current => current.map(entry => entry.id === id
            ? { ...entry, [field]: value }
            : entry));
    };

    const removeArticleCatalogEntry = id => {
        setArticleCatalogEntries(current => current.filter(entry => entry.id !== id));
        setMessage("Manueller Katalogeintrag entfernt. Zum Abschließen bitte speichern.");
    };

    const persistArticleCatalog = async ({ quiet = false } = {}) => {
        const invalid = articleCatalogEntries.some(entry => !entry.sku.trim() || !entry.name.trim());
        if (invalid) {
            setError("Bitte für jeden Katalogeintrag Artikelnummer und Bezeichnung angeben.");
            return null;
        }
        setArticleCatalogSaving(true);
        setError("");
        try {
            const saved = await saveArticleCatalog(articleCatalogEntries);
            const nextEntries = Array.isArray(saved?.entries) ? saved.entries : [];
            setArticleCatalogEntries(nextEntries);
            setStorageEntries(saved?.storageEntries ?? []);
            if (!quiet) setMessage("Katalog wurde gespeichert.");
            return [...nextEntries, ...(saved?.storageEntries ?? [])];
        } catch (saveError) {
            console.error("Artikelkatalog konnte nicht gespeichert werden", saveError);
            setError("Der Katalog konnte nicht gespeichert werden.");
            return null;
        } finally {
            setArticleCatalogSaving(false);
        }
    };

    const fetchShopData = async selection => {
        if (fetchingShopData) return;
        setShowShopFetchModal(false);
        setFetchingShopData(true);
        setMessage("");
        setError("");
        try {
            const saved = await persistArticleCatalog({ quiet: true });
            if (!saved) return;
            const selectedEntryIds = new Set(selection.entryIds);
            const selectedSupplierIds = new Set(selection.supplierIds);
            const selectedEntries = saved.filter(entry => selectedEntryIds.has(entry.id) && selectedSupplierIds.has(entry.supplierId));
            const serverReport = await fetchArticleCatalogShopData(selection);
            const extensionSupplierIds = new Set(
                suppliers
                    .filter(supplier => supplier.procurementType === "av-firefox-extension" && selectedSupplierIds.has(supplier.id))
                    .map(supplier => supplier.id)
            );
            const extensionEntries = selectedEntries.filter(entry => extensionSupplierIds.has(entry.supplierId));
            let browserReport = { updated: 0, created: 0, failed: 0, results: [] };
            let browserError = "";
            if (extensionEntries.length > 0) {
                try {
                    setMessage(`Product Fetch: 0 von ${extensionEntries.length} Artikeln verarbeitet. Bitte in den geöffneten Shop-Tabs anmelden, falls erforderlich.`);
                    const browserResults = await fetchWithAvFirefoxExtension(
                        extensionEntries,
                        suppliers,
                        progress => setMessage(progress),
                        user
                    );
                    browserReport = Array.isArray(browserResults)
                        ? await saveBrowserExtensionResults(browserResults)
                        : browserResults;
                } catch (extensionError) {
                    browserError = extensionError.message;
                }
            }
            const report = {
                updated: serverReport.updated + browserReport.updated,
                created: serverReport.created + browserReport.created,
                failed: serverReport.failed + browserReport.failed,
                results: [...(serverReport.results || []), ...(browserReport.results || [])]
            };
            const [catalogResponse, articleCatalogResponse] = await Promise.all([
                loadProcurementCatalog(),
                loadArticleCatalog()
            ]);
            const normalizedCatalog = normalizeCatalog(catalogResponse);
            setArticles(normalizedCatalog.articles);
            setArticleGroups(normalizedCatalog.groups);
            setArticleCatalogEntries(Array.isArray(articleCatalogResponse?.entries) ? articleCatalogResponse.entries : []);
            setStorageEntries(articleCatalogResponse?.storageEntries ?? []);
            setMessage(`${report.updated} Artikel aktualisiert, ${report.created} neu im internen Shop angelegt.`);
            const fetchFailure = report.failed > 0 ? formatShopFetchFailures(report, suppliers) : "";
            setError([fetchFailure, browserError && `Firefox-Erweiterung: ${browserError}`].filter(Boolean).join(" · "));
        } catch (fetchError) {
            console.error("Shop-Daten konnten nicht geladen werden", fetchError);
            setError("Die Shop-Daten konnten nicht geladen werden.");
        } finally {
            setFetchingShopData(false);
        }
    };

    const addToProject = async (article, quantity) => {
        if (!selectedProjectId) return;
        setAddingArticleId(article.id);
        setMessage("");
        setError("");

        try {
            const current = normalizeProcurementDocument(await loadProjectProcurement(selectedProjectId));
            const supplierName = suppliers.find(supplier => supplier.id === article.supplierId)?.name || "";
            const nextItems = addArticleToProcurement(current.items, { ...article, supplierName }, quantity);
            await saveProjectProcurement(selectedProjectId, createProcurementPayload(nextItems));
            const project = projects.find(item => item.id === selectedProjectId);
            setMessage(`${quantity} × ${article.name} wurde zu „${project?.title || "Projekt"}“ hinzugefügt.`);
        } catch (addError) {
            console.error("Artikel konnte nicht hinzugefügt werden", addError);
            setError("Der Artikel konnte nicht zum Projekt hinzugefügt werden.");
        } finally {
            setAddingArticleId(null);
        }
    };

    const toggleReleasedSelection = rowKey => {
        setSelectedReleaseKeys(current => {
            const next = new Set(current);
            if (next.has(rowKey)) next.delete(rowKey);
            else next.add(rowKey);
            return next;
        });
    };

    const toggleAllReleased = () => {
        setSelectedReleaseKeys(allReleasedSelected ? new Set() : new Set(releaseKeys));
    };

    const processSelectedReleases = async action => {
        if (selectedReleaseKeys.size === 0 || processingAction) return;
        setProcessingAction(action);
        setMessage("");
        setError("");

        const selectionsByProject = releasedGroups.reduce((result, group) => {
            const sourceKeys = group.items
                .filter(item => selectedReleaseKeys.has(`${group.project.id}:${item.sourceKey}`))
                .map(item => item.sourceKey);
            if (sourceKeys.length > 0) result.push({ projectId: group.project.id, project: group.project, items: group.items, sourceKeys });
            return result;
        }, []);
        const completedKeys = new Set();
        const completedPurchases = [];
        let failedProjects = 0;
        const timestamp = new Date().toISOString();

        for (const selection of selectionsByProject) {
            try {
                const selectedSources = new Set(selection.sourceKeys);
                if (selection.project.isNonProject) {
                    const selectedItems = selection.items.filter(item => selectedSources.has(item.sourceKey));
                    await processNonProjectPurchases(selectedItems.map(item => item.id), action);
                    selection.sourceKeys.forEach(sourceKey => completedKeys.add(`${selection.projectId}:${sourceKey}`));
                    if (action === "purchased") {
                        completedPurchases.push({
                            projectId: selection.projectId,
                            project: selection.project,
                            items: selectedItems.map(item => ({ ...item, purchased: true, purchasedAt: timestamp, released: false }))
                        });
                    }
                    continue;
                }
                const current = normalizeProcurementDocument(await loadProjectProcurement(selection.projectId));
                const nextItems = current.items.map(item => {
                    if (!selectedSources.has(item.sourceKey)) return item;
                    return action === "purchased"
                        ? { ...item, purchased: true, purchasedAt: timestamp, rejectedAt: null, released: false }
                        : { ...item, purchased: false, purchasedAt: null, rejectedAt: timestamp, released: false };
                });
                await saveProjectProcurement(selection.projectId, createProcurementPayload(nextItems));
                selection.sourceKeys.forEach(sourceKey => completedKeys.add(`${selection.projectId}:${sourceKey}`));
                if (action === "purchased") {
                    completedPurchases.push({
                        projectId: selection.projectId,
                        project: selection.project,
                        items: nextItems.filter(item => selectedSources.has(item.sourceKey))
                    });
                }
            } catch (processError) {
                failedProjects += 1;
                console.error("Freigaben konnten nicht verarbeitet werden", processError);
            }
        }

        if (completedKeys.size > 0) {
            setReleasedGroups(groups => groups
                .map(group => ({
                    ...group,
                    items: group.items.filter(item => !completedKeys.has(`${group.project.id}:${item.sourceKey}`))
                }))
                .filter(group => group.items.length > 0));
            setSelectedReleaseKeys(current => new Set([...current].filter(key => !completedKeys.has(key))));
            if (completedPurchases.length > 0) {
                setPurchasedGroups(current => {
                    const next = current.map(group => ({ ...group, items: [...group.items] }));
                    for (const purchase of completedPurchases) {
                        const project = purchase.project || projects.find(item => item.id === purchase.projectId);
                        if (!project) continue;
                        const existing = next.find(group => group.project.id === purchase.projectId);
                        if (existing) {
                            const purchasedKeys = new Set(purchase.items.map(item => item.sourceKey));
                            existing.items = [
                                ...existing.items.filter(item => !purchasedKeys.has(item.sourceKey)),
                                ...purchase.items
                            ];
                        } else {
                            next.push({ project, items: purchase.items });
                        }
                    }
                    return next;
                });
            }
            setMessage(action === "purchased"
                ? `${completedKeys.size} Positionen wurden als gekauft markiert.`
                : `${completedKeys.size} Positionen wurden abgelehnt und im Projekt wieder zur Bearbeitung freigegeben.`);
        }
        if (failedProjects > 0) {
            setError(`${failedProjects} Projekt${failedProjects === 1 ? "" : "e"} konnte${failedProjects === 1 ? "" : "n"} nicht aktualisiert werden.`);
        }
        setProcessingAction(null);
    };

    const openArticleEditor = article => {
        setOpenGroupId(null);
        setEditingArticle(article);
        setShowArticleModal(true);
    };

    const deleteArticle = id => {
        setArticles(current => current.filter(item => item.id !== id));
        setMessage("Artikel entfernt. Zum Abschließen bitte den Katalog speichern.");
    };

    const duplicateArticle = article => {
        const copy = {
            ...article,
            id: createArticleId(),
            name: `${article.name} (Kopie)`
        };
        setArticles(current => {
            const articleIndex = current.findIndex(item => item.id === article.id);
            if (articleIndex < 0) return [...current, copy];
            return [
                ...current.slice(0, articleIndex + 1),
                copy,
                ...current.slice(articleIndex + 1)
            ];
        });
        setMessage(`„${article.name}“ wurde dupliziert. Zum Abschließen bitte den Katalog speichern.`);
    };

    const deleteGroup = id => {
        setArticleGroups(current => current.filter(group => group.id !== id));
        setArticles(current => current.map(article => article.groupId === id ? { ...article, groupId: null } : article));
        setOpenGroupId(current => current === id ? null : current);
        setMessage("Gruppe entfernt; ihre Artikel sind jetzt ungruppiert. Zum Abschließen bitte speichern.");
    };

    const savePurchaseListEntry = async payload => {
        setError("");
        try {
            const next = editingPurchaseList
                ? await updatePurchaseList(editingPurchaseList.id, payload)
                : await createPurchaseList(payload);
            setPurchaseLists(next);
            setShowPurchaseListModal(false);
            setEditingPurchaseList(null);
            setMessage(editingPurchaseList ? "Bestellliste wurde aktualisiert." : "Bestellliste wurde angelegt.");
        } catch (saveError) {
            console.error("Bestellliste konnte nicht gespeichert werden", saveError);
            setError("Die Bestellliste konnte nicht gespeichert werden.");
        }
    };

    const removePurchaseList = async list => {
        if (!window.confirm(`Bestellliste „${list.name}“ wirklich löschen?`)) return;
        setError("");
        try {
            await deletePurchaseList(list.id);
            setPurchaseLists(current => current.filter(item => item.id !== list.id));
            setMessage("Bestellliste wurde gelöscht.");
        } catch (deleteError) {
            console.error("Bestellliste konnte nicht gelöscht werden", deleteError);
            setError("Die Bestellliste konnte nicht gelöscht werden.");
        }
    };

    const releaseList = async list => {
        setProcessingListId(list.id);
        setError("");
        try {
            const result = await releasePurchaseList(list.id);
            const nonProjectReleased = await loadNonProjectPurchases("released");
            setReleasedGroups(current => [
                ...current.filter(group => !group.project.isNonProject),
                ...groupNonProjectPurchases(nonProjectReleased)
            ]);
            setMessage(`${result.released} Artikel aus „${list.name}“ wurden ohne Projekt freigegeben.`);
        } catch (releaseError) {
            console.error("Bestellliste konnte nicht freigegeben werden", releaseError);
            setError("Die Bestellliste konnte nicht freigegeben werden.");
        } finally {
            setProcessingListId(null);
        }
    };

    const saveArchiveEntry = async payload => {
        setError("");
        try {
            const next = editingArchiveEntry
                ? await updateArticleArchiveEntry(editingArchiveEntry.id, payload)
                : await createArticleArchiveEntry(payload);
            setArchiveEntries(next);
            setShowArchiveModal(false);
            setEditingArchiveEntry(null);
            setMessage("Lieferantenvariante wurde im Archiv gespeichert.");
        } catch (saveError) {
            console.error("Archivposition konnte nicht gespeichert werden", saveError);
            setError("Die Lieferantenvariante konnte nicht gespeichert werden.");
        }
    };

    const removeArchiveEntry = async entry => {
        if (!window.confirm(`Archivvariante von „${entry.supplierName}“ wirklich löschen?`)) return;
        setError("");
        try {
            await deleteArticleArchiveEntry(entry.id);
            setArchiveEntries(current => current.filter(item => item.id !== entry.id));
            setMessage("Archivposition wurde gelöscht.");
        } catch (deleteError) {
            console.error("Archivposition konnte nicht gelöscht werden", deleteError);
            setError("Die Archivposition konnte nicht gelöscht werden.");
        }
    };

    const activateArchiveEntry = async entry => {
        setProcessingArchiveId(entry.id);
        setError("");
        try {
            const result = await activateArticleArchiveEntry(entry.id);
            const normalizedCatalog = normalizeCatalog(result.catalog);
            setArticles(normalizedCatalog.articles);
            setArticleGroups(normalizedCatalog.groups);
            setArchiveEntries(result.archive?.entries || []);
            setMessage(`${entry.supplierName} ist jetzt der aktive Lieferant für „${entry.article.name}“. Der vorherige Lieferant wurde archiviert.`);
        } catch (activateError) {
            console.error("Archivposition konnte nicht aktiviert werden", activateError);
            setError("Die Lieferantenvariante konnte nicht aktiviert werden.");
        } finally {
            setProcessingArchiveId(null);
        }
    };

    const openGroup = articleGroups.find(group => group.id === openGroupId) || null;
    const openGroupArticles = openGroup
        ? articles.filter(article => article.groupId === openGroup.id)
        : [];

    return (
        <div className="flex h-screen overflow-hidden bg-gray-900 text-white">
            <SideBar selected={10} />

            <main className="min-w-0 flex-1 overflow-y-auto">
                <div className="mx-auto max-w-[1500px] p-3 sm:p-5 xl:p-8">
                    <div className="flex flex-wrap items-start justify-between gap-5">
                        <div>
                            <p className="text-sm font-medium uppercase tracking-widest text-blue-400">Zentraler Einkauf</p>
                            <h1 className="mt-1 text-2xl font-bold xl:text-3xl">Einkauf & interner Shop</h1>
                            <p className="mt-2 text-gray-400">Projektfreigaben bündeln und häufig verwendete Artikel verwalten.</p>
                        </div>
                        {activeTab === "released" && (
                            <div className="flex gap-3">
                                <div className="rounded-xl border border-gray-700 bg-gray-800 px-4 py-3"><div className="text-xs uppercase text-gray-500">Positionen</div><div className="mt-1 text-lg font-semibold">{totalReleased}</div></div>
                                <div className="rounded-xl border border-gray-700 bg-gray-800 px-4 py-3"><div className="text-xs uppercase text-gray-500">Gesamt netto</div><div className="mt-1 text-lg font-semibold">{money.format(totalNet)}</div></div>
                            </div>
                        )}
                        {activeTab === "purchased" && (
                            <div className="flex gap-3">
                                <div className="rounded-xl border border-gray-700 bg-gray-800 px-4 py-3"><div className="text-xs uppercase text-gray-500">Gekaufte Positionen</div><div className="mt-1 text-lg font-semibold">{totalPurchased}</div></div>
                                <div className="rounded-xl border border-gray-700 bg-gray-800 px-4 py-3"><div className="text-xs uppercase text-gray-500">Gesamt netto</div><div className="mt-1 text-lg font-semibold">{money.format(totalPurchasedNet)}</div></div>
                            </div>
                        )}
                    </div>

                    <div data-tour="shop-tabs" className="mt-7 flex border-b border-gray-700">
                        <div className="flex min-w-0 flex-1 overflow-x-auto [&>button]:shrink-0 [&>button]:whitespace-nowrap">
                            <button data-tour="shop-tab-released" type="button" onClick={() => setActiveTab("released")} className={`border-b-2 px-5 py-3 font-medium ${activeTab === "released" ? "border-blue-500 text-white" : "border-transparent text-gray-400 hover:text-white"}`}>Freigegebene Artikel</button>
                            <button data-tour="shop-tab-shop" type="button" onClick={() => setActiveTab("shop")} className={`border-b-2 px-5 py-3 font-medium ${activeTab === "shop" ? "border-blue-500 text-white" : "border-transparent text-gray-400 hover:text-white"}`}>Interner Shop</button>
                            {user?.features?.includes("work-preparation") && (
                                <button type="button" onClick={() => setActiveTab("storage")} className={`border-b-2 px-5 py-3 font-medium ${activeTab === "storage" ? "border-blue-500 text-white" : "border-transparent text-gray-400 hover:text-white"}`}>Lagerartikel</button>
                            )}
                            <button data-tour="shop-tab-catalog" type="button" onClick={() => setActiveTab("catalog")} className={`border-b-2 px-5 py-3 font-medium ${activeTab === "catalog" ? "border-blue-500 text-white" : "border-transparent text-gray-400 hover:text-white"}`}>Katalog</button>
                            <button data-tour="shop-tab-purchased" type="button" onClick={() => setActiveTab("purchased")} className={`border-b-2 px-5 py-3 font-medium ${activeTab === "purchased" ? "border-blue-500 text-white" : "border-transparent text-gray-400 hover:text-white"}`}>Gekaufte Artikel</button>
                            <button data-tour="shop-tab-lists" type="button" onClick={() => setActiveTab("lists")} className={`border-b-2 px-5 py-3 font-medium ${activeTab === "lists" ? "border-blue-500 text-white" : "border-transparent text-gray-400 hover:text-white"}`}>Listen</button>
                            <button data-tour="shop-tab-archive" type="button" onClick={() => setActiveTab("archive")} className={`border-b-2 px-5 py-3 font-medium ${activeTab === "archive" ? "border-blue-500 text-white" : "border-transparent text-gray-400 hover:text-white"}`}>Archiv</button>
                        </div>
                        {canEdit && (
                            <button
                                data-tour="shop-fetch"
                                type="button"
                                onClick={() => setShowShopFetchModal(true)}
                                disabled={fetchingShopData || articleCatalogSaving || loading}
                                className="shrink-0 whitespace-nowrap border-b-2 border-transparent px-5 py-3 font-semibold text-blue-300 hover:bg-blue-950/30 hover:text-blue-200 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                {fetchingShopData ? "Shop-Daten werden geladen …" : "Shop-Daten fetchen"}
                            </button>
                        )}
                    </div>

                    {message && <div className="mt-5 rounded-lg border border-emerald-800 bg-emerald-950/40 px-4 py-3 text-emerald-300">{message}</div>}
                    {error && <div className="mt-5 rounded-lg border border-red-800 bg-red-950/40 px-4 py-3 text-red-300">{error}</div>}

                    <div className="mt-6">
                        {activeTab === "released" ? (
                            <>
                                <div data-tour="shop-released-actions" className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-gray-700 bg-gray-800 p-4">
                                    <div className="flex flex-wrap items-center gap-3">
                                        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-gray-600 px-3 py-2 text-sm text-gray-200 hover:bg-gray-700">
                                            <input type="checkbox" checked={allReleasedSelected} disabled={releaseKeys.length === 0 || Boolean(processingAction)} onChange={toggleAllReleased} className="size-4 accent-blue-600" />
                                            Alle auswählen
                                        </label>
                                        <span className="text-sm text-gray-400">{selectedReleaseKeys.size} ausgewählt</span>
                                        <button
                                            type="button"
                                            onClick={() => processSelectedReleases("rejected")}
                                            disabled={selectedReleaseKeys.size === 0 || Boolean(processingAction)}
                                            className="rounded-lg border border-red-800 px-3 py-2 text-sm font-medium text-red-300 hover:bg-red-950/50 disabled:cursor-not-allowed disabled:opacity-40"
                                        >
                                            {processingAction === "rejected" ? "Lehnt ab …" : "Ausgewählte ablehnen"}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => processSelectedReleases("purchased")}
                                            disabled={selectedReleaseKeys.size === 0 || Boolean(processingAction)}
                                            className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-40"
                                        >
                                            {processingAction === "purchased" ? "Speichert …" : "Ausgewählte als gekauft markieren"}
                                        </button>
                                    </div>
                                    <div className="inline-flex rounded-lg border border-gray-600 bg-gray-900 p-1">
                                        <button type="button" onClick={() => setReleasedView("project")} className={`rounded-md px-3 py-2 text-sm font-medium ${releasedView === "project" ? "bg-blue-600 text-white" : "text-gray-400 hover:text-white"}`}>Nach Projekt</button>
                                        <button type="button" onClick={() => setReleasedView("supplier")} className={`rounded-md px-3 py-2 text-sm font-medium ${releasedView === "supplier" ? "bg-blue-600 text-white" : "text-gray-400 hover:text-white"}`}>Alle nach Lieferant</button>
                                    </div>
                                </div>
                                <ReleasedPurchases groups={releasedGroups} suppliers={suppliers} view={releasedView} loading={loading} selectedKeys={selectedReleaseKeys} processing={Boolean(processingAction)} onToggle={toggleReleasedSelection} />
                            </>
                        ) : activeTab === "storage" ? (
                            <>
                                <label className="mb-6 block rounded-xl border border-gray-700 bg-gray-800 p-4">
                                    <span className="mb-1.5 block text-xs uppercase tracking-wide text-gray-500">Lagerartikel suchen</span>
                                    <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Artikelnummer, Material oder Lieferant" className="w-full rounded-lg border border-gray-600 bg-gray-900 px-3 py-2 outline-none focus:border-blue-500" />
                                </label>
                                {loading
                                    ? <div className="rounded-xl border border-gray-700 bg-gray-800 p-10 text-center text-gray-400">Lagerartikel werden geladen …</div>
                                    : <StorageArticleCatalogView entries={storageEntries} suppliers={suppliers} search={search} />}
                            </>
                        ) : activeTab === "catalog" ? (
                            <>
                                <div data-tour="shop-catalog-controls" className="mb-6 flex flex-wrap items-end justify-between gap-4 rounded-xl border border-gray-700 bg-gray-800 p-4">
                                    <label className="min-w-64 flex-1">
                                        <span className="mb-1.5 block text-xs uppercase tracking-wide text-gray-500">Katalog durchsuchen</span>
                                        <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Artikelnummer, Bezeichnung oder Lieferant" className="w-full rounded-lg border border-gray-600 bg-gray-900 px-3 py-2 outline-none focus:border-blue-500" />
                                    </label>
                                    {canEdit && (
                                        <div className="flex flex-wrap gap-2">
                                            <button type="button" onClick={addArticleCatalogEntry} className="rounded-lg border border-gray-600 px-4 py-2 text-gray-200 hover:bg-gray-700">+ Artikel</button>
                                            <button type="button" onClick={() => persistArticleCatalog()} disabled={articleCatalogSaving} className="rounded-lg bg-blue-600 px-4 py-2 font-semibold hover:bg-blue-500 disabled:opacity-50">{articleCatalogSaving ? "Speichert …" : "Katalog speichern"}</button>
                                        </div>
                                    )}
                                </div>
                                {loading ? (
                                    <div className="rounded-xl border border-gray-700 bg-gray-800 p-10 text-center text-gray-400">Katalog wird geladen …</div>
                                ) : (
                                    <ArticleCatalogView
                                        entries={articleCatalogEntries}
                                        suppliers={suppliers}
                                        search={search}
                                        canEdit={canEdit}
                                        onChange={updateArticleCatalogEntry}
                                        onRemove={removeArticleCatalogEntry}
                                    />
                                )}
                            </>
                        ) : activeTab === "purchased" ? (
                            <div data-tour="shop-purchased"><PurchasedHistory groups={purchasedGroups} suppliers={suppliers} loading={loading} /></div>
                        ) : activeTab === "lists" ? (
                            <>
                                <div data-tour="shop-lists-controls" className="mb-6 flex flex-wrap items-end justify-between gap-4 rounded-xl border border-gray-700 bg-gray-800 p-4">
                                    <label className="min-w-64 flex-1">
                                        <span className="mb-1.5 block text-xs uppercase tracking-wide text-gray-500">Listen durchsuchen</span>
                                        <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Liste, Kategorie oder Artikel" className="w-full rounded-lg border border-gray-600 bg-gray-900 px-3 py-2 outline-none focus:border-blue-500" />
                                    </label>
                                    {canEdit && <button type="button" onClick={() => { setEditingPurchaseList(null); setShowPurchaseListModal(true); }} className="rounded-lg bg-blue-600 px-4 py-2 font-semibold hover:bg-blue-500">+ Neue Liste</button>}
                                </div>
                                {loading ? (
                                    <div className="rounded-xl border border-gray-700 bg-gray-800 p-10 text-center text-gray-400">Listen werden geladen …</div>
                                ) : (
                                    <PurchaseListsView
                                        lists={purchaseLists}
                                        search={search}
                                        canEdit={canEdit}
                                        processingId={processingListId}
                                        onCreate={() => { setEditingPurchaseList(null); setShowPurchaseListModal(true); }}
                                        onEdit={list => { setEditingPurchaseList(list); setShowPurchaseListModal(true); }}
                                        onDelete={removePurchaseList}
                                        onRelease={releaseList}
                                    />
                                )}
                            </>
                        ) : activeTab === "archive" ? (
                            <>
                                <div data-tour="shop-archive-controls" className="mb-6 flex flex-wrap items-end justify-between gap-4 rounded-xl border border-gray-700 bg-gray-800 p-4">
                                    <label className="min-w-64 flex-1">
                                        <span className="mb-1.5 block text-xs uppercase tracking-wide text-gray-500">Archiv durchsuchen</span>
                                        <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Artikel, Lieferant, Nummer oder Kategorie" className="w-full rounded-lg border border-gray-600 bg-gray-900 px-3 py-2 outline-none focus:border-blue-500" />
                                    </label>
                                    {canEdit && <button type="button" onClick={() => { setEditingArchiveEntry(null); setShowArchiveModal(true); }} disabled={articles.length === 0 || suppliers.length === 0} className="rounded-lg bg-blue-600 px-4 py-2 font-semibold hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-40">+ Lieferantenvariante</button>}
                                </div>
                                {storageEntries.length > 0 && (
                                    <section className="mb-6">
                                        <h2 className="mb-3 text-lg font-semibold">Lagerartikel</h2>
                                        <StorageArticleCatalogView entries={storageEntries} suppliers={suppliers} search={search} />
                                    </section>
                                )}
                                {loading ? (
                                    <div className="rounded-xl border border-gray-700 bg-gray-800 p-10 text-center text-gray-400">Archiv wird geladen …</div>
                                ) : (
                                    <ArticleArchiveView
                                        entries={archiveEntries}
                                        search={search}
                                        canEdit={canEdit}
                                        processingId={processingArchiveId}
                                        onCreate={() => { setEditingArchiveEntry(null); setShowArchiveModal(true); }}
                                        onEdit={entry => { setEditingArchiveEntry(entry); setShowArchiveModal(true); }}
                                        onDelete={removeArchiveEntry}
                                        onActivate={activateArchiveEntry}
                                    />
                                )}
                            </>
                        ) : (
                            <>
                                <div data-tour="shop-controls" className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-gray-700 bg-gray-800 p-4">
                                    <div className="flex flex-1 flex-wrap items-end gap-4">
                                        <label className="min-w-64 flex-1">
                                            <span className="mb-1.5 block text-xs uppercase tracking-wide text-gray-500">Artikel suchen</span>
                                            <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Name, Nummer oder Kategorie" className="w-full rounded-lg border border-gray-600 bg-gray-900 px-3 py-2 outline-none focus:border-blue-500" />
                                        </label>
                                        <label className="min-w-64 flex-1">
                                            <span className="mb-1.5 block text-xs uppercase tracking-wide text-gray-500">Zielprojekt</span>
                                            <select value={selectedProjectId} onChange={event => setSelectedProjectId(event.target.value)} className="w-full rounded-lg border border-gray-600 bg-gray-900 px-3 py-2 outline-none focus:border-blue-500">
                                                {projects.length === 0 && <option value="">Keine Projekte verfügbar</option>}
                                                {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
                                            </select>
                                        </label>
                                    </div>

                                    <div className="flex flex-wrap items-end gap-3">
                                        <div>
                                            <span className="mb-1.5 block text-xs uppercase tracking-wide text-gray-500">Spalten</span>
                                            <div className="flex rounded-lg border border-gray-600 bg-gray-900 p-1" role="group" aria-label="Shop-Spalten">
                                                {[4, 3, 2, 1].map(columns => (
                                                    <button
                                                        key={columns}
                                                        type="button"
                                                        onClick={() => changeShopColumns(columns)}
                                                        aria-label={columns === 1 ? "1 Spalte (Listenansicht)" : `${columns} Spalten`}
                                                        aria-pressed={shopColumns === columns}
                                                        title={columns === 1 ? "Listenansicht" : `${columns} Spalten`}
                                                        className={`h-8 min-w-8 rounded-md px-2 text-sm font-medium ${shopColumns === columns ? "bg-blue-600 text-white" : "text-gray-400 hover:bg-gray-700 hover:text-white"}`}
                                                    >
                                                        {columns}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        {canEdit && (
                                            <div className="flex flex-wrap gap-2">
                                                <button type="button" onClick={() => setEditMode(current => !current)} className={`rounded-lg border px-4 py-2 font-medium ${editMode ? "border-amber-500 bg-amber-500/10 text-amber-300" : "border-gray-600 text-gray-300 hover:bg-gray-700"}`}>{editMode ? "Editiermodus aktiv" : "Editieren"}</button>
                                                {editMode && (
                                                    <>
                                                        <button type="button" onClick={() => { setEditingArticle(null); setShowArticleModal(true); }} className="rounded-lg border border-gray-600 px-4 py-2 text-gray-200 hover:bg-gray-700">+ Artikel</button>
                                                        <button type="button" onClick={() => { setEditingGroup(null); setShowGroupModal(true); }} className="rounded-lg border border-gray-600 px-4 py-2 text-gray-200 hover:bg-gray-700">+ Gruppe</button>
                                                        <button type="button" onClick={saveCatalog} disabled={catalogSaving} className="rounded-lg bg-blue-600 px-4 py-2 font-semibold hover:bg-blue-500 disabled:opacity-50">{catalogSaving ? "Speichert …" : "Katalog speichern"}</button>
                                                    </>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {loading ? (
                                    <div className="mt-6 rounded-xl border border-gray-700 bg-gray-800 p-10 text-center text-gray-400">Shop wird geladen …</div>
                                ) : shopEntries.groups.length === 0 && shopEntries.ungroupedArticles.length === 0 ? (
                                    <div className="mt-6 rounded-xl border border-dashed border-gray-700 bg-gray-800/60 p-12 text-center text-gray-400">
                                        {articles.length === 0 && articleGroups.length === 0 ? "Der Shop ist noch leer. Im Editiermodus kann der erste Artikel oder eine Gruppe angelegt werden." : "Keine passenden Artikel oder Gruppen gefunden."}
                                    </div>
                                ) : (
                                    <div className={`mt-6 grid gap-3 ${SHOP_GRID_CLASSES[shopColumns]}`}>
                                        {shopEntries.groups.map(group => (
                                            <ShopGroup
                                                key={group.id}
                                                group={group}
                                                articleCount={articles.filter(article => article.groupId === group.id).length}
                                                editMode={editMode}
                                                listView={shopColumns === 1}
                                                onOpen={() => setOpenGroupId(group.id)}
                                                onEdit={item => { setEditingGroup(item); setShowGroupModal(true); }}
                                                onDelete={deleteGroup}
                                            />
                                        ))}
                                        {shopEntries.ungroupedArticles.map(article => (
                                            <ShopArticle
                                                key={article.id}
                                                article={article}
                                                imageUrl={article.imageUrl || imageUrls[article.imageFileId]}
                                                supplierName={suppliers.find(supplier => supplier.id === article.supplierId)?.name}
                                                projectId={selectedProjectId}
                                                editMode={editMode}
                                                listView={shopColumns === 1}
                                                adding={addingArticleId === article.id}
                                                onAdd={addToProject}
                                                onEdit={openArticleEditor}
                                                onDuplicate={duplicateArticle}
                                                onDelete={deleteArticle}
                                            />
                                        ))}
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                </div>
            </main>

            {showArticleModal && (
                <ArticleModal
                    key={editingArticle?.id || "new"}
                    article={editingArticle}
                    groups={articleGroups}
                    suppliers={suppliers}
                    imageUrl={editingArticle?.imageUrl || imageUrls[editingArticle?.imageFileId]}
                    readOnly={!canEdit}
                    onClose={() => {
                        setShowArticleModal(false);
                        setEditingArticle(null);
                        if (linkedArticleId) setParams(current => { current.delete("article"); return current; }, { replace: true });
                    }}
                    onSave={upsertArticle}
                />
            )}

            {showShopFetchModal && (
                <ShopFetchSelectionModal
                    entries={[...articleCatalogEntries, ...storageEntries]}
                    suppliers={suppliers}
                    articles={articles}
                    groups={articleGroups}
                    onClose={() => setShowShopFetchModal(false)}
                    onStart={fetchShopData}
                />
            )}

            {showGroupModal && (
                <GroupModal
                    group={editingGroup}
                    articles={articles}
                    onClose={() => { setShowGroupModal(false); setEditingGroup(null); }}
                    onSave={upsertGroup}
                />
            )}

            {showPurchaseListModal && (
                <PurchaseListModal
                    list={editingPurchaseList}
                    articles={articles}
                    suppliers={suppliers}
                    onClose={() => { setShowPurchaseListModal(false); setEditingPurchaseList(null); }}
                    onSave={savePurchaseListEntry}
                />
            )}

            {showArchiveModal && (
                <ArticleArchiveModal
                    entry={editingArchiveEntry}
                    articles={articles}
                    suppliers={suppliers}
                    onClose={() => { setShowArchiveModal(false); setEditingArchiveEntry(null); }}
                    onSave={saveArchiveEntry}
                />
            )}

            {openGroup && (
                <GroupArticlesModal
                    group={openGroup}
                    articles={openGroupArticles}
                    imageUrls={imageUrls}
                    suppliers={suppliers}
                    projectId={selectedProjectId}
                    editMode={editMode}
                    addingArticleId={addingArticleId}
                    columns={shopColumns}
                    onClose={() => setOpenGroupId(null)}
                    onAdd={addToProject}
                    onEdit={openArticleEditor}
                    onDuplicate={duplicateArticle}
                    onDelete={deleteArticle}
                />
            )}
        </div>
    );
}
