import { platePresets } from "./helper.js";
import MaterialSelect from "../cabinet/components/editor/properties/MaterialSelect.jsx";
import { getEdgeMaterials } from "../../../shared/materials/material-utils.js";
import { PLATE_EDGE_FIELDS } from "../plateEdges.js";
import { readPlateEdgeConfiguration, writePlateEdgeConfiguration } from "./plateEdgeConfiguration.js";


const materialLabel = material =>
  [
    material.materialNumber || material.name || "Material",
    material.thickness == null ? "" : `(${material.thickness} mm)`
  ].filter(Boolean).join(" ");

export default function CorpusMiddle({ EditorState }) {
  const {
    setCorpuses,
    activeCorpus,
    setActiveCorpus,

    activePlate,
    setActivePlate,

    selectedQuantity,
    setSelectedQuantity,

    selectedWidth,
    setSelectedWidth,

    selectedHeigth,
    setSelectedHeigth,

    selectedDepth,
    setSelectedDepth,

    selectedName,
    setSelectedName,

    selectedPreset,
    setSelectedPreset,

    setKorpusMaterialId,

    materials,

    updateInput,
  } = EditorState;

  const plate = activePlate ?? (activeCorpus?.type === "plate" ? activeCorpus : null);
  const { materials: edgeMaterials, slots: selectedEdges } = readPlateEdgeConfiguration(plate);
  const availableEdgeMaterials = getEdgeMaterials(materials);

  const getMaterial = id => materials.find(material => String(material.id) === String(id));
  const optionsForSlot = id => {
    if (id === "" || availableEdgeMaterials.some(material => String(material.id) === String(id))) {
      return availableEdgeMaterials;
    }
    return [...availableEdgeMaterials, getMaterial(id) ?? { id, materialNumber: id }];
  };

  const updatePlate = (plateId, changes) => {
    if (!activeCorpus) return;
    const updatedCorpus = activeCorpus.type === "plate"
      ? { ...activeCorpus, ...changes, manual: true }
      : {
          ...activeCorpus,
          Children: activeCorpus.Children.map(child => child.id === plateId
            ? { ...child, ...changes, manual: true }
            : child)
        };
    setActiveCorpus(updatedCorpus);
    setCorpuses(previous => previous.map(corpus => corpus.id === updatedCorpus.id ? updatedCorpus : corpus));
    if (activePlate?.id === plateId && updatedCorpus.type === "KO") {
      setActivePlate(updatedCorpus.Children.find(child => child.id === plateId));
    }
  };

  const handlePlateMaterialChange = (child, materialId) => {
    const { materials: nextMaterials, slots } = readPlateEdgeConfiguration(child);
    if (!nextMaterials.primary || String(nextMaterials.primary) === String(child.MID)) {
      nextMaterials.primary = materialId;
    }
    if (nextMaterials.secondary && String(nextMaterials.secondary) === String(child.MID)) {
      nextMaterials.secondary = materialId;
    }
    updatePlate(child.id, { MID: materialId, ...writePlateEdgeConfiguration(child, nextMaterials, slots) });
    if (child.id === plate?.id) setKorpusMaterialId(materialId);
  };

  const handleEdgeMaterialChange = (type, materialId) => {
    if (!plate) return;
    updatePlate(plate.id, writePlateEdgeConfiguration(plate, { ...edgeMaterials, [type]: materialId }, selectedEdges));
  };

  const toggleEdge = side => {
    if (!plate) return;
    const state = selectedEdges[side];
    const next = state === "" || state === "custom" ? "primary" : state === "primary" ? "secondary" : "";
    updatePlate(plate.id, writePlateEdgeConfiguration(plate, edgeMaterials, { ...selectedEdges, [side]: next }));
  };

  const edgeTitle = (side, label) => {
    const state = selectedEdges[side];
    if (!state) return `${label} – Keine Kante`;
    const slotLabel = state === "primary" ? "Standard" : state === "secondary" ? "Material 2" : "Weitere Kante";
    const id = state === "custom" ? plate?.[PLATE_EDGE_FIELDS[side]] : edgeMaterials[state];
    const material = getMaterial(id);
    return `${label} – ${slotLabel} (${material?.materialNumber ?? (id || "Kein Material")})`;
  };

  const openPlate = (child) => {
    if (activePlate?.id === child.id) {
      setActivePlate(null);

      setSelectedName("");
      setSelectedHeigth("");
      setSelectedWidth("");
      setSelectedDepth("");
      setSelectedQuantity("");
      setSelectedPreset("def");


      return;
    }

    setSelectedName(child.name ?? "");
    setSelectedHeigth(child.height ?? "");
    setSelectedWidth(child.width ?? "");
    setSelectedDepth(child.depth ?? "");
    setSelectedQuantity(child.quantity ?? "1");
    setSelectedPreset(child.preset ?? "def");

    setKorpusMaterialId(child.MID ?? "");

    setActivePlate(child);
  };

  /*
   * ------------------------------------------------------------
   * Platte löschen
   * ------------------------------------------------------------
   */

  const deletePlate = (plateId) => {
    if (!activeCorpus || activeCorpus.type !== "KO") {
      return;
    }

    const updatedCorpus = {
      ...activeCorpus,
      Children: (activeCorpus.Children ?? []).filter(
        (child) => child.id !== plateId
      ),
    };

    setCorpuses((prev) =>
      prev.map((corpus) =>
        corpus.id === updatedCorpus.id
          ? updatedCorpus
          : corpus
      )
    );

    setActiveCorpus(updatedCorpus);
    setActivePlate(null);

  };

  /*
   * ------------------------------------------------------------
   * Platte ändern
   * ------------------------------------------------------------
   *
   * Diese Werte werden bereits beim Bearbeiten in activePlate
   * synchron gehalten. Das ist wichtig für den bisherigen
   * addChildPlate(activePlate.id)-Workflow.
   */

  const handlePlateFieldChange = (field, value) => {
    setEditorField(field, value);

    if (!activePlate || activeCorpus?.type !== "KO") {
      return;
    }

    updatePlate(activePlate.id, {
      [field]: value,
    });
  };

  const setEditorField = (field, value) => {
    switch (field) {
      case "name":
        setSelectedName(value);
        break;

      case "quantity":
        setSelectedQuantity(value);
        break;

      case "height":
        setSelectedHeigth(value);
        break;

      case "width":
        setSelectedWidth(value);
        break;

      case "depth":
        setSelectedDepth(value);
        break;

      default:
        break;
    }
  };

  /*
   * ------------------------------------------------------------
   * Preset ändern
   * ------------------------------------------------------------
   */

  const handlePresetChange = (preset) => {
    setSelectedPreset(preset);

    /*
     * Beim Anlegen einer neuen Platte übernimmt updateInput
     * wie bisher die Maße aus dem Preset.
     */
    if (activeCorpus?.type === "KO") {
      updateInput(preset);
    }

    /*
     * Beim Bearbeiten einer bestehenden Platte das Preset
     * ebenfalls direkt auf die Platte übernehmen.
     */
    if (activePlate && activeCorpus?.type === "KO") {
      updatePlate(activePlate.id, {
        preset,
      });
    }
  };

  const getEdgeButtonClass = (state) => {
    if (state === "primary") {
      return "bg-orange-600 border-orange-400 text-white";
    }

    if (state === "secondary") {
      return "bg-green-600 border-green-400 text-white";
    }

    if (state === "custom") {
      return "bg-blue-700 border-blue-400 text-white";
    }

    return "bg-gray-800 border-gray-700 text-gray-300 hover:bg-gray-700";
  };

  /*
   * ------------------------------------------------------------
   * Kanteneditor
   * ------------------------------------------------------------
   */

const renderEdgeEditor = () => (
  <div className="mt-2 rounded-lg border border-gray-700 bg-gray-900 p-4">

    <div className="text-sm font-semibold text-gray-300 mb-3">
      Kanten
    </div>

    <div className="grid grid-cols-[1fr_auto] gap-4 items-start">

      {/* ============================================
          LINKE SEITE – Kantenmaterialien
          ============================================ */}
      <div className="space-y-3">

        {/* Standard-Kantenmaterial */}
        <div>
          <MaterialSelect
            label="Kantenmaterial Standard"
            value={edgeMaterials.primary}
            materials={optionsForSlot(edgeMaterials.primary)}
            emptyLabel="Kantenmaterial auswählen..."
            getOptionLabel={materialLabel}
            onChange={value => handleEdgeMaterialChange("primary", value)}
            onClick={event => event.stopPropagation()}
          />
        </div>

        {/* Alternatives Kantenmaterial */}
        <div>
          <MaterialSelect
            label="Kantenmaterial 2"
            value={edgeMaterials.secondary}
            materials={optionsForSlot(edgeMaterials.secondary)}
            emptyLabel="Kantenmaterial auswählen..."
            getOptionLabel={materialLabel}
            onChange={value => handleEdgeMaterialChange("secondary", value)}
            onClick={event => event.stopPropagation()}
          />
        </div>

        {/* Legende */}
        <div className="pt-1 text-xs text-gray-500 space-y-1">
          <div>
            <span className="text-orange-400">Orange</span>
            {" "} = Kantenmaterial Standard
          </div>

          <div>
            <span className="text-green-400">Grün</span>
            {" "} = Kantenmaterial 2
          </div>

          <div>
            Grau = keine Kante
          </div>
          {Object.values(selectedEdges).includes("custom") && (
            <div><span className="text-blue-400">Blau</span> = weiteres Kantenmaterial</div>
          )}
        </div>
      </div>

      {/* ============================================
          RECHTE SEITE – Kantenbuttons
          ============================================ */}
      <div className="flex justify-center items-center h-full">

        <div className="grid grid-cols-3 grid-rows-3 gap-2">

          {/* oben */}
          <div />

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleEdge("top");
            }}
            className={`h-10 w-10 rounded-lg border transition ${getEdgeButtonClass(
              selectedEdges.top
            )}`}
            title={edgeTitle("top", "Oben")}
          >
            O
          </button>

          <div />

          {/* links */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleEdge("left");
            }}
            className={`h-10 w-10 rounded-lg border transition ${getEdgeButtonClass(
              selectedEdges.left
            )}`}
            title={edgeTitle("left", "Links")}
          >
            L
          </button>

          {/* mitte */}
          <div className="flex items-center justify-center text-sm text-gray-500">
            Platte
          </div>

          {/* rechts */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleEdge("right");
            }}
            className={`h-10 w-10 rounded-lg border transition ${getEdgeButtonClass(
              selectedEdges.right
            )}`}
            title={edgeTitle("right", "Rechts")}
          >
            R
          </button>

          {/* unten */}
          <div />

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleEdge("bottom");
            }}
            className={`h-10 w-10 rounded-lg border transition ${getEdgeButtonClass(
              selectedEdges.bottom
            )}`}
            title={edgeTitle("bottom", "Unten")}
          >
            U
          </button>

          <div />

        </div>
      </div>

    </div>
  </div>
);

  /*
   * ------------------------------------------------------------
   * Platte
   * ------------------------------------------------------------
   */

  const renderPlateCard = child => {
    const isActive = activePlate?.id === child.id;

    return (
      <div
        key={child.id}
        className={`w-full rounded-lg transition ${
          isActive
            ? "bg-blue-600"
            : "bg-gray-700 hover:bg-gray-600"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* --------------------------------------------------
            Kompakte Zeile
            -------------------------------------------------- */}

        <div className="px-3 py-3">
          <div className="flex items-center gap-3">

            {/* Name / Aufklappen */}
            <button
              type="button"
              onClick={() => openPlate(child)}
              className="min-w-0 flex-1 text-left"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  title={child.manual ? "Manuell hinzugefügt oder geändert" : undefined}
                  className={`min-w-0 truncate font-semibold ${
                    child.manual ? "legacy-manual-label" : ""
                  }`}
                >
                  {child.name || "Platte"}
                </span>
                {child.manual && (
                  <span className="legacy-manual-badge shrink-0 rounded px-1.5 py-0.5 text-[10px] uppercase tracking-wide">
                    manuell
                  </span>
                )}
              </div>

              <div className="text-sm text-gray-400">
                {child.height} × {child.width} × {child.depth}
              </div>
            </button>

            {/* Material direkt sichtbar -
                öffnet NICHT das Plattenmenü */}
            <div className="w-48 shrink-0">
              <MaterialSelect
                ariaLabel={`Material für ${child.name || "Platte"}`}
                value={child.MID ?? ""}
                materials={materials}
                emptyLabel="Material auswählen..."
                getOptionLabel={materialLabel}
                onChange={value => handlePlateMaterialChange(child, value)}
                onClick={event => event.stopPropagation()}
              />
            </div>

            {/* Anzahl */}
            <div className="w-12 shrink-0 text-right">
              {child.quantity}
            </div>
          </div>
        </div>

        {/* --------------------------------------------------
            Aufgeklappter Bereich
            -------------------------------------------------- */}

        {isActive && (
          <div className="border-t border-blue-400/30 px-3 pb-4">

            {renderEdgeEditor()}

            {/* Löschen */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                deletePlate(child.id);
              }}
              className="mt-4 w-full rounded-lg bg-red-600 py-2.5 font-semibold hover:bg-red-500"
            >
              Platte löschen
            </button>
          </div>
        )}
      </div>
    );
  };

  /*
   * ------------------------------------------------------------
   * Header
   * ------------------------------------------------------------
   *
   * Kein Korpus-Edit mehr.
   *
   * Ohne aktiven Korpus:
   *   -> Name + Anzahl für neue Gruppe
   *
   * Mit Korpus:
   *   -> Name + Anzahl für neue/bearbeitete Platte
   *   -> zusätzlich Preset + Maße
   */

  return (
    <div className="rounded-xl bg-gray-800 flex flex-col overflow-hidden min-h-0">

      {/* =====================================================
          HEADER
          ===================================================== */}

      <div className="shrink-0 border-b border-gray-700 p-4 xl:p-5">

        <div className="flex flex-col gap-3 sm:flex-row">

          {/* Name */}
          <input
            className="min-w-0 flex-1 rounded-lg bg-gray-900 border border-gray-700 p-3 text-white focus:border-blue-500 focus:outline-none"
            type="text"
            value={selectedName}
            onChange={(e) =>
              setSelectedName(e.target.value)
            }
            placeholder={
              activeCorpus
                ? "Plattenname"
                : "Gruppenname"
            }
          />

          {/* Anzahl */}
          <input
            className="w-full sm:w-28 rounded-lg bg-gray-900 border border-gray-700 p-3 text-white focus:border-blue-500 focus:outline-none"
            type="number"
            min="1"
            value={selectedQuantity}
            onChange={(e) =>
              setSelectedQuantity(e.target.value)
            }
            placeholder="Anzahl"
          />
        </div>

        {/* =================================================
            Nur wenn ein Korpus aktiv ist:
            Platten-Preset + Maße

            Für neue Gruppen gibt es KEIN Preset und
            KEINE Maße mehr.
            ================================================= */}

        {activeCorpus?.type === "KO" && (
          <>
            <div className="mt-4">

              <label className="block mb-1 text-xs text-gray-400">
                Platten-Preset
              </label>

              <select
                value={selectedPreset}
                onChange={(e) =>
                  handlePresetChange(e.target.value)
                }
                className="w-full rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 text-white focus:border-blue-500 focus:outline-none"
              >
                {platePresets.map((preset) => (
                  <option
                    key={preset.id}
                    value={preset.id}
                  >
                    {preset.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">

              {/* Höhe */}
              <input
                placeholder="Höhe"
                className="rounded-lg bg-gray-900 border border-gray-700 p-3 text-white focus:border-blue-500 focus:outline-none"
                type="text"
                value={selectedHeigth}
                onChange={(e) =>
                  handlePlateFieldChange(
                    "height",
                    e.target.value
                  )
                }
              />

              {/* Breite */}
              <input
                placeholder="Breite"
                className="rounded-lg bg-gray-900 border border-gray-700 p-3 text-white focus:border-blue-500 focus:outline-none"
                type="text"
                value={selectedWidth}
                onChange={(e) =>
                  handlePlateFieldChange(
                    "width",
                    e.target.value
                  )
                }
              />

              {/* Tiefe */}
              <input
                placeholder="Tiefe"
                className="rounded-lg bg-gray-900 border border-gray-700 p-3 text-white focus:border-blue-500 focus:outline-none"
                type="text"
                value={selectedDepth}
                onChange={(e) =>
                  handlePlateFieldChange(
                    "depth",
                    e.target.value
                  )
                }
              />
            </div>
          </>
        )}
      </div>

      {/* =====================================================
          PLATTENLISTE
          ===================================================== */}

      <div
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden xl:p-5 p-2 xl:space-y-3 space-y-2"
        onClick={() => {
          setActivePlate(null);

        }}
      >

        {/* =================================================
            NORMALER KORPUS
            ================================================= */}

        {activeCorpus?.type === "KO" && (
          <>
            {(activeCorpus.Children ?? []).length === 0 ? (
              <div className="py-8 text-center text-gray-500">
                Noch keine Platten in dieser Gruppe.
              </div>
            ) : (
              activeCorpus.Children.map(renderPlateCard)
            )}
          </>
        )}

        {/* =================================================
            Einzelplatte als eigenes Corpus
            ================================================= */}

        {activeCorpus?.type === "plate" && (
  <div
    className="w-full rounded-lg bg-gray-700 p-3"
    onClick={(e) => e.stopPropagation()}
  >
    <div className="flex flex-col gap-3">

      {/* Name */}
      <div className="font-semibold">
        {activeCorpus.name || "Platte"}
      </div>

        {/* Kanteneditor */}
        <div className="xl:min-w-[260px]">
          {renderEdgeEditor()}
        </div>


    </div>
  </div>
)}

        {/* =================================================
            Kein Corpus ausgewählt
            ================================================= */}

        {!activeCorpus && (
          <div className="flex h-full items-center justify-center text-gray-500">
            Korpusgruppe auswählen oder neue Gruppe anlegen.
          </div>
        )}
      </div>

      {/* =====================================================
          FOOTER
          ===================================================== */}

      {activeCorpus?.type === "KO" && (
        <div className="shrink-0 border-t border-gray-700 p-5">
          <button
            type="button"
            className="w-full rounded-lg bg-green-600 py-3 font-semibold hover:bg-green-500"
            onClick={(e) => {
              e.stopPropagation();

              /*
               * Neue Platte hinzufügen.
               * Die bestehende Provider-Funktion übernimmt
               * weiterhin die eigentliche Erstellung.
               */
              EditorState.addChildPlate();

            }}
          >
            + Platte hinzufügen
          </button>
        </div>
      )}
    </div>
  );
}
