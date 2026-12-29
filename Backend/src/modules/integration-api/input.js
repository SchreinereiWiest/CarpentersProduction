export class ServiceError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export const invalidInput = () => { throw new ServiceError(400, "INVALID_INPUT"); };
export const missingResource = () => { throw new ServiceError(404, "RESOURCE_NOT_FOUND"); };
export const mutationConflict = (code = "VERSION_CONFLICT") => { throw new ServiceError(409, code); };

export const object = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
export const text = (maxLength, options = {}) => ({ type: "string", maxLength, ...options });
export const choice = (...values) => ({ type: "string", enum: values });
export const uuid = { type: "string", format: "uuid" };
export const timestamp = { type: "string", format: "date-time" };
export const day = { type: "string", format: "date" };
export const number = (minimum, maximum) => ({ type: "number", minimum, maximum });
export const flag = { type: "boolean" };
export const integer = (minimum, maximum) => ({ type: "integer", minimum, maximum });
export const nullable = schema => ({ anyOf: [schema, { type: "null" }] });
export const array = (items, maxItems) => ({ type: "array", items, maxItems, uniqueItems: true });
export const page = { limit: integer(1, 25), after: uuid };
export const fingerprint = text(64, { pattern: "^[0-9a-f]{64}$" });

const formats = {
  uuid: /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/,
  "date-time": /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/,
  date: /^\d{4}-\d{2}-\d{2}$/
};
const validDay = value => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
};

export function validInput(schema, value) {
  if (schema.anyOf) return schema.anyOf.some(member => validInput(member, value));
  if (schema.type === "null") return value === null;
  if (schema.type === "boolean") return typeof value === "boolean";
  if (schema.type === "integer" || schema.type === "number") {
    return Number.isFinite(value) && value >= schema.minimum && value <= schema.maximum
      && (schema.type !== "integer" || Number.isSafeInteger(value));
  }
  if (schema.type === "array") {
    return Array.isArray(value) && value.length <= schema.maxItems && new Set(value).size === value.length
      && value.every(item => validInput(schema.items, item));
  }
  if (schema.type === "object") {
    return Boolean(value && typeof value === "object" && !Array.isArray(value))
      && schema.required.every(key => Object.hasOwn(value, key))
      && Object.entries(value).every(([key, member]) => Object.hasOwn(schema.properties, key) && validInput(schema.properties[key], member));
  }
  if (typeof value !== "string" || value.includes("\0") || value.length > (schema.maxLength ?? 120)
      || (schema.minLength && value.trim().length < schema.minLength)) return false;
  if (schema.enum && !schema.enum.includes(value)) return false;
  if (schema.pattern && !new RegExp(schema.pattern).test(value)) return false;
  if (!schema.format) return true;
  if (!formats[schema.format]?.test(value)) return false;
  if (schema.format === "date") return validDay(value);
  if (schema.format === "date-time") return validDay(value.slice(0, 10)) && Number.isFinite(+new Date(value));
  return true;
}

export const compact = record => Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined));
export const hasFeature = (context, feature) => context.license.features.includes(feature);

export async function pageRows(delegate, where, select, { after, limit = 15 }, orderBy = { id: "asc" }) {
  // For an optional custom order validate the cursor against the same access/filter predicate.
  if (after && !await delegate.findFirst({ where: { AND: [where, { id: after }] }, select: { id: true } })) missingResource();
  const rows = await delegate.findMany({
    where, select, orderBy, take: limit + 1,
    ...(after && { cursor: { id: after }, skip: 1 })
  });
  return { rows: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1].id : null };
}
