export const edgePurchaseFields = {
    edgeArticleNumber: true,
    edgePricePerMeter: true,
    edgePurchaseLength: true,
    edgeSupplierId: true
};

export const includeMaterialEdge = {
    edgeMaterial: { select: { ...edgePurchaseFields, materialNumber: true, name: true } }
};

// Existing projects can refer to edges by their original plate IDs or material numbers.
export const withEdgePurchaseData = ({ edgeMaterial, ...material }) => {
    if (!edgeMaterial) return material;
    const { materialNumber, name, ...purchase } = edgeMaterial;
    return { ...material, ...purchase, edgeMaterialNumber: materialNumber, edgeMaterialName: name };
};

export const readMaterialCatalog = async database => {
    const materials = await database.material.findMany({
        include: includeMaterialEdge,
        orderBy: [{ name: "asc" }, { id: "asc" }]
    });
    return materials.map(withEdgePurchaseData);
};
