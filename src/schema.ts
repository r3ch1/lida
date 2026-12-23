import importSchema from "../schema/import.schema.json" with { type: "json" };

/**
 * A small JSON Schema validator for the subset the import contract uses (type, required,
 * properties, additionalProperties, items, enum, minimum, maximum, minLength, maxLength,
 * pattern). It reads the published schema itself, so the file in schema/ and what
 * lida import accepts cannot drift apart.
 */
export interface Schema {
  type?: string | string[];
  required?: string[];
  properties?: Record<string, Schema>;
  additionalProperties?: boolean;
  items?: Schema;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  [other: string]: unknown;
}

export const IMPORT_SCHEMA = importSchema as Schema;

export interface SchemaError {
  /** Path to the value, as keys and indexes: [2, "priority"]. */
  path: (string | number)[];
  message: string;
}

function typeOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}

function matchesType(v: unknown, type: string): boolean {
  const t = typeOf(v);
  return t === type || (type === "number" && t === "integer");
}

export function validate(schema: Schema, value: unknown, path: (string | number)[] = []): SchemaError[] {
  const errors: SchemaError[] = [];
  const fail = (message: string, at = path) => errors.push({ path: at, message });

  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(value, t))) {
      fail(`must be ${types.join(" or ")}, got ${typeOf(value)}`);
      return errors;
    }
  }
  if (schema.enum && !schema.enum.includes(value)) fail(`must be one of ${schema.enum.join(", ")}`);
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) fail(`must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) fail(`must be at most ${schema.maximum}`);
  }
  if (typeof value === "string") {
    const len = [...value].length;
    if (schema.minLength !== undefined && len < schema.minLength) {
      fail(schema.minLength === 1 ? "must not be empty" : `must have at least ${schema.minLength} characters`);
    }
    if (schema.maxLength !== undefined && len > schema.maxLength) fail(`must have at most ${schema.maxLength} characters (has ${len})`);
    if (schema.pattern && !new RegExp(schema.pattern, "u").test(value)) fail(`must match ${schema.pattern}`);
  }
  if (Array.isArray(value) && schema.items) {
    value.forEach((item, i) => errors.push(...validate(schema.items as Schema, item, [...path, i])));
  }
  if (typeOf(value) === "object") {
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (!(key in obj)) fail("is required", [...path, key]);
    }
    for (const [key, v] of Object.entries(obj)) {
      const sub = schema.properties?.[key];
      if (sub) errors.push(...validate(sub, v, [...path, key]));
      else if (schema.additionalProperties === false) fail("is not part of the contract", [...path, key]);
    }
  }
  return errors;
}
