import { z } from 'zod';
import type { Store } from '../db/store';
import { type Field, fieldsSchema, LIMITS } from '../domain/fields';
import { sameText } from '../domain/same-text';
import { LumenError } from '../errors';
import { ownDataset } from './before';
import { fieldInput, fitting, keyed, usedKeys } from './fields';

/** The fields a window wants. One without a key is new. */
const wishedSchema = z.array(fieldInput.extend({ key: z.string().optional() })).min(1).max(LIMITS.fields);

type Kind = Pick<Field, 'type' | 'options' | 'target'>;
const kindOf = ({ type, options, target }: Kind): Kind => ({ type, ...(type === 'choice' && { options }), ...(type === 'relation' && { target }) });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What only one side changed is how that side has it. When both did, `join` may know a way. Without one, nothing is saved. */
function merged<T>(was: T, wish: T, now: T, join: () => T | undefined = () => undefined): T {
  if (same(was, wish) || same(wish, now)) return now;
  if (same(was, now)) return wish;
  const joined = join();
  if (joined === undefined) throw new LumenError('dataset_changed', 409);
  return joined;
}

/** Choices that were added or taken out on both sides. One that both added is written as it is there, because records can have it already. */
function choices(was: Kind, wish: Kind, now: Kind): Kind | undefined {
  if (![was, wish, now].every(({ type }) => type === 'choice')) return;
  const [before, wanted, present] = [was, wish, now].map(({ options }) => options ?? []) as [string[], string[], string[]];
  const newer = present.filter((option) => !before.includes(option));
  const kept = wanted.flatMap((option) => {
    if (before.includes(option)) return present.includes(option) ? [option] : [];
    return [newer.find((each) => each === option) ?? newer.find((each) => sameText(each, option)) ?? option];
  });
  return { type: 'choice', options: [...new Set([...kept, ...newer])] };
}

/**
 * The fields of a dataset after somebody saved a window with all of them. `was` is how the window got them. What was added,
 * renamed or taken out since then stays so, and a new field gets a key that no other one ever had. The window does not
 * change the order. The caller owns the transaction.
 */
export function mergeFields(store: Store, id: string, was: unknown, wish: unknown): Field[] {
  const [before, wanted] = [fieldsSchema.safeParse(was), wishedSchema.safeParse(wish)];
  if (!before.success || !wanted.success) throw new LumenError('invalid_fields', 400, (before.error ?? wanted.error)?.issues[0]?.message);
  const old = new Map(before.data.map((field) => [field.key, field]));
  const kept = new Map(wanted.data.flatMap(({ key, ...field }) => key === undefined ? [] : [[key, field] as const]));
  const added = wanted.data.flatMap(({ key, ...field }) => key === undefined ? [field] : []);
  if (kept.size + added.length !== wanted.data.length || [...kept.keys()].some((key) => !old.has(key))) throw new LumenError('invalid_fields');
  const { fields } = ownDataset(store, id);
  for (const [key, { label, ...field }] of kept) {
    if (fields.some((each) => each.key === key)) continue;
    // Somebody took it out. It must not come back unseen, and what was changed in it must not be lost unseen either.
    const { label: name, ...kind } = old.get(key)!;
    if (label !== name || !same(kindOf(field), kindOf(kind))) throw new LumenError('dataset_changed', 409);
  }
  const next = fields.flatMap((now): Field[] => {
    const [from, to] = [old.get(now.key), kept.get(now.key)];
    if (!from) return [now];
    if (!to) return [];
    const label = merged(from.label, to.label, now.label);
    const kinds = [kindOf(from), kindOf(to), kindOf(now)] as const;
    const kind = merged(...kinds, () => choices(...kinds));
    return [label === now.label && same(kind, kinds[2]) ? now : { key: now.key, label, ...kind }];
  });
  const all = [...next, ...keyed(added, new Set([...fields.map(({ key }) => key), ...old.keys(), ...usedKeys(store, id)]))];
  return fitting(store, all, all.filter(({ key, target }) => target !== fields.find((field) => field.key === key)?.target));
}
