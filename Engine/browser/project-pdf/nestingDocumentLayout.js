export const NESTING_DOCUMENT_STYLES = {
  compact: "Kompakt",
  workshop: "Werkstatt"
};

export function getNestingDocumentLayout(page) {
  if (page.nestingSheet === "plan") return {
    plan: { x: 12, y: 35, width: 273, height: 139 },
    notes: { x: 12, y: 177, width: 273, height: 19 }
  };
  if (page.nestingSheet === "cuts") return {
    table: { x: 12, y: 36, width: 273, height: 158 }
  };
  return {
    table: { x: 12, y: 37, width: 94, height: 158 },
    plan: { x: 111, y: 37, width: 174, height: 158 }
  };
}
