import type { Store } from '../db/store';
import { redactStoredText } from '../secrets/redact';
import { pageSchema } from './schema';
import type { PageNote, PageRef, PageUsed } from './types';

const KINDS = ['record', 'selected', 'focus', 'files', 'calendar', 'dataset'] as const satisfies readonly PageNote['kind'][];
/** A damaged note must not keep a chat from opening or a record from being deleted for good. */
const idsOf = (list: unknown) => Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : [];
const count = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0;

/** What the answer's details say about the page it was asked on. Names are read now, so one deleted since has none. */
export function pageUsed(store: Store, note: PageNote | undefined): PageUsed | undefined {
  if (!note || !KINDS.includes(note.kind)) return undefined;
  const { kind, narrowed, left, skipped, cut, erased, parts, seen, whole, ...rest } = note;
  const asked = kind === 'calendar' ? pageSchema.safeParse(rest.asked).data : undefined;
  const named = (list: unknown) => idsOf(list).flatMap((id) => {
    const record = store.links.describe(id);
    return record ? [{ ...record, title: redactStoredText(record.title.slice(0, 160)) }] : [];
  });
  const [records, linked] = [named(rest.records), named(rest.linked)];
  const linkedDeleted = idsOf(rest.linked).length - linked.length + count(erased?.linked);
  return {
    kind, narrowed: narrowed === true, total: count(rest.total), records, deleted: idsOf(rest.records).length - records.length + count(erased?.records),
    ...(cut === true ? { cut } : {}), ...(idsOf(parts).length ? { parts: idsOf(parts) } : {}), ...(idsOf(seen).length ? { seen: idsOf(seen) } : {}), ...(idsOf(whole).length ? { whole: idsOf(whole) } : {}), ...(linked.length ? { linked } : {}), ...(linkedDeleted ? { linkedDeleted } : {}),
    ...(asked?.kind === 'calendar' ? { period: { from: asked.from, to: asked.to } } : {}), ...(skipped === 'off' || skipped === 'lost' ? { skipped } : {}),
    ...(typeof rest.dataset === 'string' ? { dataset: rest.dataset } : {}), ...(kind === 'files' && count(rest.time) ? { time: count(rest.time) } : {}),
    ...(left && typeof left === 'object' ? { left: { gone: count(left.gone), scope: count(left.scope), organization: count(left.organization) } } : {}),
  };
}

/** Filter words are kept like the question, so a password or key in them is blanked out in the same way. */
export function withoutSecrets(page: PageRef): PageRef {
  if (page.kind !== 'dataset') return page;
  const { q, tag, f } = page;
  return {
    ...page, ...(q === undefined ? {} : { q: redactStoredText(q) }), ...(tag === undefined ? {} : { tag: redactStoredText(tag) }),
    ...(f ? { f: Object.fromEntries(Object.entries(f).map(([key, { in: any, text, ...days }]) => [key, { ...days,
      ...(any ? { in: any.map((value) => redactStoredText(value)) } : {}), ...(text === undefined ? {} : { text: redactStoredText(text) }) }])) } : {}),
  };
}

const wordsOf = (value: unknown): string[] => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(wordsOf) : [];
/**
 * The words a list was filtered by. Deleting a record for good looks for its name in them as in the question: the chat is
 * offered for deletion, and what the person keeps stays as they wrote it.
 */
export function pageWords(activity: string): string {
  try {
    const { q, tag, f } = (JSON.parse(activity) as { page?: { asked?: { q?: unknown; tag?: unknown; f?: unknown } } }).page?.asked ?? {};
    return wordsOf([q, tag, f]).join('\n');
  } catch {
    return '';
  }
}

/** The page as it was sent, without the records that go. Nothing is left of it when only they were on it, or when all of it was tagged. */
function keep(stored: unknown, ids: readonly string[], tagged?: boolean): Pick<PageNote, 'asked'> {
  const asked = pageSchema.safeParse(stored).data;
  if (!asked) return {};
  if (asked.kind === 'record') return ids.includes(asked.id) ? {} : { asked };
  if (asked.kind === 'dataset') return ids.some((id) => JSON.stringify(asked).includes(id)) ? {} : { asked };
  if (asked.kind === 'calendar') return { asked };
  const left = asked.ids.filter((id) => !ids.includes(id));
  return left.length && !(tagged && left.length < asked.ids.length) ? { asked: { ...asked, ids: left } } : {};
}

/**
 * Part of deleting records for good: takes their ids out of what every answer says about its page, and keeps how many
 * those were, so the answer still says truly what was read.
 */
export function forgetPage(store: Store, ids: readonly string[]) {
  const rows = store.db.query(`SELECT id, activity FROM chat_turns WHERE json_valid(activity) AND json_type(activity, '$.page') = 'object'
    AND EXISTS (SELECT 1 FROM json_each(?) WHERE instr(activity, value))`).all(JSON.stringify(ids)) as { id: string; activity: string }[];
  for (const row of rows) {
    const activity = JSON.parse(row.activity) as { page: PageNote };
    const { asked, linked, erased, parts, seen, whole, ...rest } = activity.page;
    const stay = (list: unknown) => idsOf(list).filter((id) => !ids.includes(id));
    const went = { records: count(erased?.records) + idsOf(rest.records).length - stay(rest.records).length, linked: count(erased?.linked) + idsOf(linked).length - stay(linked).length };
    const page: PageNote = {
      ...rest, records: stay(rest.records), ...(stay(linked).length ? { linked: stay(linked) } : {}), ...(stay(parts).length ? { parts: stay(parts) } : {}), ...(stay(seen).length ? { seen: stay(seen) } : {}), ...(stay(whole).length ? { whole: stay(whole) } : {}),
      ...(went.records || went.linked ? { erased: { ...(went.records ? { records: went.records } : {}), ...(went.linked ? { linked: went.linked } : {}) } } : {}), ...keep(asked, ids, rest.tagged),
    };
    if (JSON.stringify(page) === JSON.stringify(activity.page)) continue;
    store.db.query('UPDATE chat_turns SET activity = ? WHERE id = ?').run(JSON.stringify({ ...activity, page }), row.id);
  }
}
