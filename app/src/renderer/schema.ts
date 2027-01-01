// From a JSON Schema to a form. It only calculates.
//
// A form helps, and does not forbid: a server has to be tested with wrong values too. So what does not fit
// is said, and can be sent.
import type { Dict, Json } from "../types";

export type Shape = "text" | "number" | "integer" | "boolean" | "choice" | "object" | "list" | "json";

export const isDict = (v: unknown): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v);

/** Follows $ref, and takes the only choice when the other one is null. */
export function resolve(root: Dict, schema: Json | undefined, depth = 0): Dict {
  if (!isDict(schema)) return {};
  if (depth > 20) return {}; // it points to itself
  if (typeof schema.$ref === "string" && schema.$ref.startsWith("#")) {
    let at: Json | undefined = root;
    for (const part of schema.$ref.slice(1).split("/").filter(Boolean)) {
      at = isDict(at) ? at[decodeURIComponent(part).replaceAll("~1", "/").replaceAll("~0", "~")] : undefined;
    }
    const { $ref: _, ...rest } = schema;
    return { ...resolve(root, at, depth + 1), ...rest };
  }
  for (const word of ["anyOf", "oneOf"]) {
    const options = schema[word];
    if (!Array.isArray(options)) continue;
    const real = options.filter((o) => !(isDict(o) && o.type === "null"));
    if (real.length !== 1) continue;
    const { [word]: _, ...rest } = schema;
    return { ...resolve(root, real[0], depth + 1), ...rest };
  }
  if (Array.isArray(schema.allOf) && schema.allOf.length === 1) {
    const { allOf, ...rest } = schema;
    return { ...resolve(root, (allOf as Json[])[0], depth + 1), ...rest };
  }
  return schema;
}

/** The control that a value needs. What a form cannot show is written as JSON. */
export function shapeOf(schema: Dict): Shape {
  if (choices(schema)) return "choice";
  const type = Array.isArray(schema.type) ? schema.type.filter((t) => t !== "null") : [schema.type];
  if (type.length !== 1) return "json";
  switch (type[0]) {
    case "string": return "text";
    case "number": case "integer": case "boolean": return type[0];
    case "object": return isDict(schema.properties) ? "object" : "json";
    case "array": return isDict(schema.items) ? "list" : "json";
    default: return isDict(schema.properties) ? "object" : "json";
  }
}

/** The values of an enum, with a name for each one if there is. */
export function choices(schema: Dict): { value: Json; label: string }[] | null {
  if (Array.isArray(schema.enum)) {
    const names = Array.isArray(schema.enumNames) ? schema.enumNames : [];
    return schema.enum.map((value, i) => ({ value, label: String(names[i] ?? value) }));
  }
  const options = schema.oneOf;
  if (Array.isArray(options) && options.length > 0 && options.every((o) => isDict(o) && "const" in o)) {
    return (options as Dict[]).map((o) => ({ value: o.const as Json, label: String(o.title ?? o.const) }));
  }
  return null;
}

const required = (schema: Dict) => (Array.isArray(schema.required) ? schema.required : []);

/** What a form has before anybody writes: the defaults, and the parts that have to be there. */
export function start(root: Dict, raw: Json | undefined, needed = true, depth = 0): Json | undefined {
  const schema = resolve(root, raw);
  if (schema.default !== undefined) return schema.default;
  if (schema.const !== undefined) return schema.const;
  if (!needed || depth > 6) return undefined;
  switch (shapeOf(schema)) {
    case "object": {
      const value: Dict = {};
      for (const [name, part] of Object.entries(schema.properties as Dict)) {
        const inner = start(root, part, required(schema).includes(name), depth + 1);
        if (inner !== undefined) value[name] = inner;
      }
      return value;
    }
    case "list": {
      const least = typeof schema.minItems === "number" ? Math.min(schema.minItems, 10) : 0;
      return Array.from({ length: least }, () => start(root, schema.items, true, depth + 1) ?? null);
    }
    default: return undefined; // an empty text is a value too, so nobody writes one for the person
  }
}

const isNumber = (v: Json | undefined): v is number | bigint => typeof v === "bigint" || Number.isFinite(v);

// Count in the same decimal unit. Dividing 0.3 by 0.1 misses 3, and rounding would lose a long integer.
function multiple(value: number | bigint, step: number | bigint): boolean {
  const decimal = (n: number | bigint): [bigint, number] => {
    if (typeof n === "bigint") return [n, 0];
    const [digits = "", exponent = "0"] = String(n).split("e");
    const places = digits.split(".")[1]?.length ?? 0;
    return [BigInt(digits.replace(".", "")), places - Number(exponent)];
  };
  const [a, placesA] = decimal(value);
  const [b, placesB] = decimal(step);
  const places = Math.max(placesA, placesB);
  return (a * 10n ** BigInt(places - placesA)) % (b * 10n ** BigInt(places - placesB)) === 0n;
}

/** What does not fit, in words. */
export function problems(root: Dict, raw: Json | undefined, value: Json | undefined, at = ""): string[] {
  const schema = resolve(root, raw);
  const name = at || "This";
  if (value === undefined) return [];
  const options = choices(schema);
  if (options) return options.some((o) => o.value === value) ? [] : [`${name} is not one of the choices`];
  const found: string[] = [];
  const limit = (n: number | bigint, low: Json | undefined, high: Json | undefined, what: string) => {
    if (isNumber(low) && n < low) found.push(`${name} has to be at least ${low}${what}`);
    if (isNumber(high) && n > high) found.push(`${name} has to be at most ${high}${what}`);
  };
  switch (shapeOf(schema)) {
    case "object":
      if (!isDict(value)) return [`${name} has to be an object`];
      for (const part of required(schema)) if (value[String(part)] === undefined) found.push(`${at ? `${at}.` : ""}${part} is missing`);
      for (const [key, part] of Object.entries(schema.properties as Dict)) found.push(...problems(root, part, value[key], at ? `${at}.${key}` : key));
      break;
    case "list":
      if (!Array.isArray(value)) return [`${name} has to be a list`];
      limit(value.length, schema.minItems, schema.maxItems, " long");
      value.forEach((v, i) => found.push(...problems(root, schema.items, v, `${at}[${i}]`)));
      break;
    case "text":
      if (typeof value !== "string") return [`${name} has to be a text`];
      limit(value.length, schema.minLength, schema.maxLength, " characters");
      break;
    case "integer": case "number":
      if (!isNumber(value)) return [`${name} has to be a number`];
      if (typeof value === "number" && shapeOf(schema) === "integer" && !Number.isInteger(value)) found.push(`${name} has to be a whole number`);
      limit(value, schema.minimum, schema.maximum, "");
      if (isNumber(schema.exclusiveMinimum) && value <= schema.exclusiveMinimum) found.push(`${name} has to be more than ${schema.exclusiveMinimum}`);
      if (isNumber(schema.exclusiveMaximum) && value >= schema.exclusiveMaximum) found.push(`${name} has to be less than ${schema.exclusiveMaximum}`);
      if (isNumber(schema.multipleOf) && schema.multipleOf > 0 && !multiple(value, schema.multipleOf)) found.push(`${name} has to be a multiple of ${schema.multipleOf}`);
      break;
    case "boolean":
      if (typeof value !== "boolean") return [`${name} has to be yes or no`];
      break;
    default:
  }
  return found;
}
