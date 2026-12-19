const confirmableRules = new Set([
  "FRONT-02", "FRONT-04", "FRONT-05", "FRONT-06", "FRONT-07",
  "MAT-03", "MAT-04", "MAT-06", "EDGE-05", "PART-08-L", "PART-08-B", "PART-08-T"
]);

const objectFields = [
  "pid", "cabinetId", "frontId", "sectionId", "functionId", "relatedCabinetId", "relatedFrontId", "side"
];

export function exceptionFromFinding(finding) {
  if (!confirmableRules.has(finding?.ruleId) || finding.blocking === true || !["error", "warning"].includes(finding.severity) ||
      typeof finding.title !== "string" || !finding.title.trim() || finding.title.length > 500) return null;

  const object = {};
  for (const field of objectFields) {
    const value = finding.object?.[field];
    if (typeof value !== "string" && typeof value !== "number") continue;
    const id = String(value).trim();
    if (id.length > 200) return null;
    if (id) object[field] = id;
  }
  const scope = object.pid ? "part" : object.frontId ? "front" : "cabinet";
  const id = object.pid ?? object.frontId ?? object.cabinetId;
  if (!id) return null;

  const { ruleId, severity, title, expected = null, actual = null, tolerance } = finding;
  return { scope, id, finding: { ruleId, severity, title, object, expected, actual,
    ...(Number.isFinite(tolerance) && { tolerance }) } };
}

export function findingConfirmation(finding, confirmations) {
  const candidate = exceptionFromFinding(finding);
  if (!candidate) return undefined;
  const { tolerance, ...legacy } = candidate.finding;
  return confirmations.get(findingExceptionKey(candidate.finding)) ?? confirmations.get(findingExceptionKey(legacy));
}

export function findingExceptionKey(finding) {
  // JSONB can reorder object keys between saving the profile and running the check.
  return JSON.stringify(finding, (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
      : value
  );
}
