import { createHash } from 'node:crypto';
import type { Fields, Row } from '../../shared/places/contract.ts';
import {
  type AskRoute,
  isUuid,
  type Loaded,
  NotValid,
  type PlaceKind,
} from './app.ts';
import { NoWord, Said } from './ask.ts';

const print = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

/** By field, what tells its value from another one, but not the value. */
export type Prints = Record<string, unknown>;
export const printsOf = (fields: Fields): Prints =>
  Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [name, print(value)])
  );
/** What a page was given as `seen`. Null: it is none. */
export function printsIn(seen: string): Prints | null {
  try {
    const known: unknown = JSON.parse(seen);
    if (typeof known !== 'object' || known === null) return null;
    return known as Prints;
  } catch {
    return null;
  }
}

/** Only what a page may get, and only plain values. */
export function rowOf(kind: string, given: Loaded): Row {
  const { id, fields, cannot = {}, locked = {}, inTrash = false } = given;
  if (!isUuid(id)) throw new NoWord('An entry without its ID');
  const plain = ['string', 'number', 'boolean'];
  for (const value of Object.values(fields))
    if (value !== null && !plain.includes(typeof value))
      throw new NoWord('An entry in another form');
  return {
    ...{ id, kind, fields: { ...fields }, inTrash },
    ...{ cannot: { ...cannot }, locked: { ...locked } },
    seen: JSON.stringify(printsOf(fields)),
  };
}

export async function load(
  kind: PlaceKind,
  ask: AskRoute,
  id: string
): Promise<Loaded | null> {
  try {
    const now = await kind.load(ask, id);
    if (now && now.id !== id) throw new NoWord('An answer about another entry');
    return now;
  } catch (error) {
    if (error instanceof Said && [404, 410].includes(error.status)) return null;
    throw error;
  }
}

export const has = (now: { fields: Fields }, fields: Fields): boolean =>
  Object.entries(fields).every(([name, value]) => now.fields[name] === value);

export function withTheirOwn(
  { together = [] }: PlaceKind,
  names: string[]
): string[] {
  const groups = together.filter((one) =>
    one.some((name) => names.includes(name))
  );
  return [...new Set([...names, ...groups.flat()])];
}
/** Whether these fields are still what the person had before them. */
export function hasSeen(seen: string, now: Loaded, names: string[]): boolean {
  const known = printsIn(seen);
  if (!known) throw new NotValid('seen');
  return names.every((name) => known[name] === print(now.fields[name]));
}
