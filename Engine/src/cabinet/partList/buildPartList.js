

import {
    getMaterialNumber,
    getGrainValue
} from "./materials.js";

import { generateSideParts } from "./geometry/generate/generateSideParts.js";
import { generateBottomPart } from "./geometry/generate/generateBottomParts.js";
import { generateBackPart } from "./geometry/generate/generateBackParts.js";
import { generateShelfParts } from "./geometry/generate/generateShelfParts.js";
import { generateMiddleWallParts } from "./geometry/generate/generateMiddleWall.js";
import { generateFrontParts } from "./geometry/generate/generateFrontParts.js";
import { generateLegraboxParts } from "./geometry/generate/generateLegraboxParts.js";
import { generateLegraboxHardware } from "./hardware/generateLegraboxHardware.js";

import { compileCnc } from "../cnc/compiler/cncCompiler.js";
import { getCncConfig } from "../cnc/compiler/cncHelpers.js";
import { getLegraboxInsetFronts } from "../sektions/front/frontAttachments.js";
import { getCncPartKey } from "../cnc/manualPrograms.js";

function getVariantSourcePaths(cabinet) {
  const paths = new Map();
  const visit = (value, path) => {
    if (!value || typeof value !== "object") return;
    if (value.id != null) paths.set(value.id, path);
    Object.entries(value).forEach(([key, child]) => visit(child, `${path}/${key}`));
  };
  visit(cabinet.sections, "sections");
  visit(cabinet.fronts, "fronts");
  return paths;
}

function getPartSourceId(part, variantSourcePaths) {
  const source = part.Source;
  if (!source) return part._generatedId;
  // Equivalent linked variants can be compacted and re-expanded with fresh internal IDs.
  const key = id => variantSourcePaths?.get(id) ?? id;
  return JSON.stringify([
    part._cabinetId, source.type, source.role, key(source.frontId),
    key(source.sectionId), key(source.wallId), key(source.functionId) ?? source.functionIndex,
    source.shelfIndex, source.drawerIndex,
    source.role === "side" ? source.instances?.[0]?.side : null
  ]);
}

const getSideMachiningVariant = (part, quantity) => {
  const instance = Array.isArray(part?.Source?.instances)
    ? part.Source.instances[0]
    : null;
  const side = instance?.side === "right" ? "right" : "left";
  const cnc = { ...(part?.CNC ?? {}) };
  delete cnc.machiningVariants;

  return {
    id: String(instance?.id ?? side),
    label: side === "right" ? "Rechts" : "Links",
    side,
    mirrorX: instance?.mirrorX === true,
    quantity,
    partKey: getCncPartKey(part),
    partId: part.PID ?? null,
    generatedId: part._generatedId ?? null,
    sourceId: part._sourceId ?? null,
    cabinetId: part._cabinetId ?? null,
    cnc
  };
};

const scalePartQuantity = (part, factor) => {
  const variants = part?.CNC?.machiningVariants;

  return {
    ...part,
    Anzahl: Number(part.Anzahl) * factor,
    ...(part._partInstances && {
      _partInstances: part._partInstances.map(instance => ({
        ...instance, quantity: instance.quantity * factor
      }))
    }),
    ...(Array.isArray(variants) && variants.length
      ? {
          CNC: {
            ...part.CNC,
            machiningVariants: variants.map(variant => ({
              ...variant,
              quantity: Number(variant.quantity || 1) * factor
            }))
          }
        }
      : {})
  };
};

