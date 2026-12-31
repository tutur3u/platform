import { type AskRoute, isUuid, type Loaded, type PlaceApp } from '../app.ts';
import { readDocument } from '../../this-mac/document.ts';
import { LONGEST } from '../../this-mac/fields.ts';

const path = '/api/v1/workspaces/:workspace/notes';
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function documentOf(body: unknown) {
  try {
    if (object(body))
      return readDocument(body, LONGEST.noteContent, (text) => text);
  } catch {
    // A single unreadable document still has a place in the list.
  }
  return { content: null, text: '' };
}

function note(
  value: unknown,
  workspace: string,
  user: string,
  archived: boolean
): Loaded {
  if (
    !object(value) ||
    value.ws_id !== workspace ||
    value.creator_id !== user ||
    value.deleted !== false ||
    value.archived !== archived ||
    !isUuid(value.id) ||
    !(
      value.title === undefined ||
      value.title === null ||
      typeof value.title === 'string'
    )
  )
    throw new Error('Unexpected note');
  const body = value.content;
  const hidden =
    !Object.hasOwn(value, 'content') || !Object.hasOwn(value, 'title');
  // The locked envelope and any preview in it stay out of the page.
  const locked =
    object(body) &&
    object(body.attrs) &&
    Object.hasOwn(body.attrs, 'tuturuuuLock');
  const stamp = value.updated_at ?? value.created_at;
  const at = typeof stamp === 'string' ? Date.parse(stamp) : 0;
  const fields = {
    title: locked || hidden ? '' : (value.title ?? ''),
    ...documentOf(locked || hidden ? null : body),
    hidden,
    archived,
    locked,
    at: Number.isFinite(at) ? at : 0,
  };
  return {
    id: value.id,
    fields,
    locked: { content: locked ? 'locked' : hidden ? 'hidden' : 'not-yet' },
    cannot: { change: locked ? 'locked' : 'not-yet', remove: 'not-yet' },
  };
}

/** Both lists carry the full document. There is no single-note GET. */
async function all(ask: AskRoute) {
  const ids = new Set<string>();
  const rows = [];
  for (const archived of [false, true]) {
    const answer = await ask('notes', { archived: archived ? '1' : '0' });
    if (!Array.isArray(answer)) throw new Error('Expected notes');
    for (const item of answer) {
      const row = note(item, ask.workspace, ask.person, archived);
      if (ids.has(row.id)) throw new Error('Notes changed during reading');
      ids.add(row.id);
      rows.push(row);
    }
  }
  return rows.sort((a, b) => Number(b.fields.at) - Number(a.fields.at));
}
export const workspaceNotes: PlaceApp = {
  app: 'notes',
  routes: {
    notes: { method: 'GET', on: 'web', path, query: { archived: ['0', '1'] } },
  },
  lists: {
    notes: {
      given: {},
      async run(ask) {
        const rows = await all(ask);
        return {
          rows: rows.map((row) => ({ ...row, kind: 'note' })),
          next: null,
        };
      },
    },
  },
  kinds: {
    note: {
      notices: 'app',
      async load(ask, id) {
        return (await all(ask)).find((row) => row.id === id) ?? null;
      },
    },
  },
};
