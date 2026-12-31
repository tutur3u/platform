import type { PlaceApp } from '../app.ts';
import { array, fixed, id, scoped, text } from './directory-values.ts';

const path = '/api/v1/workspaces/:workspace/external-projects/';

function title(value: unknown) {
  if (typeof value !== 'string') throw new Error('Missing title');
  return value.trim();
}

function collection(value: unknown, workspace: string) {
  const row = scoped(value, workspace);
  if (typeof row.is_enabled !== 'boolean')
    throw new Error('Missing section state');
  return fixed(row.id, {
    enabled: row.is_enabled,
    title: title(row.title),
    description: text(row.description),
  });
}

function entry(value: unknown, workspace: string) {
  const row = scoped(value, workspace);
  const status = text(row.status);
  if (!['draft', 'published', 'scheduled', 'archived'].includes(status)) {
    throw new Error('Unknown publication state');
  }
  return fixed(row.id, {
    collection: id(row.collection_id),
    title: title(row.title),
    subtitle: text(row.subtitle),
    summary: text(row.summary),
    status,
  });
}

export const cms: PlaceApp = {
  app: 'cms',
  routes: {
    collections: { method: 'GET', on: 'web', path: `${path}collections` },
    entries: {
      method: 'GET',
      on: 'web',
      path: `${path}entries`,
      query: { collectionId: 'id' },
    },
  },
  lists: {
    collections: {
      given: {},
      async run(ask) {
        const rows = array(await ask('collections')).map((item) => ({
          kind: 'collection',
          ...collection(item, ask.workspace),
        }));
        return { rows, next: null };
      },
    },
    entries: {
      given: { collectionId: 'id' },
      async run(ask, given) {
        const collectionId = id(given.collectionId);
        const rows = array(await ask('entries', { collectionId })).map(
          (item) => {
            const row = entry(item, ask.workspace);
            if (row.fields.collection !== collectionId)
              throw new Error('Unexpected section');
            return { kind: 'entry', ...row };
          }
        );
        return { rows, next: null };
      },
    },
  },
  kinds: {
    collection: {
      notices: 'app',
      async load(ask, key) {
        return (
          array(await ask('collections'))
            .map((item) => collection(item, ask.workspace))
            .find((row) => row.id === key) ?? null
        );
      },
    },
    entry: {
      notices: 'app',
      async load(ask, key) {
        return (
          array(await ask('entries'))
            .map((item) => entry(item, ask.workspace))
            .find((row) => row.id === key) ?? null
        );
      },
    },
  },
};
