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
  whole,
  words,
  yesNo,
} from '../pages/check.ts';
import type { Row } from '../pages/table.ts';

/** The graph and its records as they were. The engine keeps every version; these rows only read them. */
const KB = 1_024;
const MB = 1_024 * KB;
const id = words(80, /^[A-Za-z0-9][A-Za-z0-9-]*$/);
const key = /^[a-z][a-z0-9_]{0,39}$/;
const text = words(20_000);
const label = words(400);
/** A moment, as far as a date can go. */
const moment = whole(0, 8_640_000_000_000_000);
const value: Check = (given) =>
  given === null || typeof given === 'boolean'
    ? given
    : typeof given === 'number'
      ? amount(given)
      : text(given);

const link = {
  source: id,
  target: id,
  field: label,
  label: text,
  state: maybe(oneOf('added', 'removed')),
};
const node = { id, collectionId: id, title: text, degree: whole() };

/** The graph at a moment. Without one, the engine only says when its history begins. */
export const past: Row = {
  samples: true,
  sends: KB,
  takes: 32 * MB,
  values: exactly({
    at: maybe(moment),
    since: maybe(moment),
    collection: maybe(id),
  }),
  request: ({ at, since, collection }) => ({
    method: 'GET',
    path: `/api/data/relationships?${
      at === undefined
        ? 'only=start'
        : new URLSearchParams({
            at: String(at),
            ...(since !== undefined && { since: String(since) }),
            ...(collection !== undefined && { collection: String(collection) }),
          })
    }`,
  }),
  answer: only({
    start: moment,
    at: moment,
    baseline: maybe(only({ at: moment, ids: list(id, 20_000) })),
    graph: only({
      nodes: list(only(node), 20_000),
      edges: list(only(link), 200_000),
      truncated: yesNo,
    }),
    edges: list(only(link), 200_000),
  }),
};

/** One record at a moment, with the fields that its dataset had then. */
export const recordAt: Row = {
  samples: true,
  sends: KB,
  takes: 512 * KB,
  values: exactly({ id, at: moment }),
  request: ({ id, at }) => ({
    method: 'GET',
    path: `/api/records/${encodeURIComponent(String(id))}/history/at?at=${at}`,
  }),
  answer: only({
    collection: only({
      id,
      kind: words(40, /^[a-z_-]+$/),
      name: label,
      fields: list(
        only({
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
          target: maybe(orNull(id)),
        }),
        30
      ),
    }),
    data: named(key, value, 30),
    synthetic: yesNo,
  }),
};
