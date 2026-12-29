import { Fragment, useEffect, useMemo, useState } from 'react'
import SideBar from '../../shared/components/sideBar.jsx'
import axios from 'axios';
import {MaterialModal} from "./materialModal.jsx"
import { updateQuantity } from './updateMaterial.jsx';
import { getMaterialThickness } from "../../shared/materials/material-utils.js";
import InventoryDisplayDialog from "./InventoryDisplayDialog.jsx";
import InventoryReleaseForm from "./InventoryReleaseForm.jsx";
import { useAuth } from "../../app/providers/AuthContext.js";
import { DEFAULT_INVENTORY_DISPLAY, getInventoryFilterOptions, getStock, groupInventoryMaterials, loadInventoryDisplay, saveInventoryDisplay, thicknessLabel } from "./inventoryDisplay.js";

function increaseQuantity(material, setMaterials) {

    updateQuantity(
        material.id,
        getStock(material) + 1,
        setMaterials
    );

}


function decreaseQuantity(material, setMaterials) {

    if (getStock(material) <= 0) {
        return;
    }

    updateQuantity(
        material.id,
        getStock(material) - 1,
        setMaterials
    );
}

function ShowStorage() {

const user = useAuth()?.user;
const canRelease = user?.features?.includes("shop");
const canDelete = ["admin", "manager"].includes(user?.role);
const tenantId = user?.tenant?.id ?? null;
const columnCount = canRelease ? 7 : 6;
const [materials, setMaterials] =
useState([]);

const [loading, setLoading] =
useState(true);

const [error, setError] =
useState(null);

useEffect(() => {

const loadMaterials =
async () => {

try {

setLoading(true);

const response = await axios.get("/api/materials/get");

setMaterials(
response.data.materials
);

} catch (error) {

console.error(
"Materialien konnten nicht geladen werden:",
error
);

setError(
"Materialien konnten nicht geladen werden."
);

} finally {

setLoading(false);

}

};

loadMaterials();

}, []);

const [showMaterialModal, setShowMaterialModal] = useState(false);
const [selectedMaterial, setSelectedMaterial] = useState(null);
const [searchQuery, setSearchQuery] = useState("");
const [display, setDisplay] = useState(null);
const [showDisplayDialog, setShowDisplayDialog] = useState(false);
const displayReady = display?.tenantId === tenantId;
const displaySettings = displayReady ? display.settings : DEFAULT_INVENTORY_DISPLAY;
useEffect(() => {
    let active = true;
    loadInventoryDisplay(tenantId).then(settings => {
        if (active) setDisplay({ tenantId, settings });
    });
    return () => { active = false; };
}, [tenantId]);
const materialGroups = useMemo(
    () => groupInventoryMaterials(materials, searchQuery, displaySettings),
    [materials, searchQuery, displaySettings]
);
const filterOptions = useMemo(() => getInventoryFilterOptions(materials), [materials]);
const hasFilters = !displaySettings.showEdges || !displaySettings.showZeroStock || displaySettings.hiddenThicknesses.length > 0 || displaySettings.hiddenCategories.length > 0;
const hasCustomSort = displaySettings.sort.some((rule, index) => {
    const defaultRule = DEFAULT_INVENTORY_DISPLAY.sort[index];
    return rule.field !== defaultRule.field || rule.direction !== defaultRule.direction;
});
const visibleMaterialCount = materialGroups.reduce(
    (count, group) => count + group.materials.length,
    0
);

return (

<div className="
                bg-gray-900
                text-white
                h-screen
                overflow-hidden
                flex
            ">

    <SideBar selected={6} />

    <main className="
                    flex-1
                    min-w-0
                    overflow-y-auto
                    p-4
                    sm:p-6
                    xl:p-8
                ">

        <div className="
                        flex
                        flex-col
                        items-start
                        justify-between
                        gap-4
                        mb-6
                        sm:items-center
                        sm:flex-row
                        xl:mb-8
                    ">

            <div>

                <h1 className="
                                text-2xl
                                sm:text-3xl
                                font-bold
                            ">
                    Lagerverwaltung
                </h1>

                <p className="
                                mt-2
                                text-gray-400
                            ">
                    Materialien und Lagerbestand verwalten
                </p>

            </div>

            <button className="
                            w-full
                            rounded-lg
                            bg-blue-600
                            px-4
                            py-2
                            font-medium
                            hover:bg-blue-500
                            sm:w-auto
                        " onClick={() => {
                            setSelectedMaterial(null);
                            setShowMaterialModal(true);
                        }}
                >
                + Material hinzufügen
            </button>

        </div>

        {showDisplayDialog && (
            <InventoryDisplayDialog
                settings={displaySettings}
                options={filterOptions}
                onClose={() => setShowDisplayDialog(false)}
                onApply={settings => {
                    setDisplay({ tenantId, settings });
                    void saveInventoryDisplay(settings, tenantId);
                    setShowDisplayDialog(false);
                }}
            />
        )}

        {showMaterialModal && (

        <MaterialModal
            material={selectedMaterial}
            onClose={() => {
                setShowMaterialModal(false);
                setSelectedMaterial(null);
            }}
            onSaved={(material, linkedEdge) => {
                setMaterials(previous => [
                    ...previous.filter(item => item.id !== material.id),
                    material,
                    ...(linkedEdge ? [linkedEdge] : [])
                ]);
            }}
            onDeleted={canDelete ? (id, updatedPlates) => {
                const byId = new Map(updatedPlates.map(plate => [plate.id, plate]));
                setMaterials(previous => previous.filter(item => item.id !== id).map(item => byId.get(item.id) ?? item));
            } : undefined}

            />

            )}

            {(loading || !displayReady) && (

            <div className="
                            text-gray-400
                        ">
                Materialien werden geladen...
            </div>

            )}

            {error && (

            <div className="
                            rounded-lg
                            border
                            border-red-800
                            bg-red-900/30
                            p-4
                            text-red-300
                        ">
                {error}
            </div>

            )}

            {!loading && displayReady && !error && (
                <div className="mb-4">
                    <label htmlFor="material-search" className="sr-only">
                        Materialien suchen
                    </label>
                    <div className="flex items-center gap-2">
                    <div className="relative w-full max-w-xl">
                        <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-gray-500" aria-hidden="true">
                            ⌕
                        </span>
                        <input
                            id="material-search"
                            type="search"
                            value={searchQuery}
                            onChange={event => setSearchQuery(event.target.value)}
                            placeholder="Materialien suchen …"
                            className="w-full rounded-lg border border-gray-700 bg-gray-800 py-2.5 pl-10 pr-4 text-white outline-none placeholder:text-gray-500 focus:border-blue-500"
                        />
                    </div>
                    <button
                        type="button"
                        aria-haspopup="dialog"
                        title="Filter und Sortierung"
                        onClick={() => setShowDisplayDialog(true)}
                        className={`inline-flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2.5 text-sm font-medium transition ${hasFilters || hasCustomSort
                            ? "border-blue-500/70 bg-blue-950 text-blue-200"
                            : "border-gray-700 bg-gray-800 text-gray-200 hover:bg-gray-700"
                        }`}
                    >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden="true">
                            <path d="M4 5h16l-6 7v5l-4 2v-7z" />
                        </svg>
                        Filter <span className="sr-only">und Sortierung</span>
                    </button>
                    </div>
                    {(searchQuery || hasFilters) && (
                        <p className="mt-2 text-sm text-gray-400">
                            {visibleMaterialCount} {visibleMaterialCount === 1 ? "Material" : "Materialien"} gefunden
                        </p>
                    )}
                </div>
            )}

            {!loading && displayReady &&
            !error && (

            <div className="
                            overflow-hidden
                            rounded-xl
                            border
                            border-gray-700
                            bg-gray-800
                        ">

                <table className="responsive-card-table
                                w-full
                                text-left
                            ">

                    <thead className="
                                    border-b
                                    border-gray-700
                                    bg-gray-800
                                ">

                        <tr>

                            <th className="px-6 py-4">
                                Material
                            </th>

                            <th className="px-6 py-4">
                                Hersteller
                            </th>

                            <th className="px-6 py-4">
                                Kategorie
                            </th>

                            <th className="px-6 py-4">
                                Stärke / Länge
                            </th>

                            <th className="px-6 py-4">
                                Nettopreis
                            </th>

                            <th className="px-6 py-4 text-left">
                                Lagerbestand
                            </th>
                            {canRelease && <th className="px-6 py-4">Bestellmenge</th>}

                        </tr>

                    </thead>

                    <tbody>

                        {materialGroups.map(group => {
                        const showThicknessDividers = group.key !== "edge" && displaySettings.sort[0].field === "thickness" &&
                            getMaterialThickness(group.materials[0]) !== getMaterialThickness(group.materials.at(-1));
                        return (
                        <Fragment key={group.key}>
                        <tr className="inventory-category-divider bg-gray-900/70">
                            <td colSpan={columnCount} className="px-6 py-3">
                                <div className="flex items-center gap-4">
                                    <span className="whitespace-nowrap text-xs font-semibold uppercase tracking-wider text-blue-300">
                                        {group.label}
                                    </span>
                                    <span className="h-px flex-1 bg-gray-600" aria-hidden="true" />
                                    <span className="text-xs text-gray-500">
                                        {group.materials.length}
                                    </span>
                                </div>
                            </td>
                        </tr>

                        {group.materials.map((material, index) => {
                        const thickness = getMaterialThickness(material);
                        const isEdge = material.kind === "edge";
                        const price = isEdge ? material.edgePricePerMeter : material.pricePerSquareMeter;
                        const thicknessChanged = index > 0 && thickness !== getMaterialThickness(group.materials[index - 1]);
                        return (
                        <Fragment key={material.id}>
                        {showThicknessDividers && (index === 0 || thicknessChanged) && (
                            <tr className="inventory-thickness-divider bg-gray-800/70 text-gray-400">
                                <td colSpan={columnCount} className="px-6 py-1.5">
                                    <div className="flex items-center gap-3">
                                        <span className="shrink-0 text-xs tabular-nums">{thicknessLabel(thickness)}</span>
                                        <span aria-hidden="true" className="h-px flex-1 bg-gray-700" />
                                    </div>
                                </td>
                            </tr>
                        )}

                        <tr
                            tabIndex={0}
                            title="Material bearbeiten"
                            onClick={() => {
                                setSelectedMaterial(material);
                                setShowMaterialModal(true);
                            }}
                            onKeyDown={(event) => {
                                if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                                    event.preventDefault();
                                    setSelectedMaterial(material);
                                    setShowMaterialModal(true);
                                }
                            }}
                            className={`
                                            border-b
                                            border-gray-700
                                            cursor-pointer
                                            hover:bg-gray-700/50
                                            focus:bg-gray-700/50
                                            focus:outline-none
                                            ${!showThicknessDividers && thicknessChanged ? "inventory-thickness-change" : ""}
                                        `}>

                            <td data-label="Material" className="
                                                px-6
                                                py-4
                                            ">

                                <div className="
                                                    font-medium
                                                ">
                                    {material.name}
                                </div>

                                {material.materialNumber && (

                                <div className="
                                                        text-sm
                                                        text-gray-400
                                                    ">
                                    {material.materialNumber}
                                </div>

                                )}

                            </td>

                            <td data-label="Hersteller" className="px-6 py-4">

                                {material.manufacturer || "-"}

                            </td>

                            <td data-label="Kategorie" className="px-6 py-4">

                                {material.category || "-"}

                            </td>

                            <td data-label="Stärke / Länge" className="px-6 py-4">
                                {isEdge ? `${material.edgePurchaseLength} m / Rolle` : thickness === null ? "–" : thicknessLabel(thickness)}
                            </td>

                            <td data-label="Nettopreis" className="px-6 py-4">
                                {price != null ? `${price} € / ${isEdge ? "m" : "m²"}` : "–"}
                            </td>

                            <td data-label="Lagerbestand" className="px-6 py-4">

                                <div className="
                                    flex
                                    items-center
                                    gap-3
                                ">

                                    <button
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            decreaseQuantity(material, setMaterials);
                                        }}
                                        className="
                                            flex
                                            h-8
                                            w-8
                                            items-center
                                            justify-center
                                            rounded-lg
                                            bg-gray-700
                                            text-lg
                                            font-bold
                                            text-white
                                            transition
                                            hover:bg-red-600
                                            disabled:cursor-not-allowed
                                            disabled:opacity-40
                                        "
                                        disabled={getStock(material) <= 0}
                                    >
                                        −
                                    </button>


                                    <span className="
                                        min-w-[40px]
                                        text-center
                                        font-semibold
                                    ">
                                        {getStock(material)}{isEdge && <span className="ml-1 text-xs text-gray-400">Rollen</span>}
                                    </span>


                                    <button
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            increaseQuantity(material, setMaterials);
                                        }}
                                        className="
                                            flex
                                            h-8
                                            w-8
                                            items-center
                                            justify-center
                                            rounded-lg
                                            bg-gray-700
                                            text-lg
                                            font-bold
                                            text-white
                                            transition
                                            hover:bg-green-600
                                        "
                                    >
                                        +
                                    </button>

                                </div>

                            </td>

                            {canRelease && (
                                <td data-label="Bestellmenge" className="px-6 py-4">
                                    <InventoryReleaseForm material={material} />
                                </td>
                            )}
                        </tr>
                        </Fragment>
                        );
                        })}
                        </Fragment>
                        );
                        })}

                        {visibleMaterialCount === 0 && (
                            <tr>
                                <td colSpan={columnCount} className="px-6 py-10 text-center text-gray-400">
                                    {searchQuery
                                        ? `Keine Materialien für „${searchQuery}“ gefunden.`
                                        : hasFilters ? "Keine Materialien entsprechen den Filtern." : "Keine Materialien vorhanden."}
                                </td>
                            </tr>
                        )}

                    </tbody>

                </table>

            </div>

            )}

    </main>

</div>

);

}

export default ShowStorage;
