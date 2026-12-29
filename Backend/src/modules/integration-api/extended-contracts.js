import { read, write, management } from "./operation-contract.js";
import { array, choice, day, fingerprint, flag, integer, nullable, number, object, page, text, timestamp, uuid } from "./input.js";

const admins = ["admin"];
const docs = ["Dokumente", null, "CONFIDENTIAL", "customer/project/shop"];
const time = ["Zeit", null, "PERSONAL", "own"];
const hr = ["Personal", "business-management", "RESTRICTED", "restricted"];
const finance = ["Finanzen", "business-management", "RESTRICTED", "restricted"];
const calculation = ["Kalkulation", "calculation", "RESTRICTED", "project"];
const shop = ["Shop", "shop", "INTERNAL", "catalog"];
const prices = ["Shop", "shop", "RESTRICTED", "catalog"];
const purchases = ["Einkauf", "shop", "CONFIDENTIAL", "project"];
const documentId = { source: choice("garage", "paperless"), id: uuid };
const versioned = { id: uuid, expectedVersion: timestamp };
const version = integer(1, 2_147_483_647);
const integerVersioned = { id: uuid, expectedVersion: version };
const dateRange = { from: day, to: day };
const instantRange = { from: timestamp, to: timestamp };
const year = integer(2000, 2100);
const requiredText = (limit) => text(limit, { minLength: 1 });
const correction = choice("timer-correction", "missed-entry", "confirmed-record", "reviewed-request");
const timeKind = choice("work", "break");
const timeType = choice("vacation", "compensatory");
const timing = { startTime: timestamp, endTime: timestamp };
const articlePatch = {
  name: requiredText(200), description: requiredText(800), category: requiredText(120), unit: requiredText(40),
  groupId: uuid, netPrice: number(0, 100000000), sku: requiredText(120)
};
const sourceTarget = { customerId: uuid, projectId: uuid, commissionId: uuid };
const purchaseItem = object({ articleId: uuid, quantity: number(0.001, 100000) }, ["articleId", "quantity"]);

