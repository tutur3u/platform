import type { z } from 'zod';

/**
 * The JSON value in a model's text reply: the whole text, else a fenced block, else the
 * span from the first `{` or `[` to the matching last one. Undefined when none parses.
 */
export function extractJson(text: string): unknown {
  const candidates = [text.trim()];
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  for (const [open, close] of [
    ['{', '}'],
    ['[', ']'],
  ] as const) {
    const start = text.indexOf(open);
    const end = text.lastIndexOf(close);
    if (start !== -1 && end > start) candidates.push(text.slice(start, end + 1));
  }
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try the next candidate.
    }
  }
  return undefined;
}

/**
 * The `{ records: [...] }` object a reply means. A bare array is taken as the records.
 * Small models often wrap them, for example inside a copy of the format description
 * (`{ "properties": { "records": [...] } }`), so a `records` array is looked for at
 * any depth before the value is used as it is.
 */
export function normaliseRecords(value: unknown): unknown {
  if (Array.isArray(value)) return { records: value.map(flattenRecord) };
  const found = findRecords(value, 0);
  return found ? { records: found.map(flattenRecord) } : value;
}

/**
 * Every Lumen field holds one value, so a model's list of plain values, such as
 * `"tags": ["work", "team"]`, is read as the comma-separated text the field stores.
 * Anything else is left for validation to reject.
 */
export function flattenRecord(item: unknown): unknown {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return item;
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(item)) {
    if (Array.isArray(value) && value.every((part) => typeof part === 'string' || typeof part === 'number')) {
      out[key] = value.map((part) => String(part).trim()).filter(Boolean).join(', ');
      changed = true;
    } else out[key] = value;
  }
  return changed ? out : item;
}

function findRecords(value: unknown, depth: number): unknown[] | undefined {
  if (depth > 6 || typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const records = (value as Record<string, unknown>).records;
  if (Array.isArray(records) && records.some((item) => typeof item === 'object' && item !== null)) return records;
  for (const child of Object.values(value)) {
    const found = findRecords(child, depth + 1);
    if (found) return found;
  }
  return undefined;
}

export type JsonCheck<T> = { ok: true; value: T } | { ok: false; problem: string };

/** Parses and validates a reply, naming what was wrong so that a retry can be asked to fix it. */
export function checkReply<T>(text: string, schema: z.ZodType<T>): JsonCheck<T> {
  const json = extractJson(text);
  if (json === undefined) return { ok: false, problem: 'The reply was not valid JSON.' };
  const result = schema.safeParse(normaliseRecords(json));
  if (result.success) return { ok: true, value: result.data };
  const issues = result.error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ');
  return { ok: false, problem: `The JSON did not match the format: ${issues}.` };
}
