export const getMaterial = (materials = [], id) =>
    id ? materials.find(material => material.id === id) ?? null : null;

export const getMaterialNumber = (materials, id) =>
    getMaterial(materials, id)?.materialNumber ?? "";

export const getGrainValue = (materials, id) =>
    getMaterial(materials, id)?.maser ? "Ja" : "";

export const getBackMaterialOverride = cabinet => {
    const back = cabinet.backPanel;
    return back?.materialSource === "legacy" || back?.materialManuallyChanged === true || back?.manualMaterial === true
        ? back.materialId || null
        : null;
};

export const getFrontMaterialId = cabinet => cabinet.frontMaterialId || cabinet.materialId;

export const getFrontThickness = (cabinet, materials) => {
    const thickness = Number(getMaterial(materials, getFrontMaterialId(cabinet))?.thickness);
    return cabinet.frontThickness ?? (Number.isFinite(thickness) && thickness > 0 ? thickness : cabinet.thickness);
};
