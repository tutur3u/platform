import { readDocument } from '../../src/main/this-mac/document';
import { cleanText } from '../../src/main/this-mac/fields';
import { readSheetContent } from '../../src/main/this-mac/sheet-content';
import { readSlidesContent } from '../../src/main/this-mac/slides-content';

export interface Kept {
  id: string;
  title: string;
  content: string;
  parent: string | null;
  created_at: number;
  changed_at: number;
  deleted_at: number | null;
}
interface Given {
  kind: string;
  id: string;
  fields: Partial<Kept>;
  seen: number;
}

const READ: Record<string, typeof readDocument> = {
  doc: readDocument,
  sheet: readSheetContent,
  slides: readSlidesContent,
};
const refused = (field: string) => ({ ok: false, why: 'not-allowed', field });

/** Stands in for the app behind the pages. It cleans, refuses and numbers as the real store does. */
export function ownStore() {
  const rows = new Map<string, Kept>();
  /** For the writes to come: kept without an answer, or not even kept. */
  const fate: ('no answer' | 'nothing')[] = [];
  const asked: string[] = [];
  let clock = 0;
  const isHere = (id: string | null) =>
    id !== null && rows.get(id)?.deleted_at === null;
  const put = (kind: string, id: string, fields: Partial<Kept>) => {
    const at = ++clock;
    const whole = {
      ...(rows.get(id) ?? { created_at: at, deleted_at: null }),
      ...fields,
      id,
      changed_at: at,
    } as Kept;
    whole.title = cleanText(whole.title);
    whole.content = READ[kind]!(whole.content, 1_000_000, cleanText).content;
    rows.set(id, whole);
    return { ok: true, value: { ...whole } };
  };
  const write = (name: string, { kind, id, fields, seen }: Given) => {
    const old = rows.get(id);
    if (name === 'add') {
      if (old)
        return isHere(id) ? { ok: true, value: { ...old } } : refused('id');
      const { parent = null } = fields;
      return parent !== null && !isHere(parent)
        ? refused('parent')
        : put(kind, id, fields);
    }
    if (!isHere(id)) return refused('id');
    return old?.changed_at === seen
      ? put(kind, id, fields)
      : { ok: false, why: 'changed' };
  };
  const call = async (name: string, given: Given) => {
    asked.push(name);
    if (name === 'read') {
      const row = rows.get(given.id);
      return { ok: true, value: row ? { ...row } : null };
    }
    const next = fate.shift();
    if (next === 'nothing') return { ok: false, why: 'failed' };
    const answer = write(name, given);
    return next ? { ok: false, why: 'unknown' } : answer;
  };
  Object.assign(globalThis, { window: { tuturuuu: { call } } });
  return {
    rows,
    fate,
    asked,
    /** Any other window or helper. */
    elsewhere: (kind: string, id: string, fields: Partial<Kept>) =>
      put(kind, id, fields),
    remove: (id: string) => {
      rows.get(id)!.deleted_at = ++clock;
    },
  };
}
