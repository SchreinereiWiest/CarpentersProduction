import { BUSINESS_OPERATIONS, MUTATION_OPERATIONS } from "./contracts.js";

export const SERVICE_FEATURE = "service-api";
export const POLICY_VERSION = 3;
export const MAX_BODY_BYTES = 4096;
export const DEADLINE_MS = 5000;
export const AUDIT_RETENTION_DAYS = 90;

export const OPERATIONS = Object.freeze({
  ...BUSINESS_OPERATIONS,
  "integration.capabilities.read": {
    method: "GET", path: "/capabilities", label: "Fähigkeiten anzeigen",
    modes: ["machine", "delegated"], fields: ["version", "policyVersion", "operations"]
  },
  "integration.connection.verify": {
    method: "POST", path: "/connection/verify", label: "Verbindung prüfen",
    modes: ["machine", "delegated"], fields: ["version", "status", "mode", "verifiedAt"]
  },
  "integration.run.cancel": {
    method: "POST", path: "/runs/cancel", label: "Delegierten Lauf abbrechen",
    modes: ["delegated"], fields: ["version", "status"]
  }
});

export const DATA_CLASSES = Object.freeze({
  PUBLIC: { label: "Öffentlich", handling: "LOCAL_ONLY", allowed: true },
  INTERNAL: { label: "Intern", handling: "LOCAL_ONLY", allowed: true },
  PERSONAL: { label: "Personenbezogen", handling: "LOCAL_ONLY", allowed: true },
  CONFIDENTIAL: { label: "Vertraulich", handling: "LOCAL_ONLY", allowed: true },
  RESTRICTED: { label: "Besonders geschützt", handling: "LOCAL_ONLY", allowed: true },
  SECRET: { label: "Geheimnisse", handling: "DENIED", allowed: false }
});

export function classifyOutput(dataClass, source) {
  const classification = Object.hasOwn(DATA_CLASSES, dataClass) ? DATA_CLASSES[dataClass] : null;
  const descriptor = Object.hasOwn(OPERATIONS, source) ? OPERATIONS[source] : null;
  if (!classification?.allowed || !descriptor || dataClass !== (descriptor.dataClass ?? "INTERNAL")) return null;
  return { classification: dataClass, handling: classification.handling, source };
}

const reserved = [
  ["Zeit", null, "PERSONAL", "own/team", "time", "export"],
  ["Finanzen", "business-management", "RESTRICTED", "restricted", "finance", "payment"],
  ["Kalkulation", "calculation", "RESTRICTED", "project", "calculation", "approve"],
  ["Lager", "shop", "CONFIDENTIAL", "inventory", "inventory", "change"],
  ["Einkauf", "shop", "CONFIDENTIAL", "project", "purchasing", "submit"]
];

export const SCOPE_CATALOG = Object.freeze([
  ...Object.entries({ ...OPERATIONS, ...MUTATION_OPERATIONS }).map(([id, operation]) => ({
    id, module: operation.module ?? "API-Betrieb", label: operation.label, feature: operation.feature ?? null,
    dataClass: operation.dataClass ?? "INTERNAL", resource: operation.resource ?? "connection", available: true, fields: operation.fields, risk: operation.risk ?? "read"
  })),
  ...reserved.flatMap(([module, feature, dataClass, resource, prefix, names]) => names.split(" ").map(name => ({
    id: `${prefix}.${name}`, module, feature, dataClass, resource, available: false, fields: []
  })))
]);

const connectionScopes = ["integration.capabilities.read", "integration.connection.verify"];
export const PROFILES = [
  { id: "connection", name: "Verbindungstest", scopes: connectionScopes },
  { id: "company", name: "Firmenassistenz", scopes: [...connectionScopes, "tasks.list", "customers.search.basic", "projects.read", "calendar.read.company"] },
  { id: "personal", name: "Persönliche Assistenz", scopes: [...connectionScopes, "tasks.read", "calendar.read.own", "time.read.own"] },
  { id: "management", name: "Geschäftsführung", scopes: [...connectionScopes, "finance.read.summary", "calculation.read"] },
  { id: "shop", name: "Shop-Pflege", scopes: [...connectionScopes, "shop.search", "shop.create", "shop.update"] },
  { id: "display", name: "Display (lesend)", scopes: ["integration.capabilities.read"] }
];

export const serviceEnabled = () => process.env.SERVICE_API_ENABLED === "true";
export const serviceAudience = () => process.env.SERVICE_API_AUDIENCE || "carpenters-service-v1";

export function scopeDenials(id, { service, token, license, actor, now = new Date(), enabled = serviceEnabled() }) {
  const entry = SCOPE_CATALOG.find(scope => scope.id === id);
  const operation = Object.hasOwn(OPERATIONS, id) ? OPERATIONS[id] : Object.hasOwn(MUTATION_OPERATIONS, id) ? MUTATION_OPERATIONS[id] : null;
  if (!entry?.available || !operation) return ["OPERATION_UNAVAILABLE"];

  const reasons = [];
  if (!enabled) reasons.push("API_DISABLED");
  if (!service.active || service.audience !== serviceAudience()) reasons.push("SERVICE_INACTIVE");
  if (!token || token.revokedAt || token.expiresAt <= now) reasons.push("TOKEN_INACTIVE");
  if (license?.status !== "active" || (license.validUntil && new Date(license.validUntil) <= now)
      || !license.features.includes(SERVICE_FEATURE) || (entry.feature && !license.features.includes(entry.feature))
      || operation.additionalFeatures?.some(feature => !license.features.includes(feature))) reasons.push("LICENSE_REQUIRED");
  if (!operation.modes.includes(service.mode)) reasons.push("MODE_NOT_ALLOWED");
  if (service.mode === "delegated" && !actor) reasons.push("DELEGATION_REQUIRED");
  if (operation.roles && !operation.roles.includes(actor?.role)) reasons.push("ROLE_REQUIRED");
  if (!service.scopes.includes(id)) reasons.push("SERVICE_SCOPE_REQUIRED");
  if (!token?.scopes.includes(id)) reasons.push("TOKEN_SCOPE_REQUIRED");
  if (operation.risk !== "approval" && !classifyOutput(entry.dataClass, id)) reasons.push("DATA_POLICY_DENIED");
  return reasons;
}

export const evaluateScope = (id, context) => scopeDenials(id, context)[0] ?? null;
