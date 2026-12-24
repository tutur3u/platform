import { z } from 'zod';
import { LIMITS } from '../domain/fields';
import { cleanLabel } from '../db/relationships';
import { newType, ofType, readTypes, sameType, saveTypes, TYPES_MAX, usedTypes } from '../db/relationship-types';
import { LumenError } from '../errors';
import { type Action, ActionChanged, seenOf } from './types';

const label = z.string().trim().min(1).max(60);
/** More connections than this are not renamed without a person who looks at them. */
const MANY = 20;

const addInput = z.strictObject({ label, reverse: label.optional() });
export const addType: Action<z.infer<typeof addInput>, { label: string; reverse?: string; /** The kind that has this name already. */ same?: string }, { typeId: string }> = {
  input: addInput,
  preview({ store }, input) {
    const [name, reverse] = [cleanLabel(input.label), cleanLabel(input.reverse)];
    const types = readTypes(store);
    if (types.length >= TYPES_MAX) throw new LumenError('limit_reached');
    const same = types.find((each) => sameType(each.label, name))?.label;
    return { look: { label: name, ...(reverse && { reverse }), ...(same && { same }) }, seen: seenOf([name, reverse, same]), asks: [] };
  },
  apply({ store }, _, { label: name, reverse }) {
    const type = newType(name, reverse);
    saveTypes(store, [...readTypes(store), type]);
    return { typeId: type.id };
  },
  undo({ store }, { typeId }) {
    const types = readTypes(store);
    const type = types.find(({ id }) => id === typeId);
    if (type?.past.length) throw new ActionChanged(type.label);
    // A connection that has the word by now keeps it.
    saveTypes(store, types.filter((each) => each !== type));
  },
};

const renameInput = z.strictObject({ from: label, to: label, reverse: label.optional() });
export const renameType: Action<z.infer<typeof renameInput>, { from: string; to: string; reverse?: string; count: number; same?: string }, { typeId: string; step: number; links: string[] }> = {
  input: renameInput,
  preview({ store }, input) {
    const [to, reverse] = [cleanLabel(input.to), cleanLabel(input.reverse)];
    const used = usedTypes(store);
    const now = used.find((each) => sameType(each.label, input.from));
    if (!now) throw new LumenError('not_found', 404);
    // Two kinds are not made one by a rename: nobody could tell them apart again.
    const same = sameType(to, input.from) ? undefined : used.find((each) => sameType(each.label, to))?.label;
    const count = ofType(store, now.label).length;
    if (count > LIMITS.bulk) throw new LumenError('limit_reached');
    return { look: { from: now.label, to, ...(reverse && { reverse }), count, ...(same && { same }) }, seen: seenOf([now.label, to, reverse, count, same]), asks: count > MANY ? ['many'] : [] };
  },
  apply({ store, relationships }, _, { from, to, reverse }) {
    const links = ofType(store, from);
    for (const id of links) relationships.relabel(id, to);
    const types = readTypes(store);
    const known = types.find((each) => sameType(each.label, from));
    const type = known ?? newType(from);
    const { reverse: before, ...rest } = type;
    // The word for the other end belonged to the old name.
    const next = { ...rest, label: to, ...(reverse && { reverse }), past: [...type.past, { label: from, ...(before && { reverse: before }), known: Boolean(known) }] };
    saveTypes(store, known ? types.map((each) => each === known ? next : each) : [...types, next]);
    return { typeId: type.id, step: next.past.length, links };
  },
  undo({ store, relationships }, { typeId, step, links }) {
    const types = readTypes(store);
    const type = types.find(({ id }) => id === typeId);
    const before = type?.past.at(-1);
    if (!type || !before || type.past.length !== step) throw new ActionChanged(type?.label);
    for (const id of links) {
      const link = relationships.find(id);
      // One that was ended, or has another word since, stays as somebody left it.
      if (link?.status !== 'active' || !sameType(link.label, type.label)) continue;
      try { relationships.relabel(id, before.label); } catch (error) { throw error instanceof LumenError ? new ActionChanged(type.label) : error; }
    }
    const { reverse: _, ...rest } = type;
    const next = { ...rest, label: before.label, ...(before.reverse && { reverse: before.reverse }), past: type.past.slice(0, -1) };
    saveTypes(store, before.known ? types.map((each) => each === type ? next : each) : types.filter((each) => each !== type));
  },
};
