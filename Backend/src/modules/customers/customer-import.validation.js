import { createHash } from "node:crypto";
import { CrmValidationError } from "./customer-crm.validation.js";
import {
  customerCorrespondenceData, customerNameData, firstCustomerAddress, optionalText
} from "./customer-contact.validation.js";

const contactFields = {
  customerNumber: ["Kundennummer", 100],
  companyName: ["Firma", 200],
  email: ["E-Mail-Adresse", 320],
  phoneMobile: ["Mobil", 100],
  phoneLandline: ["Festnetz", 100],
  preferredContact: ["Bevorzugter Kontaktweg", 100],
  source: ["Quelle", 100],
  notes: ["Notiz", 5000]
};
const addressFields = {
  street: ["Straße", 200],
  houseNumber: ["Hausnummer", 50],
  postalCode: ["PLZ", 30],
  city: ["Ort", 200],
  country: ["Land", 100]
};
const salutationAliases = new Map([
  ["herr", "herr"], ["herrn", "herr"], ["hr", "herr"], ["mr", "herr"],
  ["frau", "frau"], ["fr", "frau"], ["mrs", "frau"], ["ms", "frau"],
  ["neutral", "neutral"], ["keine", "neutral"], ["keine anrede", "neutral"], ["ohne anrede", "neutral"]
]);

function importFields(row, definitions) {
  return Object.fromEntries(Object.entries(definitions).map(([field, [label, limit]]) =>
    [field, optionalText(row[field], field, label, limit) ?? null]
  ));
}

function postalPreference(value) {
  if (typeof value === "boolean") return value;
  const normalized = optionalText(value, "useFirstAddressAsPostal", "Postadresse", 10)?.toLowerCase();
  if (!normalized) return undefined;
  if (["ja", "true", "1", "yes", "x"].includes(normalized)) return true;
  if (["nein", "false", "0", "no"].includes(normalized)) return false;
  throw new CrmValidationError("Für die Postadresse bitte Ja, Nein oder ein leeres Feld verwenden.");
}

export function normalizeCustomerEmail(value) {
  const email = value?.trim().toLowerCase() || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new CrmValidationError("E-Mail-Adresse ist ungültig.");
  }
  return email;
}

function normalizeImportedCustomer(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    throw new CrmValidationError("Ungültige Kontaktzeile.");
  }
  const customer = importFields(row, contactFields);
  const names = customerNameData(row);
  if (!names.firstName && !names.lastName && !customer.companyName) {
    throw new CrmValidationError("Name oder Firma fehlt.");
  }
  customer.email = normalizeCustomerEmail(customer.email);
  const salutation = optionalText(row.salutation, "salutation", "Anrede", 20)?.toLowerCase().replace(/\.$/, "") ?? null;
  const correspondence = customerCorrespondenceData({ ...row, salutation: salutationAliases.get(salutation) ?? salutation });
  const { address, preferred } = firstCustomerAddress({
    ...importFields(row, addressFields),
    useFirstAddressAsPostal: postalPreference(row.useFirstAddressAsPostal)
  });
  return {
    customer: {
      ...customer, ...names, ...correspondence,
      firstName: names.firstName ?? null, lastName: names.lastName ?? null,
      academicTitle: correspondence.academicTitle ?? null, name2: correspondence.name2 ?? null,
      source: customer.source || "CSV-Import",
      newsletterOptIn: false
    },
    address,
    preferred
  };
}

export function prepareCustomerImport(input = {}) {
  const { customers, lineNumbers } = input;
  if (!Array.isArray(customers) || customers.length === 0 || customers.length > 1000) {
    throw new CrmValidationError("Bitte 1 bis 1.000 Kontakte übergeben.");
  }
  if (lineNumbers !== undefined && (!Array.isArray(lineNumbers) || lineNumbers.length !== customers.length
      || lineNumbers.some((line, index) => !Number.isSafeInteger(line) || line < 2 || (index > 0 && line <= lineNumbers[index - 1])))) {
    throw new CrmValidationError("Die Zeilennummern der CSV-Datei sind ungültig.");
  }
  const rows = customers.map(row => {
    try {
      return normalizeImportedCustomer(row);
    } catch (error) {
      if (!(error instanceof CrmValidationError)) throw error;
      return { invalid: error.message };
    }
  });
  const digest = createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  return { rows, digest, lineNumbers: lineNumbers ?? rows.map((_, index) => index + 2) };
}
