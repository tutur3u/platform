import {
  amount,
  type Check,
  exactly,
  list,
  maybe,
  named,
  oneOf,
  only,
  orNull,
  Refused,
  whole,
  words,
  yesNo,
} from './check.ts';
import { choicesFor, choicesFrom } from './choices.ts';

/**
 * Everything that the app's own pages may ask of Lumen's engine. A page sends
 * a name and values. The path, the method and the headers are made here, and
 * only the fields named here come back. A new row needs a security review.
 */
export type Request = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH';
  path: string;
  body?: unknown;
};
type Values = Record<string, unknown>;
export type Row = {
  /** It changes something, so the app's own files have to be confirmed. */
  changes?: true;
  /** Also allowed while only samples are shown. */
  samples?: true;
  /** It belongs to no project. The others name one, and the engine opens it. */
  everywhere?: true;
  /** With these values a project may use services again: the person is asked. */
  letsOut?(values: Values): boolean;
  /** Most bytes that go to the engine, and that may come back. */
  sends: number;
  takes: number;
  values(given: unknown, project: string): Values;
  request(values: Values): Request;
  answer(given: unknown, project: string): unknown;
};

const KB = 1_024;
const MB = 1_024 * KB;

const id = words(80, /^[A-Za-z0-9][A-Za-z0-9-]*$/);
const uuid = words(36, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const text = words(20_000);
const label = words(400);
const icon = words(64, /^[A-Z][A-Za-z0-9]*$/);
const when = whole();
const key = /^[a-z][a-z0-9_]{0,39}$/;
const value: Check = (given) =>
  given === null || typeof given === 'boolean'
    ? given
    : typeof given === 'number'
      ? amount(given)
      : text(given);
const data = named(key, value, 30);
const typed = words(500);

const field = {
  key: words(40, key),
  label: words(80),
  type: oneOf(
    'text',
    'longtext',
    'number',
    'boolean',
    'date',
    'choice',
    'relation'
  ),
  options: maybe(list(words(80), 30)),
  target: maybe(id),
};
const collection = only({
  id,
  kind: words(40, /^[a-z_-]+$/),
  name: label,
  icon: maybe(orNull(icon)),
  fields: list(only(field), 30),
  createdAt: when,
  updatedAt: when,
  count: whole(),
});
const record = only({
  id,
  collectionId: id,
  data,
  synthetic: maybe(yesNo),
  createdAt: when,
  updatedAt: when,
});
const titled = { id, collectionId: id, title: text };
const title = only(titled);
const RECORDS = 20_000;
const many = <Value>(check: Check<Value>) => list(check, RECORDS);
const tags = maybe(list(text, 1_000));
const linkKind = oneOf('relation', 'wikilink');

/** Addresses: every part of a path and a query is written by us. */
const at = (path: string, ...parts: unknown[]) =>
  parts.reduce<string>(
    (made, part) => made.replace('*', encodeURIComponent(String(part))),
    path
  );
const query = (path: string, values: Values) => {
  const given = Object.entries(values).map(([name, one]) => [
    name,
    String(one),
  ]);
  return given.length ? `${path}?${new URLSearchParams(given)}` : path;
};

const nothing = exactly({});
const read = (
  path: string,
  answer: Row['answer'],
  takes: number,
  more: Partial<Row> = {}
): Row => ({
  samples: true,
  sends: KB,
  takes,
  values: nothing,
  request: () => ({ method: 'GET', path }),
  answer,
  ...more,
});
/** A read whose values become the query, each under its own name. */
const search = (
  path: string,
  shape: Parameters<typeof exactly>[0],
  answer: Row['answer'],
  takes: number
): Row =>
  read(path, answer, takes, {
    sends: 32 * KB,
    values: exactly(shape),
    request: (values) => ({ method: 'GET', path: query(path, values) }),
  });
/** A read of one record. */
const ofRecord = (path: string, answer: Row['answer'], takes: number): Row =>
  read(path, answer, takes, {
    values: exactly({ id }),
    request: (values) => ({ method: 'GET', path: at(path, values.id) }),
  });

const project = only({
  id: uuid,
  name: label,
  workspaceId: uuid,
  sample: maybe(label),
  unfinished: maybe(yesNo),
});
export type Projects = {
  root: string;
  current: string;
  opens?: string;
  workspaces: { name: string; projects: { id: string; name: string }[] }[];
};
export const projects = only({
  root: uuid,
  current: uuid,
  start: maybe(words(36, /^(?:last|[0-9a-f-]{36})$/)),
  opens: maybe(uuid),
  workspaces: list(
    only({
      id: uuid,
      name: label,
      icon: maybe(icon),
      color: maybe(oneOf('blue', 'green', 'orange', 'purple')),
      projects: list(project, 1_000),
    }),
    1_000
  ),
}) as Check<Projects>;

const count = whole();
const day = words(10, /^\d{4}-\d{2}-\d{2}$/);
const overview = only({
  start: yesNo,
  profile: only({ name: text, complete: amount }),
  totals: only({
    records: count,
    links: count,
    linked: count,
    datasets: count,
    files: count,
  }),
  numbers: only({
    records: count,
    changed: count,
    since: day,
    overdue: count,
    yesterday: day,
    soon: count,
    today: day,
    until: day,
    alone: count,
  }),
  recent: list(only({ ...titled, updatedAt: when }), 100),
});
/** These parts can hold what a model wrote. They have no page here yet. */
const withoutModels: Row['answer'] = (given) => ({
  ...(overview(given) as object),
  steps: [],
  themes: [],
  flows: [],
  brief: null,
});

const change = (
  row: Pick<Row, 'sends' | 'takes' | 'values' | 'request' | 'answer'> &
    Partial<Row>
): Row => ({ changes: true, ...row });
const ids = list(id, 100, 1);

const sameNames = (one: Values, other: Values) =>
  Object.keys(one).length === Object.keys(other).length &&
  Object.keys(one).every((name) => Object.hasOwn(other, name));

export const TABLE: ReadonlyMap<string, Row> = new Map(
  Object.entries({
    choices: read('/api/preferences', choicesFor, 8 * MB, { everywhere: true }),
    projects: read('/api/workspaces', projects, 512 * KB, { everywhere: true }),
    collections: read('/api/collections', list(collection, 500), 16 * MB),
    // The engine also says which services have a key. That stays here.
    local: read('/api/ai-scope', only({ here: yesNo }), 16 * KB),
    changes: read(
      '/api/collections/changes',
      named(/^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/, when, 500),
      64 * KB
    ),
    all: read(
      '/api/explorer/records',
      only({
        records: many(
          only({
            ...titled,
            text: maybe(text),
            status: maybe(text),
            date: maybe(text),
            tags,
            createdAt: when,
            updatedAt: when,
            synthetic: maybe(yesNo),
            source: maybe(label),
            due: maybe(text),
            alone: maybe(yesNo),
          })
        ),
      }),
      32 * MB
    ),
    matches: search(
      '/api/explorer/matches',
      { q: typed },
      only({ ids: many(id), exact: many(id) }),
      2 * MB
    ),
    // Conversations are found too. They have no page here, so they stay behind.
    find: search(
      '/api/find',
      { q: typed },
      only({
        records: list(
          only({ ...titled, text: maybe(text), rank: amount }),
          100
        ),
        more: yesNo,
      }),
      2 * MB
    ),
    titles: search(
      '/api/titles',
      { q: typed, collection: maybe(id), limit: maybe(whole(1, 100)) },
      list(title, 100),
      512 * KB
    ),
    record: ofRecord('/api/records/*', record, 512 * KB),
    links: ofRecord(
      '/api/records/*/links',
      only({
        outgoing: many(
          only({
            field: label,
            label: text,
            kind: linkKind,
            record: orNull(title),
          })
        ),
        incoming: many(only({ field: label, kind: linkKind, record: title })),
      }),
      2 * MB
    ),
    graph: read(
      '/api/graph',
      only({
        nodes: many(
          only({
            ...titled,
            degree: count,
            status: maybe(text),
            date: maybe(text),
            updatedAt: maybe(when),
            tags,
          })
        ),
        edges: list(only({ source: id, target: id, field: label }), 200_000),
        truncated: yesNo,
      }),
      32 * MB,
      {
        sends: 32 * KB,
        values: exactly({
          collection: maybe(id),
          first: maybe(list(id, 200)),
        }),
        request: ({ first, ...values }) => ({
          method: 'GET',
          path: query('/api/graph', {
            ...values,
            ...(Array.isArray(first) &&
              first.length && { first: first.join(',') }),
          }),
        }),
      }
    ),
    edges: search(
      '/api/relationships/edges',
      { collection: maybe(id) },
      only({
        edges: many(only({ id, source: id, target: id, label: text })),
      }),
      8 * MB
    ),
    overview: read('/api/mind/overview', withoutModels, 512 * KB),
    setLocal: change({
      sends: KB,
      takes: 16 * KB,
      values: exactly({ here: yesNo }),
      letsOut: ({ here }) => here !== true,
      request: (body) => ({ method: 'PUT', path: '/api/ai-scope', body }),
      answer: only({ here: yesNo }),
    }),
    setChoices: change({
      samples: true,
      everywhere: true,
      sends: 128 * KB,
      takes: 64 * KB,
      values: choicesFrom,
      request: (body) => ({ method: 'PATCH', path: '/api/preferences', body }),
      answer: () => ({ ok: true }),
    }),
    newCollection: change({
      sends: 512 * KB,
      takes: MB,
      values: exactly({
        name: words(80),
        icon: maybe(icon),
        fields: list(exactly(field), 30, 1),
      }),
      request: (body) => ({ method: 'POST', path: '/api/collections', body }),
      answer: collection,
    }),
    newRecord: change({
      sends: 256 * KB,
      takes: MB,
      values: exactly({ collection: id, data }),
      request: (values) => ({
        method: 'POST',
        path: at('/api/collections/*/records', values.collection),
        body: { data: values.data },
      }),
      answer: record,
    }),
    undoNew: change({
      sends: KB,
      takes: 16 * KB,
      values: exactly({ id }),
      request: (values) => ({
        method: 'POST',
        path: at('/api/records/*/undo-new', values.id),
        body: {},
      }),
      answer: only({ kept: yesNo }),
    }),
    change: change({
      sends: 256 * KB,
      takes: MB,
      values: (given) => {
        const made = exactly({ id, changes: data, base: data })(given);
        if (!sameNames(made.changes as Values, made.base as Values))
          throw new Refused();
        return made;
      },
      request: ({ id: one, changes, base }) => ({
        method: 'PUT',
        path: at('/api/records/*', one),
        body: { changes, base },
      }),
      answer: record,
    }),
    delete: change({
      sends: 16 * KB,
      takes: 64 * KB,
      values: exactly({ ids }),
      // Always with the way back. There is no row that erases for good.
      request: (values) => ({
        method: 'POST',
        path: '/api/records/delete',
        body: { ids: values.ids, withUndo: true },
      }),
      answer: only({
        deleted: count,
        undo: list(only({ id, version: whole(1) }), 100),
      }),
    }),
    undoDelete: change({
      sends: 16 * KB,
      takes: 32 * MB,
      values: exactly({
        items: list(exactly({ id, version: whole(1) }), 100, 1),
      }),
      request: (body) => ({
        method: 'POST',
        path: '/api/records/undo-delete',
        body,
      }),
      answer: list(record, 100),
    }),
    duplicate: change({
      sends: 16 * KB,
      takes: 32 * MB,
      values: exactly({ ids }),
      request: (body) => ({
        method: 'POST',
        path: '/api/records/duplicate',
        body,
      }),
      answer: list(record, 100),
    }),
  } satisfies Record<string, Row>)
);
