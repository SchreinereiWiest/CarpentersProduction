import { createHash } from "node:crypto";

const canonical = value => Array.isArray(value) ? value.map(canonical) :
  value instanceof Date ? value.toISOString() :
    value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;

export const revisionHash = value => createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");

export function classifyPreflight(run, revision, engineVersion, hasProfile) {
  if (!run) return hasProfile ? "unverified" : "needsProfile";
  if (run.engineVersion !== engineVersion || run.revision !== revision) return "stale";
  if (run.summary.blocking) return "failed";
  return run.acknowledgedAt ? "released" : "review";
}