const groupEquivalentParts = (
  parts,
  getAssemblyType = () => "assembly",
  { strictCnc = false } = {}
) => {
  const groupedParts = [];
  const groupedPartsByKey = new Map();
  const operationGeometry = operations => (operations ?? []).map(operation => {
    const geometry = { ...operation };
    delete geometry.id;
    delete geometry.source;
    return geometry;
  });

  parts.forEach(part => {
    const assemblyType = getAssemblyType(part);

    if (!assemblyType) {
      groupedParts.push(part);
      return;
    }

    const key = JSON.stringify({
      assemblyType,
      L: Number(part.L),
      B: Number(part.B),
      T: Number(part.T),
      MID: part.MID ?? "",
      materialId: part.materialId ?? "",
      Maserung: part.Maserung ?? "",
      ELID: part.ELID ?? "",
      ERID: part.ERID ?? "",
      ETID: part.ETID ?? "",
      EBID: part.EBID ?? "",
      Kante: part.Kante ?? "",
      cnc: assemblyType === "side" && !strictCnc
        ? null
        : strictCnc && Array.isArray(part.CNC?.machiningVariants)
          ? part.CNC.machiningVariants.map(variant => ({
              side: variant.side,
              mirrorX: variant.mirrorX,
              operations: operationGeometry(variant.cnc?.operations)
            }))
          : operationGeometry(part.CNC?.operations)
    });

    const existingPart = groupedPartsByKey.get(key);
    const quantity = Number(part.Anzahl) || 0;

    if (existingPart) {
      existingPart.Anzahl += quantity;
      existingPart._partInstances = [...(existingPart._partInstances ?? []), ...(part._partInstances ?? [])];

      if (assemblyType === "side") {
        const incomingVariants = Array.isArray(part.CNC?.machiningVariants)
          ? part.CNC.machiningVariants
          : [getSideMachiningVariant(part, quantity)];
        existingPart.Source = {
          ...existingPart.Source,
          instances: [
            ...(Array.isArray(existingPart.Source?.instances) ? existingPart.Source.instances : []),
            ...(Array.isArray(part.Source?.instances) ? part.Source.instances : [])
          ]
        };
        existingPart.CNC = {
          ...existingPart.CNC,
          machiningVariants: [
            ...(Array.isArray(existingPart.CNC?.machiningVariants) ? existingPart.CNC.machiningVariants : []),
            ...incomingVariants
          ]
        };
      }

      return;
    }

    const groupedPart = {
      ...part,
      Anzahl: quantity,
      ...(assemblyType === "side"
        ? {
            CNC: {
              ...part.CNC,
              machiningVariants: Array.isArray(part.CNC?.machiningVariants)
                ? part.CNC.machiningVariants
                : [getSideMachiningVariant(part, quantity)]
            }
          }
        : {})
    };

    groupedPartsByKey.set(key, groupedPart);
    groupedParts.push(groupedPart);
  });

  return groupedParts;
};