export const EXTENDED_READS = {
  "documents.read.metadata": read("/documents/metadata", "Dokumente und Metadaten lesen", ...docs,
    object({ ...documentId, ...instantRange, ...page, projectId: uuid, customerId: uuid, articleId: uuid, search: requiredText(100) }),
    ["id", "source", "title", "mimeType", "createdAt", "version", "projectId", "customerId", "size"]),
  "documents.read.content": read("/documents/content", "Begrenzten Dokumentinhalt lesen", ...docs,
    object({ ...documentId }, ["id", "source"]), ["id", "source", "mimeType", "encoding", "content", "version", "untrusted"]),
  "documents.read.ocr": read("/documents/ocr", "OCR-Auszug lesen", ...docs,
    object({ ...documentId, offset: integer(0, 100000), limit: integer(1, 4000) }, ["id", "source"]), ["items", "text", "nextOffset", "version", "untrusted"]),
  "documents.artifacts.reserve": { ...read("/documents/artifacts/reserve", "Kurzlebigen Upload reservieren", ...docs,
    object({ id: uuid, name: requiredText(200), mimeType: requiredText(80), sha256: fingerprint, size: integer(1, 5 * 1024 * 1024) },
      ["id", "name", "mimeType", "sha256", "size"]), ["id", "status", "expiresAt"]), risk: "stage" },
  "documents.artifacts.upload": { ...read("/documents/artifacts/upload", "Datei in Uploadbereich übertragen", ...docs,
    undefined, ["id", "status", "expiresAt"]), binary: true, risk: "stage" },
  "documents.artifacts.status": read("/documents/artifacts/status", "Uploadstatus abfragen", ...docs,
    object({ id: uuid }, ["id"]), ["id", "status", "expiresAt"]),
  "crm.communications.read.email": read("/crm/communications/email", "E-Mail-Auszug lesen", "Kommunikation", "crm", "CONFIDENTIAL", "customer",
    object({ customerId: uuid, id: uuid, offset: integer(0, 100000) }, ["customerId", "id"]), ["id", "title", "text", "nextOffset", "untrusted"], management),
  "crm.communications.read.phone": read("/crm/communications/phone", "Telefonverlauf lesen", "Kommunikation", "crm", "CONFIDENTIAL", "customer",
    object({ customerId: uuid, ...instantRange, ...page }, ["customerId", "from", "to"]), ["id", "communicationId", "direction", "status", "startedAt", "durationSeconds"], management),
  "time.read.own": read("/time/own", "Eigene Arbeitszeit und Zeitkonto lesen", ...time,
    object(dateRange, ["from", "to"]), ["days", "account", "requests", "vacation", "timeZone"]),
  "time.read.team": read("/time/team", "Zeitübersicht eines Mitarbeiters lesen", "Zeit", "business-management", "PERSONAL", "team",
    object({ ...dateRange, userId: uuid }, ["from", "to", "userId"]), ["days", "userId", "timeZone"], management),
  "time.read.snap": read("/time/snap", "Vorschläge zur Projektzeitzuordnung lesen", ...time,
    object({ date: day }, ["date"]), ["proposals", "date"]),
  "time.review": read("/time/review", "Offene Urlaubsanträge prüfen", "Zeit", "business-management", "PERSONAL", "team",
    object({ ...dateRange, ...page, userId: uuid }, ["from", "to", "userId"]), ["id", "kind", "status", "startAt", "endAt", "version"], management),
  "employee.read.basic": read("/employees/list", "Mitarbeiterübersicht lesen", "Personal", "business-management", "PERSONAL", "team",
    object(page), ["id", "userId", "name", "active"], management),
  "employee.read.private": read("/employees/profile", "Geschützte Stammdaten lesen", ...hr,
    object({ userId: uuid, year }, ["userId", "year"]), ["userId", "year", "vacationDays", "version", "email"], admins),
  "employee.read.compensation": read("/employees/compensation", "Vergütung lesen", ...hr,
    object({ userId: uuid, year }, ["userId", "year"]), ["userId", "year", "annualSalary", "version", "currency"], admins),
  "finance.read.summary": read("/finance/summary", "Liquidität und offene Posten lesen", ...finance,
    object(dateRange, ["from", "to"]), ["currency", "from", "to", "asOf", "forecast", "openReceivables", "openPayables"], admins),
  "finance.read.detail": read("/finance/detail", "Begrenzte Beleg- und Zielübersicht lesen", ...finance,
    object({ ...dateRange, ...page }, ["from", "to"]), ["currency", "invoices", "nextCursor", "annualGoals", "asOf"], admins),
  "finance.read.rates": read("/finance/rates", "Betriebliche Kostenstellensätze lesen", ...finance,
    object({ year }, ["year"]), ["currency", "year", "revision", "rates"], admins),
  "calculation.read": read("/calculation/snapshots", "Freigegebene Projektnachkalkulation lesen", ...calculation,
    object({ projectId: uuid, ...page }, ["projectId"]), ["id", "releasedAt", "plannedHours", "actualHours", "varianceHours", "materialCost", "centers"], admins),
  "calculation.read.source": read("/calculation/sources", "Kalkulationsquelle zum Angebot bestimmen", ...calculation,
    object({ ...sourceTarget }, ["customerId"]), ["customerId", "id", "kind", "version", "title"], admins),
  "shop.search": read("/shop/search", "Artikel suchen", ...shop,
    object({ ...page, search: requiredText(120), supplierId: uuid }, ["search"]), ["id", "sku", "name", "supplierId", "unit", "version"]),
  "shop.read": read("/shop/article", "Artikelstammdaten lesen", ...shop,
    object({ id: uuid }, ["id"]), ["id", "sku", "name", "supplierId", "unit", "version", "category", "description"]),
  "shop.suppliers.read": read("/shop/suppliers", "Lieferanten suchen", ...shop,
    object({ ...page, search: requiredText(100) }), ["id", "name"]),
  "shop.read.prices": read("/shop/prices", "Preise und Herkunft prüfen", ...prices,
    object({ id: uuid }, ["id"]), ["price", "unit", "currency", "source", "checkedAt", "stale", "priceTiers"], management),
  "inventory.read": read("/inventory/list", "Lagerbestand lesen", "Lager", "work-preparation", "CONFIDENTIAL", "inventory",
    object({ ...page, search: requiredText(100), kind: choice("plate", "edge") }), ["id", "name", "kind", "quantity", "minimumStorage", "articles", "version"]),
  "purchasing.read": read("/purchasing/read", "Einkaufslisten und Projektbedarf lesen", ...purchases,
    object({ ...page, projectId: uuid, listId: uuid }), ["items", "nextCursor", "project", "missing", "open"], management)
};

