/** Compares two JSON answers to the same request, to find fields that were renamed or changed. */

export interface FieldChange {
  field: string;
  normal: unknown;
  now: unknown;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function kindOf(v: unknown): string {
  if (v === undefined) return 'missing';
  if (v === null) return 'empty';
  if (Array.isArray(v)) return 'a list';
  if (typeof v === 'object') return 'an object';
  return typeof v === 'string' ? 'text' : typeof v === 'number' ? 'a number' : 'true/false';
}

/** Values that differ in every run: ids, points in time and signed tokens. A difference between two of them means nothing. */
const RANDOM = [
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d/,
  /^[\w+/=.-]{40,}$/,
];
const bothRandom = (a: unknown, b: unknown) => typeof a === 'string' && typeof b === 'string' && RANDOM.some((r) => r.test(a) && r.test(b));

/** Lists fields whose value differs, one entry per field name. The root is called "". */
export function changedFields(normal: unknown, now: unknown): FieldChange[] {
  const out = new Map<string, FieldChange>();
  const visit = (a: unknown, b: unknown, field: string) => {
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) out.set(`${field}#`, { field, normal: `${a.length} entries`, now: `${b.length} entries` });
      for (let i = 0; i < Math.min(a.length, b.length); i++) visit(a[i], b[i], field);
    } else if (isObject(a) && isObject(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (key in a) visit(a[key], b[key], key); // extra fields do not disturb a page that never knew them
      }
    } else if (a !== b && !bothRandom(a, b) && !out.has(field)) {
      out.set(field, { field, normal: a, now: b });
    }
  };
  visit(normal, now, '');
  return [...out.values()];
}

export interface Rename {
  old: string;
  new: string;
}

/**
 * Finds fields that were renamed: at the same place one name disappeared, another appeared, and
 * both hold the same value. Returns null for a name when more than one partner would fit.
 */
export function renamedFields(oldValue: unknown, newValue: unknown): Rename[] {
  const votes = new Map<string, Set<string>>();
  const visit = (a: unknown, b: unknown) => {
    if (Array.isArray(a) && Array.isArray(b)) {
      for (let i = 0; i < Math.min(a.length, b.length); i++) visit(a[i], b[i]);
      return;
    }
    if (!isObject(a) || !isObject(b)) return;
    const gone = Object.keys(a).filter((k) => !(k in b));
    const added = Object.keys(b).filter((k) => !(k in a));
    for (const g of gone) {
      if (a[g] === null || a[g] === '') continue; // an empty value matches anything
      const partners = new Set(added.filter((n) => JSON.stringify(a[g]) === JSON.stringify(b[n])));
      const known = votes.get(g);
      votes.set(g, known ? new Set([...known].filter((n) => partners.has(n))) : partners);
    }
    for (const key of Object.keys(a)) if (key in b) visit(a[key], b[key]);
  };
  visit(oldValue, newValue);
  const out: Rename[] = [];
  for (const [old, partners] of votes) {
    if (partners.size === 1) out.push({ old, new: [...partners][0]! });
  }
  const targets = out.map((r) => r.new);
  return out.filter((r) => targets.indexOf(r.new) === targets.lastIndexOf(r.new));
}

export function parseJson(s: string | null): unknown {
  if (s === null) return undefined;
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}