export const buildPartList = async (
  cabinets = [],
  materials = [],
  defaultConfig = {}
) => {
  let pid = 0;

  const nextPID = () => {
    pid++;
    return String(pid).padStart(6, "0");
  };

  // ------------------------------------------------------------
  // Getrennte Gruppen
  // ------------------------------------------------------------

  const shelfParts = [];
  const frontParts = [];
  const middleWallParts = [];
  const legraboxes = [];
  const separateLegraboxParts = [];

  // ------------------------------------------------------------
  // Hilfsfunktionen
  // ------------------------------------------------------------

  const pushChildren = (target, parts) => {
    if (!parts) return;

    if (Array.isArray(parts)) {
      target.push(...parts.filter(Boolean));
    } else {
      target.push(parts);
    }
  };

  const getSettings = (cabinet) => {
    const settings = cabinet.partListSettings ?? {};

    return {
      grouping: settings.grouping ?? "cabinet",

      // Unterstützt sowohl:
      //   settings.separate.shelves
      // als auch die ältere direkte Schreibweise:
      //   settings.shelves
      separate: {
        shelves:
          settings.separate?.shelves ??
          settings.shelves ??
          false,

        fronts:
          settings.separate?.fronts ??
          settings.fronts ??
          false,

        middleWalls:
          settings.separate?.middleWalls ??
          settings.middleWalls ??
          false,

        legrabox:
          settings.separate?.legrabox ??
          settings.legrabox ??
          false
      }
    };
  };
const createGroupRoot = (name, children = [], hardware = []) => {

  const color =
    "#" +
    Math.floor(Math.random() * 16777215)
      .toString(16)
      .padStart(6, "0");

  const coloredChildren = children.map(child => ({
    ...child,
    color: color
  }));

  return {
    PID: nextPID(),
    _generatedId: `group:${name}`,
    _sourceSystem: "cabinet",
    BPID: "",
    Objektname: name,
    Plattentyp: "KO",
    Anzahl: 1,
    L: 0,
    B: 0,
    T: 0,
    MID: "",
    Maserung: "",
    ELID: "",
    ERID: "",
    ETID: "",
    EBID: "",
    Kante: ":::",
    Notiz: "",
    color: color,
    Children: coloredChildren,
    Hardware: hardware
  };
};

  // ------------------------------------------------------------
  // Korpusse erzeugen
  // ------------------------------------------------------------

  const cabinetList = cabinets.map((cabinet) => {
    const cabinetStartPid = pid;
    const settings = getSettings(cabinet);
    const cncConfig = getCncConfig(cabinet, defaultConfig);
    const cabinetQuantity = Math.max(
      1,
      Math.floor(Number(cabinet.quantity) || 1)
    );

    const cabinetMaterial = cabinet.materialId;

    const color = 
        "#" +
        Math.floor(Math.random() * 16777215)
            .toString(16)
            .padStart(6, "0");

    const root = {
      PID: nextPID(),
      _generatedId: `${cabinet.id}:root`,
      _sourceSystem: "cabinet",
      _cabinetId: cabinet.id,
      _linkedCabinetGroupId: cabinet.linkedCabinetGroupId ?? null,
      _linkedCabinetBaseName: cabinet.linkedCabinetBaseName ?? cabinet.name,
      BPID: "",
      Objektname: cabinet.name,
      Plattentyp: "KO",
      Anzahl: cabinetQuantity,

      L: Number(cabinet.height),
      B: Number(cabinet.width),
      T: Number(cabinet.depth),

      MID: getMaterialNumber(materials, cabinetMaterial),
      Maserung: getGrainValue(materials, cabinetMaterial),

      ELID: "",
      ERID: "",
      ETID: "",
      EBID: "",
      Kante: ":::",
      Notiz: "",
      color: color,

      Children: [],
      Hardware: []
    };

    // ----------------------------------------------------------
    // Alle Teile zunächst erzeugen
    // ----------------------------------------------------------

    const allChildren = [];

    pushChildren(
      allChildren,
      generateSideParts({
        cabinet,
        materials,
        nextPID,
        color
      })
    );

    if (cabinet.topExists || cabinet.bottomExists) {
      pushChildren(
        allChildren,
        generateBottomPart({
          cabinet,
          materials,
          nextPID,
          color
        })
      );
    }

    pushChildren(
      allChildren,
      generateBackPart({
        cabinet,
        materials,
        nextPID,
        color
      })
    );

    const shelves = generateShelfParts({
      cabinet,
      materials,
      nextPID,
      color
    });

    const middleWalls = generateMiddleWallParts({
      cabinet,
      materials,
      nextPID,
      color
    });

    const fronts = generateFrontParts({
      cabinet,
      materials,
      nextPID,
      color
    });

    const drawerParts = generateLegraboxParts({
      cabinet,
      materials,
      nextPID,
      color,
      cncConfig
    });
    const insetFronts = generateFrontParts({
      cabinet,
      fronts: getLegraboxInsetFronts(cabinet, cncConfig),
      materials,
      nextPID,
      color
    });

    pushChildren(allChildren, shelves);
    pushChildren(allChildren, middleWalls);
    pushChildren(allChildren, fronts);
    pushChildren(allChildren, drawerParts);
    pushChildren(allChildren, insetFronts);

    // ----------------------------------------------------------
    // Hardware erzeugen
    // ----------------------------------------------------------

    const hardware = generateLegraboxHardware(cabinet);

    // ----------------------------------------------------------
    // CNC auf ALLE Korpus-Teile anwenden
    // ----------------------------------------------------------

    const variantSourcePaths = cabinet.linkedCabinetGroupId ? getVariantSourcePaths(cabinet) : null;
    allChildren.forEach(part => {
      part._generatedId = `${cabinet.id}:part:${Number(part.PID) - cabinetStartPid}`;
      part._cabinetId = cabinet.id;
      part._sourceSystem = "cabinet";
      part._sourceId = getPartSourceId(part, variantSourcePaths);
    });

    let compiledChildren = compileCnc(
      cabinet,
      allChildren,
      defaultConfig
    );

    // Presets can store an edited snapshot of the generated part rows.
    // Match rows by their cabinet independent part index so cloned cabinets
    // can use the same edits with their own generated IDs.
    if (Array.isArray(cabinet.partListPreset)) {
      const getPresetKey = part => {
        const generatedId = String(part?._generatedId ?? "");
        const marker = ":part:";
        const markerIndex = generatedId.lastIndexOf(marker);
        return markerIndex >= 0
          ? generatedId.slice(markerIndex + marker.length)
          : null;
      };

      const presetPartsByKey = new Map(
        cabinet.partListPreset
          .filter(part => getPresetKey(part) !== null)
          .map(part => [getPresetKey(part), part])
      );

      const editedChildren = compiledChildren.flatMap(part => {
        const key = getPresetKey(part);
        const presetPart = presetPartsByKey.get(key);

        if (!presetPart) {
          return [];
        }

        return [{
          ...part,
          ...presetPart,
          PID: part.PID,
          _generatedId: part._generatedId,
          _cabinetId: cabinet.id,
          _sourceSystem: part._sourceSystem,
          _sourceId: part._sourceId,
          CNC: part.CNC,
          Source: part.Source
        }];
      });

      const addedParts = cabinet.partListPreset
        .filter(part => getPresetKey(part) === null)
        .map((part, index) => ({
          ...part,
          PID: nextPID(),
          _generatedId: `${cabinet.id}:preset:${index + 1}`,
          _sourceId: `${cabinet.id}:preset:${index + 1}`,
          _sourceSystem: "cabinet",
          _manualAdded: false,
          _cabinetId: cabinet.id
        }));

      compiledChildren = [
        ...editedChildren,
        ...addedParts
      ];
    }

    // ----------------------------------------------------------
    // Teile entsprechend der Gruppierung verteilen
    // ----------------------------------------------------------

    const remainingChildren = [];
    // Die Referenzen auf die erzeugten Teile bestimmen.
    // Da compileCnc die Objekte normalerweise nicht ersetzt,
    // sondern ergänzt, können wir über die PID arbeiten.

    const shelfIds = new Set(
      (Array.isArray(shelves) ? shelves : [shelves])
        .filter(Boolean)
        .map((part) => part.PID)
    );

    const middleWallIds = new Set(
      (Array.isArray(middleWalls) ? middleWalls : [middleWalls])
        .filter(Boolean)
        .map((part) => part.PID)
    );

    const frontIds = new Set(
      [...fronts, ...insetFronts]
        .filter(Boolean)
        .map((part) => part.PID)
    );

    const legraboxPartIds = new Set(
      drawerParts
        .filter(Boolean)
        .map(part => part.PID)
    );

    const sideIds = new Set(
      compiledChildren
        .filter(part => part?.Source?.role === "side")
        .map(part => part.PID)
    );

    const assemblyTypeByPartId = new Map([
      ...[...sideIds].map(partId => [partId, "side"]),
      ...[...shelfIds].map(partId => [partId, "shelf"]),
      ...[...middleWallIds].map(partId => [partId, "middleWall"]),
      ...[...frontIds].map(partId => [partId, "front"])
    ]);

    for (const part of compiledChildren) {
      if (!part) continue;
      part._assemblyType = assemblyTypeByPartId.get(part.PID) ?? null;
      if (part.Source) {
        part._partInstances = [{
          cabinetId: cabinet.id,
          sourceId: part._sourceId,
          generatedId: part._generatedId,
          source: part.Source,
          quantity: Number(part.Anzahl)
        }];
      }

      if (settings.grouping === "separate") {
        if (settings.separate.shelves && shelfIds.has(part.PID)) {
          shelfParts.push({
            ...scalePartQuantity(part, cabinetQuantity),
            Herkunftsobjekt: cabinet.name
          });
          continue;
        }

        if (
          settings.separate.middleWalls &&
          middleWallIds.has(part.PID)
        ) {
          middleWallParts.push({
            ...scalePartQuantity(part, cabinetQuantity),
            Herkunftsobjekt: cabinet.name
          });
          continue;
        }

        if (settings.separate.fronts && frontIds.has(part.PID)) {
          frontParts.push({
            ...scalePartQuantity(part, cabinetQuantity),
            Herkunftsobjekt: cabinet.name
          });
          continue;
        }

        if (
          settings.separate.legrabox &&
          legraboxPartIds.has(part.PID)
        ) {
          separateLegraboxParts.push({
            ...scalePartQuantity(part, cabinetQuantity),
            Herkunftsobjekt: cabinet.name
          });
          continue;
        }
      }

      remainingChildren.push(part);
    }

    // ----------------------------------------------------------
    // Legrabox-Hardware
    // ----------------------------------------------------------

    if (
      settings.grouping === "separate" &&
      settings.separate.legrabox
    ) {
      if (Array.isArray(hardware)) {
        legraboxes.push(
          ...hardware
            .filter(Boolean)
            .map(item => ({ ...item, Anzahl: cabinetQuantity }))
        );
      } else if (hardware) {
        legraboxes.push(hardware);
      }

      root.Hardware = [];
    } else {
      root.Hardware = hardware ?? [];
    }

    root.Children = groupEquivalentParts(
      remainingChildren,
      part => assemblyTypeByPartId.get(part.PID)
    ).map(part => scalePartQuantity(part, cabinetQuantity));

    return root;
  });

  const groupedCabinetRoots = [];
  const rootsByVariantGroup = new Map();
  cabinetList.forEach(root => {
    if (!root._linkedCabinetGroupId) {
      groupedCabinetRoots.push(root);
      return;
    }
    const members = rootsByVariantGroup.get(root._linkedCabinetGroupId) ?? [];
    members.push(root);
    rootsByVariantGroup.set(root._linkedCabinetGroupId, members);
  });
  rootsByVariantGroup.forEach(members => {
    if (members.length === 1) {
      groupedCabinetRoots.push(members[0]);
      return;
    }
    const first = members[0];
    const hardware = members.flatMap(root => root.Hardware ?? []);
    const groupedHardware = [];
    const hardwareByKey = new Map();
    hardware.forEach(item => {
      const key = JSON.stringify(Object.fromEntries(Object.entries(item).filter(([field]) => field !== "Anzahl")));
      const existing = hardwareByKey.get(key);
      if (existing) existing.Anzahl = Number(existing.Anzahl ?? 0) + Number(item.Anzahl ?? 0);
      else {
        const next = { ...item };
        hardwareByKey.set(key, next);
        groupedHardware.push(next);
      }
    });
    groupedCabinetRoots.push({
      ...first,
      _generatedId: `group:${first._linkedCabinetGroupId}`,
      _cabinetIds: members.map(root => root._cabinetId),
      Objektname: first._linkedCabinetBaseName,
      Anzahl: members.reduce((sum, root) => sum + Number(root.Anzahl ?? 1), 0),
      Children: groupEquivalentParts(
        members.flatMap(root => root.Children ?? []),
        part => part._assemblyType ?? part.Source?.role ?? "assembly",
        { strictCnc: true }
      ),
      Hardware: groupedHardware
    });
  });
  cabinetList.splice(0, cabinetList.length, ...groupedCabinetRoots);

  // ------------------------------------------------------------
  // Getrennte Obergruppen erzeugen
  // ------------------------------------------------------------

  if (shelfParts.length > 0) {
    cabinetList.push(
      createGroupRoot(
        "Fächer",
        groupEquivalentParts(shelfParts)
      )
    );
  }

  if (frontParts.length > 0) {
    cabinetList.push(
      createGroupRoot(
        "Fronten",
        groupEquivalentParts(frontParts)
      )
    );
  }

  if (middleWallParts.length > 0) {
    cabinetList.push(
      createGroupRoot(
        "Mittelwände",
        groupEquivalentParts(middleWallParts)
      )
    );
  }

  if (legraboxes.length > 0 || separateLegraboxParts.length > 0) {
    cabinetList.push(
      createGroupRoot(
        "Legraboxen",
        separateLegraboxParts,
        legraboxes
      )
    );
  }

  return cabinetList;
};
