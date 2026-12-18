import { executeCustomerImport, inspectCustomerImport } from "./customer-import.service.js";
import { prepareCustomerImport } from "./customer-import.validation.js";

function reportImportError(res, error) {
  if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
  if (["P2002", "P2034", "P2028"].includes(error.code)) {
    return res.status(409).json({ message: "Die Kontakte konnten nicht gespeichert werden. Bitte Vorschau erneut prüfen und den Import wiederholen." });
  }
  console.error("Kundenimport fehlgeschlagen:", error.code || error.name);
  return res.status(500).json({ message: "Kontakte konnten nicht importiert werden." });
}

export async function previewCustomerImport(req, res) {
  try {
    return res.json(await inspectCustomerImport(prepareCustomerImport(req.body ?? {}), req.tenant.id));
  } catch (error) {
    return reportImportError(res, error);
  }
}

export async function importCustomers(req, res) {
  try {
    const result = await executeCustomerImport(prepareCustomerImport(req.body ?? {}), req.tenant.id, req.user.id);
    return res.status(result.imported && !result.replayed ? 201 : 200).json(result);
  } catch (error) {
    return reportImportError(res, error);
  }
}
