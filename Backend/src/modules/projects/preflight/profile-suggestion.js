import { asNumber, DEFAULT_PROFILE, EDGE_SIDES, MATERIAL_ROLES, OUTER_SIDES } from "./profile.js";
import { materialCatalog } from "./material-rules.js";
import { cabinetParts } from "./part-rules.js";
import { coversInterval, FRONT_AXES, touchingCabinets, workspaceCabinets } from "./workspace-geometry.js";

const gapField = { left: "frontGapLeft", right: "frontGapRight", top: "frontGapTop", bottom: "frontGapBottom" };
const distinct = values => [...new Set(values.filter(value => value != null && value !== ""))];
const unanimous = values => {
  const clean = distinct(values);
  return clean.length === 1 ? clean[0] : undefined;
};

export function suggestProfile({ cabinets, workspace, materials, cncConfig }) {
  const catalog = materialCatalog(materials);
  const knownIds = new Set(materials.map(material => material.id));
  const models = (Array.isArray(cabinets) ? cabinets : []).flatMap(cabinet => {
    if (!cabinet?.id) return [];
    try {
      return [cabinetParts(cabinet, cncConfig(cabinet), catalog)];
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof RangeError)) throw error;
      return [];
    }
  });
  const withFronts = models.filter(model => model.fronts.some(front => !front.isRemoved && front.attachment?.type !== "insetDrawer"));
  const slots = models.flatMap(model => model.slots);
  const instances = workspaceCabinets(withFronts.map(model => model.cabinet), workspace);
  const coverage = new Map(instances.map(instance => [instance.id, new Map(OUTER_SIDES.map(side => [side, []]))]));
  for (const { first, second, axis, span } of touchingCabinets(instances)) {
    coverage.get(first.id).get(axis.last).push(span);
    coverage.get(second.id).get(axis.first).push(span);
  }

  const outerGaps = Object.fromEntries(OUTER_SIDES.map(side => {
    const axis = FRONT_AXES.find(axis => axis.first === side || axis.last === side);
    const exposed = instances.filter(({ id, position }) =>
      !position || !coversInterval([position[axis.crossStart], position[axis.crossEnd]], coverage.get(id).get(side))
    );
    const value = unanimous(exposed.map(({ cabinet }) => asNumber(cabinet[gapField[side]])));
    return [side, value ?? DEFAULT_PROFILE.outerGaps[side]];
  }));

  const sources = {};
  const roles = Object.fromEntries(MATERIAL_ROLES.map(role => {
    const rows = slots.filter(slot => slot.materialRole === role);
    const ids = distinct(rows.map(slot => slot.materialId).filter(id => knownIds.has(id)));
    if (ids.length) sources[role] = ids;
    const materialId = unanimous(rows.map(slot => slot.inheritedBackMaterial ? null : slot.materialId));
    const selected = rows.length && rows.every(slot => !slot.inheritedBackMaterial && slot.materialId === materialId) &&
      knownIds.has(materialId) ? materialId : undefined;
    const fallbackThickness = unanimous(rows.map(slot => slot.T));
    const edges = Object.fromEntries(EDGE_SIDES.flatMap(side => {
      const expected = unanimous(rows.map(slot => slot.edges?.[side]));
      return expected && knownIds.has(expected) && rows.every(slot => slot.edges?.[side] === expected) ? [[side, expected]] : [];
    }));
    return [role, {
      ...(selected && { materialId: selected }),
      // Das Profil verwendet die Katalogstärke des gewählten Materials.
      ...(fallbackThickness > 0 && !(asNumber(catalog.find(selected, "id")[0]?.thickness) > 0) && { thickness: fallbackThickness }),
      ...(Object.keys(edges).length > 0 && { edges })
    }];
  }));
  return {
    profile: {
      ...DEFAULT_PROFILE,
      outerGaps,
      innerGap: unanimous(withFronts.map(({ cabinet }) => asNumber(cabinet.frontGap)).filter(value => value !== null && value >= 0)) ?? DEFAULT_PROFILE.innerGap,
      materials: roles
    },
    sources
  };
}
