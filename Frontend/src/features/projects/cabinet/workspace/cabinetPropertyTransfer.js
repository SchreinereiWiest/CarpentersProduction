import { cloneCabinetWithFreshIds } from "@Engine/cabinet/cabinet.js";
import { resizeCabinetContents } from "@Engine/cabinet/geometry/resizeCabinetContents.js";
import { applyFunctionPreset, createFunctionPreset } from "@Engine/cabinet/sektions/functionPresets.js";
import { applyFrontGaps, flattenLeafFronts } from "@Engine/cabinet/sektions/front/frontGaps.js";
import { reconcileLockedMiddleWalls } from "@Engine/cabinet/sektions/interior/reconcileLockedMiddleWalls.js";

export const CABINET_TRANSFER_OPTIONS = [
    { key: "material", label: "Material" },
    { key: "construction", label: "Ausführung" },
    { key: "functions", label: "Funktionskonfiguration" },
    { key: "fronts", label: "Frontenkonfiguration" }
];

export const DEFAULT_CABINET_TRANSFER = { material: true, construction: true, functions: false, fronts: false };

const materialFields = [
    "materialId", "frontMaterialId", "edgeTopMaterialId", "edgeBottomMaterialId", "frontEdgeMaterialId"
];
const backMaterialFields = ["materialId", "materialSource", "materialManuallyChanged", "manualMaterial"];
const constructionFields = ["continuous", "spax", "topExists", "bottomExists", "topOffset", "bottomOffset"];
const frontFields = [
    "frontLayout", "frontGap", "frontGapLeft", "frontGapRight", "frontGapTop", "frontGapBottom",
    "frontGrainDirection", "frontThickness"
];

const pick = (source, fields) => Object.fromEntries(fields.map(field => [field, source?.[field]]));
const constructionOfBack = backPanel => Object.fromEntries(
    Object.entries(backPanel ?? {}).filter(([field]) => !backMaterialFields.includes(field))
);
const detachSectionLayoutFromFronts = layout => layout?.source === "fronts"
    ? { ...layout, source: "inferred" }
    : layout;

export const transferCabinetProperties = (target, source, options) => {
    let result = { ...target };
    if (options.material) Object.assign(result, pick(source, materialFields));
    if (options.construction || options.material) {
        result.backPanel = {
            ...constructionOfBack(options.construction ? source.backPanel : target.backPanel),
            ...pick(options.material ? source.backPanel : target.backPanel, backMaterialFields)
        };
    }

    if (options.construction) {
        const changes = pick(source, constructionFields);
        const interiorChanged = ["topExists", "bottomExists", "topOffset", "bottomOffset"]
            .some(field => target[field] !== changes[field]);
        if (interiorChanged && !options.functions) {
            const resized = resizeCabinetContents(result, changes);
            result.sections = resized.sections;
        }
        Object.assign(result, changes);
    }

    if (options.functions) {
        const preset = createFunctionPreset(source);
        if (!options.fronts) preset.sectionLayout = detachSectionLayoutFromFronts(preset.sectionLayout);
        Object.assign(result, applyFunctionPreset(result, preset, options.fronts ? source.fronts ?? [] : undefined));
    }

    if (options.fronts) {
        Object.assign(result, pick(source, frontFields));
        if (!options.functions) {
            result.fronts = cloneCabinetWithFreshIds({ fronts: source.fronts ?? [] }).fronts;
            result.sectionLayout = detachSectionLayoutFromFronts(result.sectionLayout);
        }
        if (Number(result.width) !== Number(source.width) || Number(result.height) !== Number(source.height)) {
            const manualGaps = flattenLeafFronts(result.fronts).filter(front => front.manualFrontGaps);
            result.fronts = resizeCabinetContents({ ...result, sections: [] }, {}, { fitFronts: true }).fronts;
            for (const front of manualGaps) {
                const fitted = applyFrontGaps({
                    cabinet: result,
                    frontId: front.id,
                    gaps: { left: front.gapLeft, right: front.gapRight, top: front.gapTop, bottom: front.gapBottom }
                });
                result.fronts = fitted.cabinet.fronts;
            }
        }
    }

    return options.functions || options.construction ? reconcileLockedMiddleWalls(result) : result;
};
