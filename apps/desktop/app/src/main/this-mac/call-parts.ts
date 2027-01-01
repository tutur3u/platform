import type { AppActions } from './calls.ts';
import { isId } from './fields.ts';
import type { ThisMac } from './this-mac.ts';

/** A call that no page of ours sends. It says nothing about why. */
export class Refused extends Error {}
export type Given = Record<string, unknown>;

export type Mac = Pick<ThisMac, 'store' | 'storeToWrite'>;
/** `may`: fields that a page can leave out. */
export type Calls = Record<
  string,
  {
    fields: string[];
    may?: string[];
    run(mac: Mac, app: AppActions, given: Given): unknown;
  }
>;

export function idOf(value: unknown): string {
  if (!isId(value)) throw new Refused();
  return value;
}
export function numberOf(value: unknown): number {
  if (!Number.isSafeInteger(value)) throw new Refused();
  return Number(value);
}
const LONGEST_SEARCH = 1_000;
export function typedOf(value: unknown): string {
  if (typeof value !== 'string' || value.length > LONGEST_SEARCH)
    throw new Refused();
  return value;
}
