import { inferColumn, mappedValue } from "../../../shared/csv/csvImport.js";
import { customerSalutationLabels } from "../crm/customerCrmUtils.js";

export const customerCsvFields = [
  { id: "customerNumber", label: "Kundennummer", aliases: ["kundennummer", "kundennr", "customerid", "customernumber"] },
  { id: "companyName", label: "Firma", aliases: ["firma", "firmenname", "company", "companyname"] },
  { id: "salutation", label: "Anrede", aliases: ["anrede", "salutation"], format: value => customerSalutationLabels[value] ?? (value || "–") },
  { id: "academicTitle", label: "Akademischer Titel", aliases: ["akademischertitel", "titel", "academictitle", "title"] },
  { id: "firstName", label: "Vorname", aliases: ["vorname", "firstname", "givenname"] },
  { id: "lastName", label: "Nachname", aliases: ["nachname", "lastname", "surname"] },
  { id: "name2", label: "Name 2", aliases: ["name2", "namenszusatz", "firmenzusatz", "adresszusatz", "zweitenamenszeile"] },
  { id: "email", label: "E-Mail", aliases: ["email", "emailadresse", "mail"] },
  { id: "phoneMobile", label: "Mobil", aliases: ["mobil", "mobile", "handy", "telefonmobil", "phonemobile"] },
  { id: "phoneLandline", label: "Festnetz", aliases: ["telefon", "festnetz", "phone", "landline", "phonelandline"] },
  { id: "preferredContact", label: "Bevorzugter Kontaktweg", aliases: ["bevorzugterkontaktweg", "kontaktweg", "preferredcontact"] },
  { id: "street", label: "Straße", aliases: ["strasse", "street"] },
  { id: "houseNumber", label: "Hausnummer", aliases: ["hausnummer", "hausnr", "housenumber"] },
  { id: "postalCode", label: "PLZ", aliases: ["plz", "postleitzahl", "zipcode", "postalcode"] },
  { id: "city", label: "Ort", aliases: ["ort", "stadt", "city"] },
  { id: "country", label: "Land", aliases: ["land", "country"] },
  {
    id: "useFirstAddressAsPostal", label: "Als Postadresse verwenden",
    aliases: ["postadresse", "alspostadresseverwenden", "bevorzugtepostadresse", "usefirstaddressaspostal"],
    format: value => typeof value === "boolean" ? (value ? "Ja" : "Nein") : value || "–"
  },
  { id: "source", label: "Quelle", aliases: ["quelle", "source"] },
  { id: "notes", label: "Notiz", aliases: ["notiz", "notizen", "notes", "bemerkung"] }
];

export const inferCustomerMapping = headers => Object.fromEntries(
  customerCsvFields.map(field => [field.id, inferColumn(headers, field.aliases)])
);

export const mapCustomerRows = (rows, mapping) => rows.map(row =>
  Object.fromEntries(customerCsvFields.map(field => [field.id, mappedValue(row, mapping, field.id)]))
);

export function mapCustomerCsv(parsed, mapping) {
  return { lineNumbers: parsed.lineNumbers, customers: mapCustomerRows(parsed.rows, mapping) };
}
