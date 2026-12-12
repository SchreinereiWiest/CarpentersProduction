import { useEditorCommands } from "../../../shared/workspace/editor-commands.js";
import { useEditorHistory } from "../../../shared/workspace/editor-history.js";
import { useId, useRef } from "react";
import NestingSettingsRemaining from "./nestingSettingsRemaining.jsx";

function NestingSettingsModal({
    settings,
    activeSheet,
    rotationLocked = false,
    saveLabel = "Speichern",
    setSettings,
    onClose
}) {

    const editor = useEditorHistory({ localSettings: settings, remainingPlates: settings?.remainingPlates ?? [] });
    const { localSettings, remainingPlates } = editor.history.present;
    const editorRef = useRef(null);
    const fieldId = useId();
    const setLocalSettings = update => editor.commit(current => ({ ...current, localSettings: update(current.localSettings) }));
    const setRemainingPlates = update => editor.commit(current => ({
        ...current,
        remainingPlates: typeof update === "function" ? update(current.remainingPlates) : update
    }));
    useEditorCommands({
        scopeRef: editorRef,
        save: handleSave,
        undo: editor.undo,
        redo: editor.redo,
        canUndo: editor.canUndo,
        canRedo: editor.canRedo
    });


    function handleChange(event) {
        const {
            name,
            value,
            type,
            checked
        } = event.target;


        setLocalSettings(prev => ({

            ...prev,

            remainingPlates: remainingPlates,

            [name]:
                type === "checkbox"
                    ? checked
                    : Number(value)

        }));

    }

    function toggleNestingMode() {
        setLocalSettings((prev) => ({
            ...prev,
            nestingMode: prev.nestingMode === "2d" ? "1d" : "2d"
        }));
    }


    function handleSave() {

        setSettings(prev => {
    const newSettings = [...prev];

    newSettings[activeSheet] = {
        ...newSettings[activeSheet],
        ...localSettings,
        remainingPlates: remainingPlates
    };
    return newSettings;
});

        onClose();

    }

    

    return (

        <div ref={editorRef} {...editor.captureProps} role="dialog" aria-modal="true" aria-label="Nesting Einstellungen" className="
            fixed
            inset-0
            z-50
            flex
            items-center
            justify-center
            bg-black/50
            backdrop-blur-sm
        ">

            <div className="
                w-[min(700px,calc(100%-2rem))]
                max-h-[90dvh]
                overflow-y-auto
                rounded-2xl
                border
                border-white/10
                bg-gray-900/95
                p-6
                text-white
                shadow-2xl
            ">

                <h2 className="
                    mb-6
                    text-2xl
                    font-bold
                ">
                    Nesting Einstellungen
                </h2>

                <div className="grid
    grid-cols-1
    gap-6
    sm:grid-cols-2">
                    <div className="
                        space-y-4
                    ">

                        {/* Margin */}

                        <div>
                            <label htmlFor={`${fieldId}-margin`} className="
                                mb-1
                                block
                                text-sm
                                text-gray-300
                            ">
                                Rand zur Außenkante
                            </label>

                            <input
                                type="number"
                                id={`${fieldId}-margin`}
                                name="margin"
                                value={localSettings.margin}
                                onChange={handleChange}
                                className="
                                    w-full
                                    rounded-lg
                                    bg-gray-800
                                    px-3
                                    py-2
                                    outline-none
                                    ring-1
                                    ring-gray-700
                                    focus:ring-blue-500
                                "
                            />
                        </div>

                        {/* Gap */}

                        <div>
                            <label htmlFor={`${fieldId}-gap`} className="
                                mb-1
                                block
                                text-sm
                                text-gray-300
                            ">
                                Abstand zwischen Teilen
                            </label>

                            <input
                                type="number"
                                id={`${fieldId}-gap`}
                                name="gap"
                                value={localSettings.gap}
                                onChange={handleChange}
                                className="
                                    w-full
                                    rounded-lg
                                    bg-gray-800
                                    px-3
                                    py-2
                                    outline-none
                                    ring-1
                                    ring-gray-700
                                    focus:ring-blue-500
                                "
                            />
                        </div>

                        {/* Cut Gap */}

                        <div>
                            <label htmlFor={`${fieldId}-stripDifference`} htmlFor={`${fieldId}-cutGap`} className="
                                mb-1
                                block
                                text-sm
                                text-gray-300
                            ">
                                Sägeschnitt
                            </label>

                            <input
                                type="number"
                                id={`${fieldId}-cutGap`}
                                name="cutGap"
                                value={localSettings.cutGap}
                                onChange={handleChange}
                                className="
                                    w-full
                                    rounded-lg
                                    bg-gray-800
                                    px-3
                                    py-2
                                    outline-none
                                    ring-1
                                    ring-gray-700
                                    focus:ring-blue-500
                                "
                            />
                        </div>


                        {/* Strip Difference */}

                        <div>
                            <label className="
                                mb-1
                                block
                                text-sm
                                text-gray-300
                            ">
                                Strip Difference
                            </label>

                            <input
                                type="number"
                                id={`${fieldId}-stripDifference`}
                                name="stripDifference"
                                value={localSettings.stripDifference}
                                onChange={handleChange}
                                className="
                                    w-full
                                    rounded-lg
                                    bg-gray-800
                                    px-3
                                    py-2
                                    outline-none
                                    ring-1
                                    ring-gray-700
                                    focus:ring-blue-500
                                "
                            />
                        </div>


                        {/* Number of 2D placement orderings to compare. */}
                        <div>
                            <label htmlFor={`${fieldId}-optimizationPasses`} className="mb-1 block text-sm text-gray-300">
                                Optimierungspässe (2D)
                            </label>
                            <input
                                type="number"
                                id={`${fieldId}-optimizationPasses`}
                                name="optimizationPasses"
                                min="0"
                                max="8"
                                step="1"
                                value={localSettings.optimizationPasses ?? 8}
                                onChange={handleChange}
                                className="w-full rounded-lg bg-gray-800 px-3 py-2 outline-none ring-1 ring-gray-700 focus:ring-blue-500"
                            />
                        </div>

                        {/* Sheet Offset */}

                        <div>
                            <label htmlFor={`${fieldId}-sheetOffset`} className="
                                mb-1
                                block
                                text-sm
                                text-gray-300
                            ">
                                Abstand zwischen Platten
                            </label>

                            <input
                                type="number"
                                id={`${fieldId}-sheetOffset`}
                                name="sheetOffset"
                                value={localSettings.sheetOffset}
                                onChange={handleChange}
                                className="
                                    w-full
                                    rounded-lg
                                    bg-gray-800
                                    px-3
                                    py-2
                                    outline-none
                                    ring-1
                                    ring-gray-700
                                    focus:ring-blue-500
                                "
                            />
                        </div>


                        {/* Rotation */}

                        <label className="
                            flex
                            cursor-pointer
                            items-center
                            justify-between
                            rounded-lg
                            bg-gray-800
                            p-3
                        ">

                            <span className="
                                text-sm
                                text-gray-300
                            ">
                                {rotationLocked
                                    ? "Teile drehen (wegen Maserung gesperrt)"
                                    : "Teile drehen erlaubt"}
                            </span>

                            <input
                                type="checkbox"
                                name="allowRotation"
                                checked={
                                    localSettings.allowRotation
                                }
                                onChange={handleChange}
                                disabled={rotationLocked}
                                title={rotationLocked
                                    ? "Das Lagermaterial besitzt eine Maserung."
                                    : undefined}
                                className="
                                    h-5
                                    w-5
                                    disabled:cursor-not-allowed
                                    disabled:opacity-50
                                "
                            />

                        </label>

                    </div>
                    
                    <div className="space-y-4">
                        {/* Umschalter für 1D- und 2D-Nesting oben in der rechten Spalte. */}
                        <div>
                            <label className="mb-2 block text-sm text-gray-300">
                                Nesting-Verfahren
                            </label>
                            <div className="flex items-center justify-between rounded-lg bg-gray-800 p-3">
                                <span className={`text-sm ${localSettings.nestingMode === "2d" ? "text-gray-500" : "text-white"}`}>
                                    1D
                                </span>
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={localSettings.nestingMode === "2d"}
                                    aria-label="2D-Nesting aktivieren"
                                    onClick={toggleNestingMode}
                                    className={`relative h-7 w-12 rounded-full transition-colors ${localSettings.nestingMode === "2d" ? "bg-blue-600" : "bg-gray-600"}`}
                                >
                                    <span
                                        className={`absolute left-1 top-1 h-5 w-5 rounded-full bg-white transition-transform ${localSettings.nestingMode === "2d" ? "translate-x-5" : "translate-x-0"}`}
                                    />
                                </button>
                                <span className={`text-sm ${localSettings.nestingMode === "2d" ? "text-white" : "text-gray-500"}`}>
                                    2D
                                </span>
                            </div>
                            <div className="mt-1 text-center text-xs text-gray-400">
                                {localSettings.nestingMode === "2d" ? "Freiflächen auffüllen" : "Kantenorientierte Strips"}
                            </div>
                        </div>

                        <NestingSettingsRemaining
                            remainingPlates={remainingPlates}
                            setRemainingPlates={setRemainingPlates}
                        />
                    </div>
                    
                </div>

                {/* Footer */}

                <div className="
                    mt-8
                    flex
                    justify-end
                    gap-3
                ">

                    <button
                        onClick={onClose}
                        className="
                            rounded-lg
                            bg-gray-700
                            px-5
                            py-2
                            transition
                            hover:bg-gray-600
                        "
                    >
                        Abbrechen
                    </button>


                    <button
                        onClick={handleSave}
                        className="
                            rounded-lg
                            bg-blue-600
                            px-5
                            py-2
                            font-medium
                            transition
                            hover:bg-blue-500
                        "
                    >
                        {saveLabel}
                    </button>

                </div>

            </div>

        </div>

    );

}

export default NestingSettingsModal;