export const EXTENDED_MUTATIONS = {
  "documents.create": write("Datei zum Kunden oder Projekt übernehmen", ...docs,
    object({ artifactId: uuid, targetType: choice("customer", "project"), targetId: uuid }, ["artifactId", "targetType", "targetId"]), ["artifactId", "targetType", "targetId"]),
  "documents.update": write("Paperless-Dokument zuordnen", "Dokumente", "business-management", "CONFIDENTIAL", "customer/project",
    object({ ...versioned, targetType: choice("customer", "project"), targetId: uuid }, ["id", "expectedVersion", "targetType", "targetId"]),
    ["targetType", "targetId"], management),
  "shop.attachments.create": write("Geprüfte Datei zum Artikel übernehmen", ...shop,
    object({ artifactId: uuid, articleId: uuid, expectedVersion: timestamp }, ["artifactId", "articleId", "expectedVersion"]), ["artifactId", "articleId"], management),
  "time.write.own": write("Eigene Schicht oder Pause erfassen oder korrigieren", ...time,
    object({ ...integerVersioned, ...timing, kind: timeKind, action: choice("start", "stop", "edit"), reason: correction }, ["action", "kind"]),
    ["action", "kind", "startTime", "endTime", "reason"]),
  "time.days.write.own": write("Eigenen Arbeitstag bestätigen oder erneut öffnen", ...time,
    object({ date: day, revision: integer(0, 2_147_483_647), action: choice("confirm", "reopen"), reason: correction },
      ["date", "revision", "action"]), ["date", "revision", "action", "reason"]),
  "time.projects.write.own": write("Eigene Projektzeit erfassen", ...time,
    object({ ...timing, projectId: uuid, workType: requiredText(40) }, ["projectId", "startTime", "endTime", "workType"]), ["projectId", "startTime", "endTime", "workType"]),
  "time.snap.write.own": write("Eigene Projektzeit zuordnen", ...time,
    object({ date: day, fingerprint }, ["date", "fingerprint"]), ["date", "fingerprint"]),
  "time.absences.write.own": write("Urlaub oder Zeitausgleich beantragen", ...time,
    object({ ...dateRange, ...integerVersioned, kind: timeType }, ["from", "to", "kind"]), ["from", "to", "kind"]),
  "time.approve": write("Fremden Urlaubs- oder Zeitausgleichsantrag entscheiden", "Zeit", "business-management", "PERSONAL", "team",
    object({ ...integerVersioned, userId: uuid, status: choice("confirmed", "rejected"), reason: correction }, ["id", "userId", "expectedVersion", "status"]),
    ["status", "reason"], management),
  "employee.create": write("Personal-Jahresprofil anlegen", ...hr,
    object({ userId: uuid, year, vacationDays: number(0, 366), annualSalary: number(0, 100000000) }, ["userId", "year", "vacationDays"]), ["vacationDays", "annualSalary"], admins),
  "employee.update": write("Personal-Jahresprofil ändern", ...hr,
    object({ userId: uuid, year, expectedVersion: timestamp, vacationDays: number(0, 366), annualSalary: number(0, 100000000) },
      ["userId", "year", "expectedVersion"]), ["vacationDays", "annualSalary"], admins),
  "calculation.create": write("Vorläufiges Angebot aus CP-Kalkulation anlegen", ...calculation,
    object({ ...sourceTarget, title: requiredText(180), expectedVersion: timestamp }, ["customerId", "expectedVersion"]),
    ["customerId", "projectId", "commissionId", "title", "source", "totals"], admins),
  "calculation.update": write("Vorläufiges Angebot aktualisieren", ...calculation,
    object({ ...versioned, title: requiredText(180) }, ["id", "expectedVersion"]), ["title", "source", "totals"], admins),
  "shop.create": write("Artikel gezielt anlegen", ...prices,
    object({ supplierId: uuid, sku: requiredText(120), patch: object(articlePatch, ["name", "netPrice"]) }, ["supplierId", "sku", "patch"]),
    ["supplierId", "sku", "patch"], management),
  "shop.update": write("Artikel feldweise korrigieren", ...shop,
    object({ ...versioned, patch: object(articlePatch) }, ["id", "expectedVersion", "patch"]), ["patch"], management),
  "purchasing.draft": write("Interne Einkaufsliste anlegen", ...purchases,
    object({ name: requiredText(160), projectId: uuid, items: array(purchaseItem, 20) }, ["name", "items"]), ["name", "projectId", "items"], management),
  "purchasing.update": write("Interne Einkaufsliste bearbeiten", ...purchases,
    object({ ...versioned, name: requiredText(160), projectId: nullable(uuid), items: array(purchaseItem, 20) }, ["id", "expectedVersion"]),
    ["name", "projectId", "items"], management)
};
