// A small JSON Schema (2020-12) checker: only the keywords CoffeeJSON's runtime schema uses (catalog/coffeejson-schema.json),
// so a share can be checked against the format before it goes out without a schema library at run time. The tests compare it
// with ajv on every CoffeeJSON fixture. `pruneToSchema` drops the values that fail (a carried field the sender got wrong).

type Schema = boolean | { [k: string]: any };
export type SchemaError = { path: (string | number)[]; message: string };

const typeOf = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);
const isType = (v: unknown, t: string) =>
  t === "integer" ? Number.isInteger(v) : t === "number" ? typeof v === "number" && Number.isFinite(v) : typeOf(v) === t;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** RFC 3339 full-date, including the calendar's leap-year rules. */
export function realDate(s: unknown): s is string {
  const m = typeof s === "string" ? DATE.exec(s) : null;
  if (!m || m[0] !== s) return false;
  const [y, mo, d] = m.slice(1).map(Number);
  const days = [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= days[mo - 1];
}

// RFC 3986: a percent escape is one token, and authority, path, query and fragment have different alphabets.
const uriChar = "[a-z0-9._~!$&'()*+,;=-]|%[0-9a-f]{2}";
const authority = new RegExp(`^(?:(?:${uriChar}|:)*@)?(\\[[^\\]]+\\]|(?:${uriChar})*)(?::[0-9]*)?$`, "i");
const pathChars = new RegExp(`^(?:${uriChar}|[:@/])*$`, "i");
const queryChars = new RegExp(`^(?:${uriChar}|[:@/?])*$`, "i");
const scheme = /^[a-z][a-z0-9+.-]*:/i;
function uriReference(s: string): boolean {
  if (/[^\x21-\x7e]/.test(s)) return false;
  const [, path, query = "", fragment = ""] = /^(\S*?)(?:\?([^#]*))?(?:#(.*))?$/.exec(s) ?? [];
  if (path == null || !queryChars.test(query) || !queryChars.test(fragment)) return false;
  const prefix = scheme.exec(path)?.[0];
  const rest = prefix ? path.slice(prefix.length) : path;
  if (!rest.startsWith("//")) return pathChars.test(rest) && (!!prefix || !rest.split("/")[0].includes(":"));
  const slash = rest.indexOf("/", 2);
  const host = authority.exec(rest.slice(2, slash < 0 ? undefined : slash))?.[1];
  if (host == null || (slash >= 0 && !pathChars.test(rest.slice(slash)))) return false;
  if (!host.startsWith("[") || /^\[v[0-9a-f]+\.[a-z0-9._~!$&'()*+,;=:-]+\]$/i.test(host)) return true;
  try { return new URL(`http://${host}/`).hostname.startsWith("["); } catch { return false; }
}
const formats: Record<string, (s: string) => boolean> = {
  date: realDate, uri: (s) => scheme.test(s) && uriReference(s), "uri-reference": uriReference,
};

export function validateSchema(root: Schema, value: unknown): SchemaError[] {
  const errors: SchemaError[] = [];
  const resolve = (ref: string): Schema => {
    if (!ref.startsWith("#/")) throw new Error(`Unsupported $ref ${ref}`);
    return ref.slice(2).split("/").reduce((o: any, k) => o?.[k.replace(/~1/g, "/").replace(/~0/g, "~")], root);
  };
  const check = (s: Schema, v: unknown, path: (string | number)[], out: SchemaError[]): void => {
    if (s === true) return;
    if (s === false) { out.push({ path, message: "not allowed" }); return; }
    if (s.$ref) check(resolve(s.$ref), v, path, out);
    if (s.type) { const ts = Array.isArray(s.type) ? s.type : [s.type]; if (!ts.some((t: string) => isType(v, t))) { out.push({ path, message: `must be ${ts.join(" or ")}` }); return; } }
    if ("const" in s && JSON.stringify(s.const) !== JSON.stringify(v)) out.push({ path, message: "must be the constant" });
    if (s.enum && !s.enum.some((e: unknown) => JSON.stringify(e) === JSON.stringify(v))) out.push({ path, message: "must be one of the listed values" });
    if (typeof v === "string") {
      if (s.minLength != null && [...v].length < s.minLength) out.push({ path, message: `must be at least ${s.minLength} characters` });
      if (s.maxLength != null && [...v].length > s.maxLength) out.push({ path, message: `must be at most ${s.maxLength} characters` });
      if (s.pattern && !new RegExp(s.pattern, "u").test(v)) out.push({ path, message: "doesn't match the pattern" });
      if (s.format && formats[s.format] && !formats[s.format](v)) out.push({ path, message: `must be a ${s.format}` });
    }
    if (typeof v === "number") {
      if (s.minimum != null && v < s.minimum) out.push({ path, message: `must be ≥ ${s.minimum}` });
      if (s.maximum != null && v > s.maximum) out.push({ path, message: `must be ≤ ${s.maximum}` });
      if (s.exclusiveMinimum != null && v <= s.exclusiveMinimum) out.push({ path, message: `must be > ${s.exclusiveMinimum}` });
      if (s.exclusiveMaximum != null && v >= s.exclusiveMaximum) out.push({ path, message: `must be < ${s.exclusiveMaximum}` });
    }
    if (Array.isArray(v)) {
      if (s.minItems != null && v.length < s.minItems) out.push({ path, message: `must have at least ${s.minItems} items` });
      if (s.maxItems != null && v.length > s.maxItems) out.push({ path, message: `must have at most ${s.maxItems} items` });
      if (s.items != null) v.forEach((x, i) => check(s.items, x, [...path, i], out));
    }
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const o = v as Record<string, unknown>;
      for (const k of s.required ?? []) if (!(k in o)) out.push({ path, message: `needs ${k}` });
      const props = s.properties ?? {};
      for (const [k, x] of Object.entries(o)) {
        if (Object.hasOwn(props, k)) check(props[k], x, [...path, k], out);
        else if (s.additionalProperties != null) check(s.additionalProperties, x, [...path, k], out);
        if (s.propertyNames != null) { const e: SchemaError[] = []; check(s.propertyNames, k, [...path, k], e); if (e.length) out.push({ path: [...path, k], message: "isn't an allowed name" }); }
      }
      for (const [k, ds] of Object.entries(s.dependentSchemas ?? {})) if (k in o) check(ds as Schema, v, path, out);
      for (const [k, req] of Object.entries(s.dependentRequired ?? {})) if (k in o) for (const r of req as string[]) if (!Object.hasOwn(o, r)) out.push({ path: r === "lang" && k === "localizations" ? [...path, r] : path, message: `needs ${r} with ${k}` });
    }
    for (const sub of s.allOf ?? []) check(sub, v, path, out);
    if (s.anyOf && !s.anyOf.some((sub: Schema) => { const e: SchemaError[] = []; check(sub, v, path, e); return !e.length; })) out.push({ path, message: "matches none of the allowed shapes" });
    if (s.oneOf && s.oneOf.filter((sub: Schema) => { const e: SchemaError[] = []; check(sub, v, path, e); return !e.length; }).length !== 1) out.push({ path, message: "must match exactly one shape" });
    if (s.not) { const e: SchemaError[] = []; check(s.not, v, path, e); if (!e.length) out.push({ path, message: "matches a shape that isn't allowed" }); }
    if (s.if != null) {
      const e: SchemaError[] = [];
      check(s.if, v, path, e);
      if (!e.length) { if (s.then != null) check(s.then, v, path, out); }
      else if (s.else != null) check(s.else, v, path, out);
    }
  };
  check(root, value, [], errors);
  return errors;
}

/**
 * The value with whatever fails the schema removed, deepest first, one at a time (an object's property, or an array's
 * item), keeping aligned step translations and repairing the language hint when needed. Never above `floor` path segments (a whole recipe or coffee isn't dropped: the caller writes it fresh instead).
 * Returns the cleaned copy, the paths removed, and whether it now passes.
 */
export function pruneToSchema<T>(root: Schema, value: T, floor = 2): { value: T; removed: string[]; ok: boolean } {
  const v = structuredClone(value) as any;
  const removed: string[] = [];
  for (let guard = 0; guard < 200; guard++) {
    const errors = validateSchema(root, v);
    if (!errors.length) return { value: v, removed, ok: true };
    const e = errors.reduce((a, b) => (b.path.length > a.path.length ? b : a));
    if (e.path.length <= floor) return { value: v, removed, ok: false };
    const parent = e.path.slice(0, -1).reduce((o: any, k) => o?.[k], v);
    const last = e.path[e.path.length - 1];
    if (Array.isArray(parent)) {
      const keys = e.path.slice(floor);
      const el = e.path.slice(0, floor).reduce((o: any, k) => o?.[k], v);
      if (keys[0] === "localizations" && keys[2] === "steps" && keys.length === 4) {
        parent[Number(last)] = {}; // preserve the slot for this step's missing translation
      } else {
        if (keys[0] === "steps" && keys.length === 2 && el.localizations && typeof el.localizations === "object") {
          for (const loc of Object.values(el.localizations) as any[]) {
            if (Array.isArray(loc?.steps) && loc.steps.length === parent.length) loc.steps.splice(Number(last), 1);
            else if (Array.isArray(loc?.steps)) delete loc.steps;
          }
        }
        parent.splice(Number(last), 1);
      }
    } else if (parent && typeof parent === "object") {
      if (last === "lang" && parent.localizations && parent.lang !== "und") parent.lang = "und";
      else delete parent[last as string];
    } else return { value: v, removed, ok: false };
    removed.push(e.path.join("."));
  }
  return { value: v, removed, ok: validateSchema(root, v).length === 0 };
}
