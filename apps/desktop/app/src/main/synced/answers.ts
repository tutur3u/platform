import { isId } from '../this-mac/fields.ts';
import {
  type Entry,
  type Fields,
  type Hello,
  isKind,
  NoAnswer,
  type Outcome,
  type Part,
  valueOf,
} from './protocol.ts';

/** An answer in another form is no answer. It changes and deletes nothing. */
const wrong = (): never => {
  throw new NoAnswer('An answer in another form');
};
function object(value: unknown): Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : wrong();
}
const list = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : wrong();
const id = (value: unknown): string => (isId(value) ? value : wrong());
const count = (value: unknown): number =>
  Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : wrong();
const words = (value: unknown): string =>
  typeof value === 'string' && value.length <= 1_000 ? value : wrong();

function entry(value: unknown): Entry {
  const given = object(value);
  const { kind } = given;
  if (!isKind(kind)) return wrong();
  try {
    return {
      kind,
      id: id(given.id),
      version: count(given.version),
      value: valueOf(kind, object(given.value)),
    };
  } catch {
    return wrong();
  }
}

export function readHello(value: unknown): Hello {
  const given = object(value);
  const { from, to } = object(given.protocol);
  return {
    protocol: { from: count(from), to: count(to) },
    account: id(given.account),
    time: count(given.time),
    workspaces: list(given.workspaces).map((one) => {
      const { id: key, name, revision } = object(one);
      return { id: id(key), name: words(name), revision: count(revision) };
    }),
  };
}

export function readPart(value: unknown): Part {
  const given = object(value);
  return {
    account: id(given.account),
    workspace: id(given.workspace),
    revision: count(given.revision),
    total: count(given.total),
    entries: list(given.entries).map(entry),
    next: given.next === null ? null : count(given.next),
  };
}

export function readOutcome(value: unknown): Outcome {
  const given = object(value);
  if (given.is === 'saved' || given.is === 'conflict')
    return { is: given.is, entry: entry(given.entry) };
  if (given.is !== 'refused') return wrong();
  const { why } = given;
  return why === 'gone' || why === 'not-allowed' || why === 'no-access'
    ? { is: 'refused', why }
    : wrong();
}

export const readIds = (value: unknown): string[] => list(value).map(id);
