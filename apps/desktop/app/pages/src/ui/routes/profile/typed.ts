import type { RecordData } from '../../../domain/fields';
import { isSafeLocalModelId } from '../../../local-ai/catalog';
import type { FinderModel } from '../../../review/types';
import { installedModels } from '../../lib/local-model-list';
import type { LocalProviderStatus } from '../../types';

/** Text typed into one field, and what that field was last known to say: when typing began, or what was saved from here. */
export interface TypedText { text: string; from: string }
export type Typed = Record<string, TypedText>;
const saved = (data: RecordData, key: string) => String(data[key] ?? '');
const same = (a: string, b: string) => a.trim() === b.trim();

/** What a field shows: the text being typed, and otherwise what is saved, also when another window saved it. */
export function shown(typed: Typed, data: RecordData, key: string) {
  const entry = typed[key];
  return entry && (!same(entry.text, entry.from) || same(entry.text, saved(data, key))) ? entry.text : saved(data, key);
}
export const type = (typed: Typed, data: RecordData, key: string, text: string): Typed => {
  const entry = typed[key];
  return { ...typed, [key]: { text, from: entry && !same(entry.text, entry.from) ? entry.from : saved(data, key) } };
};
/**
 * Only the fields that were typed into and differ from what is saved, so saving one never writes an old text back into
 * another, and what was saved from here is never sent again over something newer. A name is never emptied.
 */
export const unsaved = (typed: Typed, data: RecordData): Record<string, string> =>
  Object.fromEntries(Object.entries(typed).flatMap(([key, { text, from }]) => same(text, from) || same(text, saved(data, key)) || (key === 'name' && !text.trim()) ? [] : [[key, text]]));
/** After these texts were saved. What was typed since then still waits. */
export const settle = (typed: Typed, sent: Record<string, string>): Typed =>
  Object.fromEntries(Object.entries(typed).map(([key, entry]) => [key, key in sent ? { ...entry, from: sent[key]! } : entry]));
/** The saved profile with what was just saved in it, except where it already says something newer than what was seen. */
export const updated = (data: RecordData, seen: RecordData, sent: Record<string, string>): RecordData =>
  ({ ...data, ...Object.fromEntries(Object.entries(sent).filter(([key]) => saved(data, key) === saved(seen, key))) });
export const without = (typed: Typed, keys: readonly string[]): Typed =>
  Object.fromEntries(Object.entries(typed).filter(([key]) => !keys.includes(key)));

/** A day as people write it, as YYYY-MM-DD: 2024-03-01, 1/3/2024, 3/2024 or 2024. A missing day or month is the first. Null when it is none. */
export function dayFrom(text: string): string | null {
  const given = text.trim();
  const iso = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(given);
  const local = iso ? null : /^(?:(\d{1,2})[/.-])?(\d{1,2})[/.-](\d{4})$/.exec(given);
  const [year, month = '1', day = '1'] = iso ? [iso[1], iso[2], iso[3]] : local ? [local[3], local[2], local[1]] : [];
  if (!year) return null;
  const value = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value) ? value : null;
}

/** What is installed on this computer and can write, to offer by name when no chosen model runs here. Nothing is picked. */
export function installedHere(servers: readonly LocalProviderStatus[], chosen: readonly FinderModel[]) {
  if (chosen.some(({ place }) => place === 'device')) return [];
  return installedModels(servers.filter(({ state }) => state === 'running')).filter((item) => item.here && item.kind !== 'embedding' && isSafeLocalModelId(item.id))
    .map(({ id, title, provider }) => ({ title, model: { provider: provider.id, label: provider.label, model: id, place: 'device' } satisfies FinderModel }));
}
