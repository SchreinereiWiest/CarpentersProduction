import { useId, useMemo, useRef } from "react";

import MaterialSelect from "./MaterialSelect.jsx";
import FormulaNumberInput from "../FormulaNumberInput.jsx";
import { getEdgeMaterials } from "../../../../../../shared/materials/material-utils.js";
import { CABINET_TRANSFER_OPTIONS, DEFAULT_CABINET_TRANSFER } from "../../../workspace/cabinetPropertyTransfer.js";


export default function CabinetProperties({
    activeCabinet,
    updateActiveCabinet,
    onLayoutChange,
    materials,
    loadingMaterials,
    materialError,
    measurementVariables = [],
    onApplyMultiple,
    transferOptions = DEFAULT_CABINET_TRANSFER,
    onTransferOptionsChange,
    selectedCabinetCount = 0
}) {

    const edgeMaterials = useMemo(
        () => getEdgeMaterials(materials, [
            activeCabinet?.edgeTopMaterialId, activeCabinet?.edgeBottomMaterialId, activeCabinet?.frontEdgeMaterialId
        ]),
        [materials, activeCabinet?.edgeTopMaterialId, activeCabinet?.edgeBottomMaterialId, activeCabinet?.frontEdgeMaterialId]
    );
    const transferDialog = useRef(null);
    const transferTitleId = useId();
    const transferLabel = CABINET_TRANSFER_OPTIONS.filter(option => transferOptions[option.key])
        .map(option => option.label).join(" + ");

    if (!activeCabinet) {
        return null;
    }

    const updateDimension = (field, expression, evaluation) => {
        updateActiveCabinet({
            measurementExpressions: {
                ...(activeCabinet.measurementExpressions ?? {}),
                [field]: expression
            },
            ...(evaluation.valid ? { [field]: evaluation.value } : {})
        });
    };

    return (

        <div className="
            mt-2
            space-y-2
        ">

            {/* =================================================
                Korpus
            ================================================= */}

            <section>

                


                <label className="block">
                    <span className="text-xs text-gray-400">Bezeichnung</span>
                    <input
                        type="text"
                        value={activeCabinet.name ?? ""}
                        onChange={event => updateActiveCabinet({ name: event.target.value })}
                        className="mt-1 w-full rounded-md border border-gray-700 bg-gray-800 px-3 py-2 text-sm text-gray-100 outline-none focus:border-amber-500"
                    />
                </label>

                <section className="
                border-t
                border-gray-800
            ">


                <div className="mt-3 grid grid-cols-3 gap-2">
                    <FormulaNumberInput
                        label="Breite"
                        value={activeCabinet.width}
                        expression={activeCabinet.measurementExpressions?.width}
                        variables={measurementVariables}
                        compactResult
                        onChange={(expression, evaluation) => updateDimension("width", expression, evaluation)}
                    />
                    <FormulaNumberInput
                        label="Höhe"
                        value={activeCabinet.height}
                        expression={activeCabinet.measurementExpressions?.height}
                        variables={measurementVariables}
                        compactResult
                        onChange={(expression, evaluation) => updateDimension("height", expression, evaluation)}
                    />
                    <FormulaNumberInput
                        label="Tiefe"
                        value={activeCabinet.depth}
                        expression={activeCabinet.measurementExpressions?.depth}
                        variables={measurementVariables}
                        compactResult
                        onChange={(expression, evaluation) => updateDimension("depth", expression, evaluation)}
                    />
                </div>

            </section>

            </section>


            {/* =================================================
                Materialien
            ================================================= */}

            <section>


                <div className="
                    space-y-2
                ">

                    <MaterialSelect
                        label="Korpusmaterial"
                        value={
                            activeCabinet.materialId
                        }
                        materials={
                            materials
                        }
                        loading={
                            loadingMaterials
                        }
                        error={
                            materialError
                        }
                        onChange={(value) =>
                            updateActiveCabinet({
                                materialId: value,
                                backPanel: activeCabinet.backPanel?.materialSource === "legacy" ||
                                    activeCabinet.backPanel?.materialManuallyChanged === true ||
                                    activeCabinet.backPanel?.manualMaterial === true
                                    ? activeCabinet.backPanel
                                    : { ...(activeCabinet.backPanel ?? {}), materialId: value }
                            })
                        }
                    />

                    <MaterialSelect
                        label="Frontmaterial"
                        value={
                            activeCabinet.frontMaterialId
                        }
                        materials={
                            materials
                        }
                        loading={
                            loadingMaterials
                        }
                        error={
                            materialError
                        }
                        onChange={(value) =>
                            updateActiveCabinet({
                                frontMaterialId: value
                            })
                        }
                    />


                    <MaterialSelect
                        label="Kante oben"
                        includeEdges
                        value={
                            activeCabinet.edgeTopMaterialId
                        }
                        materials={
                            edgeMaterials
                        }
                        loading={
                            loadingMaterials
                        }
                        error={
                            materialError
                        }
                        onChange={(value) =>
                            updateActiveCabinet({
                                edgeTopMaterialId:
                                    value
                            })
                        }
                    />


                    <MaterialSelect
                        label="Kante unten"
                        includeEdges
                        value={
                            activeCabinet.edgeBottomMaterialId
                        }
                        materials={
                            edgeMaterials
                        }
                        loading={
                            loadingMaterials
                        }
                        error={
                            materialError
                        }
                        onChange={(value) =>
                            updateActiveCabinet({
                                edgeBottomMaterialId:
                                    value
                            })
                        }
                    />


                    <MaterialSelect
                        label="Frontkante"
                        includeEdges
                        value={
                            activeCabinet.frontEdgeMaterialId
                        }
                        materials={
                            edgeMaterials
                        }
                        loading={
                            loadingMaterials
                        }
                        error={
                            materialError
                        }
                        onChange={(value) =>
                            updateActiveCabinet({
                                frontEdgeMaterialId:
                                    value
                            })
                        }
                    />

                </div>

            </section>

            {/* =================================================
    Rückwand
================================================= */}

            <section>

                <div className="
        text-xs
        uppercase
        tracking-wide
        text-gray-500
    ">
                    Rückwand
                </div>


                <div className="space-y-2">

                    {/* Rückwandkonstruktion */}

                    <label className="block">

                        <span className="
                text-xs
                text-gray-400
            ">
                            Ausführung
                        </span>


                        <select
                            value={
                                activeCabinet.backPanel?.construction ??
                                "butt"
                            }
                            onChange={(event) =>
                                updateActiveCabinet({

                                    backPanel: {

                                        ...(activeCabinet.backPanel ?? {}),

                                        construction:
                                            event.target.value

                                    }
                                })
                            }
                            className="
                    
                    w-full
                    rounded-lg
                    border
                    border-gray-700
                    bg-gray-800
                    px-3
                    py-2
                    text-sm
                    text-white
                    outline-none
                    focus:border-blue-500
                "
                        >

                            <option value="butt">
                                Stumpf
                            </option>

                            <option value="rabbet">
                                Falz
                            </option>

                            <option value="groove">
                                Nut geschlossen
                            </option>

                            <option value="grooveOpen">
                                Nut oben offen
                            </option>

                        </select>

                    </label>


                    {/* Durchgehendes Bauteil */}

                    <label className="block">

                        <span className="
                text-xs
                text-gray-400
            ">
                            Durchgehend
                        </span>


                        <select
                            value={
                                activeCabinet.continuous ??
                                "side"
                            }
                            onChange={(event) =>
                                updateActiveCabinet({

                                    continuous:
                                        event.target.value
                                    
                                })
                            }
                            className="
                    mt-1
                    w-full
                    rounded-lg
                    border
                    border-gray-700
                    bg-gray-800
                    px-3
                    py-2
                    text-sm
                    text-white
                    outline-none
                    focus:border-blue-500
                "
                        >

                            <option value="side">
                                Seite durchgehend
                            </option>

                            <option value="bottom">
                                Boden durchgehend
                            </option>

                        </select>

                    </label>

                </div>

            </section>


            {/* =================================================
                Abmessungen
            ================================================= */}

            <label className="
                                        flex
                                        items-center
                                        gap-2
                                        text-sm
                                        text-gray-300
                                        mt-4
                                    ">

                                        <input
                                            type="checkbox"
                                            checked={
                                                activeCabinet.spax
                                            }
                                            onChange={(event) => updateActiveCabinet({

                                    spax:event.target.checked })}
                                            className="
                                                h-4
                                                w-4
                                                rounded
                                                border-gray-700
                                                bg-gray-800
                                            "
                                        />

                                        Geschraubt

</label>

{/* ===================================================== */}
{/* Korpusaufbau */}
{/* ===================================================== */}

<section className="border-t border-gray-800 pt-3">

    <div className="
        text-xs
        uppercase
        tracking-wide
        text-gray-500
        mb-2
    ">
        Korpusaufbau
    </div>


    {/* Boden */}

    <div className="
        rounded
        border
        border-gray-800
        bg-gray-900/50
        p-3
        space-y-3
    ">

        <label className="block">

            <span className="
                text-xs
                text-gray-400
            ">
                Bodenabstand
            </span>

            <div className="flex items-center gap-2">

                <input
                    type="number"
                    min="0"
                    step="1"
                    value={
                        activeCabinet.bottomOffset ??
                        0
                    }
                    onChange={(event) => {

                        const value =
                            Math.max(
                                0,
                                Number(
                                    event.target.value
                                ) || 0
                            );

                        onLayoutChange?.({
                            bottomOffset: value
                        });

                    }}
                    className="
                        w-full
                        rounded-lg
                        border
                        border-gray-700
                        bg-gray-800
                        px-3
                        py-2
                        text-sm
                        text-white
                        outline-none
                        focus:border-blue-500
                    "
                />

                <span className="
                    text-xs
                    text-gray-500
                ">
                    mm
                </span>

            </div>

        </label>


        <label className="
            flex
            items-center
            gap-2
            text-sm
            text-gray-300
        ">

            <input
                type="checkbox"
                checked={
                    activeCabinet.bottomExists ??
                    true
                }
                onChange={(event) => {

                    onLayoutChange?.({
                        bottomExists:
                            event.target.checked
                    });

                }}
                className="
                    h-4
                    w-4
                    rounded
                    border-gray-700
                    bg-gray-800
                "
            />

            Boden vorhanden

        </label>

    </div>


    {/* Deckel */}

    <div className="
        mt-2
        rounded
        border
        border-gray-800
        bg-gray-900/50
        p-3
        space-y-3
    ">

        <label className="block">

            <span className="
                text-xs
                text-gray-400
            ">
                Deckelabstand
            </span>

            <div className="flex items-center gap-2">

                <input
                    type="number"
                    min="0"
                    step="1"
                    value={
                        activeCabinet.topOffset ??
                        0
                    }
                    onChange={(event) => {

                        const value =
                            Math.max(
                                0,
                                Number(
                                    event.target.value
                                ) || 0
                            );

                        onLayoutChange?.({
                            topOffset: value
                        });

                    }}
                    className="
                        w-full
                        rounded-lg
                        border
                        border-gray-700
                        bg-gray-800
                        px-3
                        py-2
                        text-sm
                        text-white
                        outline-none
                        focus:border-blue-500
                    "
                />

                <span className="
                    text-xs
                    text-gray-500
                ">
                    mm
                </span>

            </div>

        </label>


        <label className="
            flex
            items-center
            gap-2
            text-sm
            text-gray-300
        ">

            <input
                type="checkbox"
                checked={
                    activeCabinet.topExists ??
                    true
                }
                onChange={(event) => {

                    onLayoutChange?.({
                        topExists:
                            event.target.checked
                    });

                }}
                className="
                    h-4
                    w-4
                    rounded
                    border-gray-700
                    bg-gray-800
                "
            />

            Deckel vorhanden

        </label>

    </div>

</section>

            <div className="flex items-stretch gap-2">
                <button
                    type="button"
                    disabled={selectedCabinetCount === 0 || !transferLabel}
                    onClick={onApplyMultiple}
                    className="min-w-0 flex-1 rounded-md border border-amber-700/70 bg-amber-950/20 px-3 py-2 text-sm text-amber-200 hover:bg-amber-950/40 disabled:cursor-not-allowed disabled:opacity-35"
                >
                    {transferLabel ? `${transferLabel} übernehmen` : "Übernehmen"}
                    <span className="block text-xs">
                        {selectedCabinetCount === 1 ? "Auf 1 ausgewählten Korpus" : `Auf ${selectedCabinetCount} ausgewählte Korpusse`}
                    </span>
                </button>
                <button
                    type="button"
                    onClick={() => transferDialog.current.showModal()}
                    aria-label="Übertragungseinstellungen"
                    aria-haspopup="dialog"
                    title="Übertragungseinstellungen"
                    className="rounded-md border border-white/10 bg-gray-800 px-2.5 text-gray-200 hover:bg-gray-700"
                >
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" className="h-4 w-4">
                        <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-7 7a2.1 2.1 0 0 1-3-3l7-7a6 6 0 0 1 7.9-7.9z" />
                    </svg>
                </button>
            </div>
            <dialog
                ref={transferDialog}
                aria-labelledby={transferTitleId}
                className="m-auto w-11/12 max-w-sm rounded-xl border border-gray-700 bg-gray-900 p-5 text-gray-100 backdrop:bg-black/70"
            >
                <h2 id={transferTitleId} className="text-base font-semibold">Übertragungseinstellungen</h2>
                <div className="mt-4 space-y-3">
                    {CABINET_TRANSFER_OPTIONS.map(({ key, label }) => (
                        <label key={key} className="flex cursor-pointer items-center justify-between gap-3 text-sm">
                            {label}
                            <input
                                type="checkbox"
                                role="switch"
                                checked={Boolean(transferOptions[key])}
                                onChange={event => onTransferOptionsChange?.({ ...transferOptions, [key]: event.target.checked })}
                                className="peer sr-only"
                            />
                            <span aria-hidden="true" className="relative h-5 w-9 shrink-0 rounded-full bg-gray-700 transition after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-amber-600 peer-checked:after:translate-x-4 peer-focus-visible:outline-2 peer-focus-visible:outline-amber-400" />
                        </label>
                    ))}
                </div>
                <form method="dialog" className="mt-5 flex justify-end">
                    <button className="rounded-md border border-gray-700 bg-gray-800 px-3 py-1.5 text-sm hover:bg-gray-700">Fertig</button>
                </form>
            </dialog>

        </div>
    );
}
