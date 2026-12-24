import { z } from 'zod';
import { cleanLabel, RELATIONSHIP_LABEL_MAX } from '../db/relationships';
import { desktopRecord } from '../domain/desktop-records';
import { type RecordData, RECORD_ID } from '../domain/fields';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import { cleanAnswer } from '../web/answer';
import { fold, invalid, type PlanContext } from './context';
import type { PlanDraft } from './types';

const ref = z.string().regex(/^n[1-8]$/);
const endpoint = z.string().regex(/^(?:n[1-8]|r[1-9]\d?)$/);
const data = z.custom<RecordData>((value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, item]) =>
    /^[a-z][a-z0-9_]{0,39}$/.test(key) && (item === null || typeof item === 'boolean'
      || typeof item === 'string' || (typeof item === 'number' && Number.isFinite(item))));
});
const links = z.array(z.strictObject({
  from: endpoint, to: endpoint, label: z.string().max(RELATIONSHIP_LABEL_MAX),
})).max(12);
const reply = z.union([
  z.strictObject({ question: z.string().trim().min(1).max(320) }),
  z.strictObject({
    records: z.array(z.strictObject({ ref, dataset: z.string().regex(/^d[1-9]\d{0,2}$/), data })).min(1).max(8),
    links,
  }),
]);
export const draftSchema = z.strictObject({
  records: z.array(z.strictObject({ ref, collectionId: z.string().regex(RECORD_ID), data })).min(1).max(8),
  links,
});

function safe(value: string) {
  if (redactStoredText(value) !== value || value.includes('[[') || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/u.test(value)) {
    throw invalid();
  }
  return value;
}

function ambiguous(): never {
  throw new LumenError('plan_ambiguous', 409);
}

/** Edits can trim the proposal and change values, never introduce a destination or endpoint. */
export function validateDraft(context: PlanContext, draft: PlanDraft, previous?: PlanDraft): PlanDraft {
  const refs = new Set<string>();
  const names = new Set<string>();
  const records = draft.records.map(({ ref, collectionId, data }) => {
    const dataset = context.datasets.find((item) => item.id === collectionId);
    if (!dataset || refs.has(ref) || !dataset.fields[0]) throw invalid();
    if (previous && !previous.records.some((item) => item.ref === ref && item.collectionId === collectionId)) throw invalid();
    refs.add(ref);
    for (const [key, value] of Object.entries(data)) {
      const field = dataset.fields.find((item) => item.key === key);
      if (!field) throw invalid();
      if (typeof value === 'string') safe(value);
      if (value === null) continue;
      if (field.type === 'boolean' ? typeof value !== 'boolean'
        : field.type === 'number' ? typeof value !== 'number' : typeof value !== 'string') throw invalid();
    }
    const first = dataset.fields[0].key;
    if (!Object.hasOwn(data, first) || data[first] == null) throw invalid();
    let parsed: RecordData;
    try {
      parsed = desktopRecord(collectionId, dataset.fields, data);
    } catch {
      throw invalid();
    }
    for (const value of Object.values(parsed)) if (typeof value === 'string') safe(value);
    const title = fold(String(parsed[first]));
    const name = JSON.stringify([collectionId, title]);
    if (names.has(name) || context.titles.some((item) => item.collectionId === collectionId && fold(item.title) === title)) ambiguous();
    names.add(name);
    return { ref, collectionId, data: parsed };
  });

  const pairs = new Set<string>();
  const links = draft.links.map(({ from, to, label }) => {
    if (previous && !previous.links.some((item) => item.from === from && item.to === to)) throw invalid();
    const pair = [from, to].sort().join('/');
    if (from === to || pairs.has(pair)) throw invalid();
    pairs.add(pair);
    for (const ref of [from, to]) {
      if (refs.has(ref)) continue;
      const existing = context.existing.find((item) => item.ref === ref);
      if (!existing || !RECORD_ID.test(existing.id)) throw invalid();
      if (context.existing.some((other) => other.id !== existing.id && fold(other.title) === fold(existing.title))) ambiguous();
    }
    return { from, to, label: cleanLabel(safe(label)) };
  });
  if (Buffer.byteLength(JSON.stringify({ records, links })) > 48_000) throw invalid();
  return { records, links };
}

export function parsePlan(text: string, context: PlanContext): { draft: PlanDraft } | { question: string } {
  if (text.length >= 40_000) throw invalid();
  const raw = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(raw);
  let json: unknown;
  try {
    json = JSON.parse(fenced?.[1] ?? raw);
  } catch {
    throw invalid();
  }
  const parsed = reply.safeParse(json);
  if (!parsed.success) throw invalid();
  // A page of the web can have led the model to write an address with something of a record in it. Only those of the answer and its pages stay.
  const { web } = context, given = [context.message, ...context.existing.map(({ title }) => title)];
  const clean = <T>(value: T) => (web && typeof value === 'string' ? cleanAnswer(value, web, given) : value) as T;
  if ('question' in parsed.data) return { question: safe(clean(parsed.data.question)) };
  const records = parsed.data.records.map(({ ref, dataset, data }) => {
    const target = context.datasets.find((item) => item.ref === dataset);
    if (!target) throw invalid();
    return { ref, collectionId: target.id, data: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, clean(value)])) };
  });
  return { draft: validateDraft(context, { records, links: parsed.data.links.map((link) => ({ ...link, label: clean(link.label) })) }) };
}
