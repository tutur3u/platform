import type { ActionCall, ActionContext } from '../actions';
import { previewAction } from '../actions';
import { datasetNames, fieldNames, lower, says, tidy, vietnamese, withoutQuotes } from '../chat-changes/words';
import type { ChatScope } from '../chat/types';
import { opens } from '../chat-changes/records';
import { cleanLabel, RELATIONSHIP_LABEL_MAX } from '../db/relationships';
import { sameType, usedTypes } from '../db/relationship-types';
import type { Collection } from '../db/store';
import { type Field, LIMITS, relationIds } from '../domain/fields';
import { isBuiltIn } from '../domain/templates';
import { fold } from '../domain/words';
import { LumenError } from '../errors';
import type { CheckContext } from '../plan-card/check';
import { plain } from '../plan-card/sure';
import type { ProposedSetup, RawField } from './request';
import { SETUP, type SetupField, type SetupLeft, type SetupPlan, type SetupStep } from './types';

/** What the steps are compared with, as it is now. */
export type SetupContext = Pick<CheckContext, 'message' | 'typedWith' | 'before' | 'collections'> & { scope: ChatScope; at: ActionContext };

/** The action behind a step. */
export function actionOf(step: SetupStep): ActionCall {
  const input = ({ label, type, options, target }: SetupField) => ({ label, type, ...(options && { options }), ...(target && { target }) });
  if (step.do === 'type') return { name: 'type.add', input: { label: step.label, ...(step.reverse && { reverse: step.reverse }) } };
  if (step.do === 'renameType') return { name: 'type.rename', input: { from: step.from, to: step.to, ...(step.reverse && { reverse: step.reverse }) } };
  if (step.do === 'renameDataset') return { name: 'dataset.rename', input: { collectionId: step.collectionId, to: step.to } };
  if (step.do === 'archive') return { name: 'dataset.archive', input: { collectionId: step.collectionId } };
  if (step.do !== 'dataset' && step.do !== 'field') {
    const place = { collectionId: step.collectionId, key: step.key };
    switch (step.do) {
      case 'renameField': return { name: 'field.rename', input: { ...place, to: step.to } };
      case 'moveField': return { name: 'field.move', input: { ...place, after: step.after } };
      case 'removeField': return { name: 'field.remove', input: place };
      case 'addChoices': return { name: 'choice.add', input: { ...place, options: step.options } };
      case 'removeChoices': return { name: 'choice.remove', input: { ...place, options: step.options } };
      case 'retype': { const { label: _, ...kind } = input(step.field); return { name: 'field.type', input: { ...place, ...kind } }; }
      case 'renameChoice': return { name: 'choice.rename', input: { ...place, from: step.from, to: step.to } };
    }
  }
  return step.do === 'dataset' ? { name: 'dataset.create', input: { name: step.name, fields: step.fields.map(input) } }
    : { name: 'field.add', input: { collectionId: step.collectionId, field: input(step.field) } };
}

/** Whether this chat may do it: one that is limited to some datasets changes only those and makes no new one. */
export const allowed = (step: SetupStep, { scope, collections }: Pick<SetupContext, 'scope' | 'collections'>) => {
  // A kind of connection is one for all records.
  if (step.do === 'type' || step.do === 'renameType') return scope.kind === 'all';
  const linked = (step.do === 'dataset' ? step.fields : step.do === 'field' || step.do === 'retype' ? [step.field] : []).every(({ target }) => !target || (collections.has(target) && opens(scope, target)));
  return linked && (step.do === 'dataset' ? scope.kind === 'all' : collections.has(step.collectionId) && opens(scope, step.collectionId));
};

/** Everything that the entries say in a field, with the names behind a link, or null when that is too much or too long for a choice. */
function valuesOf(store: ActionContext['store'], id: string, { key, type }: Field): string[] | null {
  const rows = store.db.query(`SELECT trim(json_extract(data, ?2)) AS value, count(*) AS n FROM records WHERE collection_id = ?1 AND deleted = 0 AND json_type(data, ?2) IN ('text', 'integer', 'real')
    GROUP BY 1 HAVING value <> '' ORDER BY n DESC LIMIT 200`).all(id, `$."${key}"`) as { value: string }[];
  const named = (value: string) => { const names = relationIds(value).map((one) => store.links.describe(one)?.title); return names.every((name) => name) ? names.join(', ') : []; };
  const values = [...new Map(rows.flatMap(({ value }) => type === 'relation' ? named(value) : String(value)).toReversed().map((value) => [lower(value), value])).values()].toReversed();
  return values.length && values.length <= 30 && values.every((value) => value.length <= 80) ? values : null;
}

/** What it means when a step finds something of that name. */
const SAME: Partial<Record<SetupStep['do'], SetupLeft['reason']>> = { dataset: 'exists', renameDataset: 'exists', field: 'there', renameField: 'there', type: 'type', renameType: 'type' };

const named = (name: string) => datasetNames({ name, kind: 'dataset' });
/** "eBay" and "iPhone 12" are written like that. */
const capital = (text: string) => /^\p{L}*\p{Lu}/u.test(text) ? text : text.slice(0, 1).toLocaleUpperCase() + text.slice(1);
/** Words for what a step is about. They say nothing about the language: "field" stands in every message that wants one. */
const ABOUT = 'dataset datasets list table field fields column columns type kind connection choice choices option options';
const YES_OR_NO = /(?<!\p{L})whether(?!\p{L})|(?<!\p{L})(?:hay )?(?:không|chưa)(?=\s*(?:[,;.?]|và(?!\p{L})|$))/giu;
const wordsOf = (value: unknown): string[] => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(wordsOf) : [];
const cut = (text: string, most: number) => capital(tidy(tidy(text).slice(0, most)));

/**
 * The steps that can be on a card, and what was left out. Nothing a model wrote counts by itself: a dataset or field that
 * is there already is not made twice, a link needs a dataset of this chat, and whatever the person did not write is marked.
 */
export function checkSetup(proposed: readonly ProposedSetup[], context: SetupContext): SetupPlan {
  const { message, typedWith, before, collections, scope, at } = context;
  const steps: SetupStep[] = [];
  const left: SetupLeft[] = [];
  const own = [message, ...before.filter(({ of }) => of === 'message').map(({ text }) => text)];
  // "And whether I still own it" asks for a field that says yes or no. It doubts nothing.
  const asked = proposed.some((item) => (item.do === 'dataset' ? item.fields : item.do === 'field' ? [item.field] : []).some(({ type }) => type === 'boolean')) ? message.replace(YES_OR_NO, ' ') : message;
  const sure = plain(asked, typedWith([ABOUT, ...wordsOf(proposed)]));
  // A name can stand in quotes. A quote that says more than names is somebody else's sentence, and nothing in it chooses a step.
  const names = new Set(wordsOf(proposed).flatMap(fold));
  const here = withoutQuotes(message, (quote) => fold(quote).every((word) => names.has(word)));
  const saidHere = (name: string) => named(name).some((each) => says(here, each));
  const said = (name: string) => named(name).some((each) => own.some((text) => says(text, each)));
  const usable = [...collections.values()].filter(({ id }) => opens(scope, id));
  const dataset = (name: string): Collection | undefined => usable.find((each) => lower(each.name) === lower(name))
    ?? usable.find((each) => datasetNames(each).some((one) => named(name).includes(one)));
  /** What is left out is named only in words that the person knows. */
  const leave = (reason: SetupLeft['reason'], more: { collection?: Collection; label?: string } = {}) =>
    left.push({ reason, ...(more.collection && { collectionId: more.collection.id }), ...(more.label && said(more.label) && { label: more.label }) });

  const field = ({ label: written, type, options: raw, target: to }: RawField): SetupField => {
    const label = cut(written, 80);
    const options = [...new Map(raw.map((option) => cut(option, 80)).filter(Boolean).map((option) => [lower(option), option])).values()].slice(0, 30);
    const target = type === 'relation' ? dataset(to)?.id : undefined;
    // A choice without choices and a link to nothing are still something to write down.
    const kind = (type === 'choice' && !options.length) || (type === 'relation' && !target) ? 'text' : type;
    return { label, type: kind, ...(kind === 'choice' && { options }), ...(target && { target }), ...((!said(label) || (kind === 'choice' && !options.every(said))) && { suggested: true as const }) };
  };
  const add = (step: SetupStep, collection?: Collection) => {
    if (steps.length >= SETUP.steps) return leave('limit');
    // The same preview that Save compares with. What the app would not take is not offered.
    try {
      // It is there already, only under a name that was read in another way.
      if (previewAction(at, actionOf(step)).look.same) return leave(SAME[step.do] ?? 'same', { collection });
    } catch (error) {
      if (!(error instanceof LumenError)) throw error;
      return leave(error.code === 'limit_reached' ? 'limit' : 'refused', { collection });
    }
    steps.push({ ...step, id: `d${steps.length + 1}` });
  };

  const kind = (text: string) => cleanLabel(tidy(text).slice(0, RELATIONSHIP_LABEL_MAX));
  /** A change to a dataset that is there, or to one of its fields. */
  const change = (item: Exclude<ProposedSetup, { do: 'dataset' | 'field' | 'type' | 'renameType' }>, collection: Collection | undefined) => {
    if (!collection) return leave(scope.kind === 'all' ? 'dataset' : 'scope', { label: item.dataset });
    // More choices are welcome in a built-in one too. Its name and its own fields stay.
    if (isBuiltIn(collection) && item.do !== 'addChoices') return leave('keeps', { collection });
    const collectionId = collection.id;
    // The same thing twice, or a change to a dataset that goes away as well.
    const others = steps.filter((step) => 'collectionId' in step && step.collectionId === collectionId);
    const again = (key?: string) => others.some((step) => step.do === item.do && (key === undefined || ('key' in step && step.key === key)));
    const where = datasetNames(collection).some((each) => says(here, each));
    const marks = (words: readonly string[], fresh: readonly string[] = []) => ({ ...(!fresh.every(said) && { suggested: true as const }), ...((!sure || !where || ![...words, ...fresh].every(saidHere)) && { unsure: true as const }) });
    if (item.do === 'archive') { if (!again()) add({ id: '', do: 'archive', collectionId, name: collection.name }, collection); return; }
    if (item.do === 'renameDataset') {
      const to = cut(item.to, 120);
      if (to && !again()) add({ id: '', do: 'renameDataset', collectionId, from: collection.name, to, ...marks([], [to]) }, collection);
      return;
    }
    const find = (name: string) => collection.fields.find((each) => lower(each.label) === lower(name)) ?? collection.fields.find((each) => fieldNames(each).includes(lower(name)));
    const own = find(item.field);
    if (!own) return leave('field', { collection, label: item.field });
    const { key, label } = own;
    if (again(key)) return;
    const place = { id: '', collectionId, key };
    // The word that names the field in the message can be the one from its built-in name.
    const names = fieldNames(own).some((each) => says(here, each)) ? [] : [label];
    if ((item.do === 'moveField' || item.do === 'removeField') && own === collection.fields[0]) return leave('first', { collection, label });
    if (item.do === 'removeField') return add({ ...place, do: 'removeField', label }, collection);
    if (item.do === 'renameField') { const to = cut(item.to, 80); if (to) add({ ...place, do: 'renameField', from: label, to, ...marks(names, [to]) }, collection); return; }
    if (item.do === 'moveField') {
      const other = find(item.to);
      if (!other) return leave('field', { collection, label: item.to });
      return add({ ...place, do: 'moveField', label, after: other.key, afterLabel: other.label, ...marks([...names, other.label]) }, collection);
    }
    if (item.do === 'retype') {
      // Without words for the choices, they are what the entries say.
      const options = item.type !== 'choice' || item.options.length ? item.options : own.options ?? valuesOf(at.store, collectionId, own);
      if (!options) return leave('choices', { collection, label });
      if (item.type === 'relation' && !dataset(item.target)) return leave('dataset', { label: item.target });
      const { suggested: _, ...wanted } = field({ label, type: item.type, options, target: item.target });
      if (wanted.type !== item.type) return leave('choice', { collection, label });
      // What the entries say stays as they say it, letter by letter.
      if (wanted.options && !item.options.length) wanted.options = options;
      const [target, given] = [wanted.target ? [collections.get(wanted.target)!.name] : [], item.type === 'choice' && item.options.length ? wanted.options! : []];
      return add({ ...place, do: 'retype', from: { label, type: own.type, ...(own.options && { options: own.options }), ...(own.target && { target: own.target }) }, field: wanted, ...marks([...names, ...target, ...given]) }, collection);
    }
    if (own.type !== 'choice') return leave('choice', { collection, label });
    if (item.do === 'removeChoices') {
      const options = own.options!.filter((each) => item.options.some((one) => lower(one) === lower(each)));
      if (!options.length) return leave('choice', { collection, label });
      return add({ ...place, do: 'removeChoices', label, options, ...marks([...names, ...options]) }, collection);
    }
    if (item.do === 'addChoices') {
      const options = [...new Map(item.options.map((option) => cut(option, 80)).filter(Boolean).map((option) => [lower(option), option])).values()].filter((option) => !own.options?.some((each) => lower(each) === lower(option)));
      if (!options.length) return leave('same', { collection, label });
      return add({ ...place, do: 'addChoices', label, options, ...marks(names, options) }, collection);
    }
    const from = own.options?.find((each) => lower(each) === lower(item.from));
    if (!from) return leave('choice', { collection, label });
    const to = cut(item.to, 80);
    add({ ...place, do: 'renameChoice', label, from, to, ...marks([...names, from], [to]) }, collection);
  };

  for (const item of proposed) {
    if (item.do === 'type' || item.do === 'renameType') {
      if (scope.kind !== 'all') { leave('scope'); continue; }
      const [used, label] = [usedTypes(at.store), kind(item.do === 'type' ? item.label : item.to)];
      const reverse = kind(item.reverse);
      // A reply can forget which one gets the new name. The only one that the message names is offered, and never chosen beforehand.
      const guess = item.do === 'renameType' && !item.from ? used.filter((each) => !sameType(each.label, label) && says(message, each.label)) : [];
      const from = item.do !== 'renameType' ? undefined : item.from ? used.find((each) => sameType(each.label, item.from))?.label : guess.length === 1 ? guess[0]!.label : undefined;
      if (item.do === 'renameType' && !from) { if (item.from) leave('noType', { label: kind(item.from) }); continue; }
      // One that is only a word on connections so far can still get its other end.
      const there = used.find((each) => sameType(each.label, label) && (!from || !sameType(from, label)));
      if (!label || (from && from === label) || steps.some((step) => (step.do === 'type' && sameType(step.label, label)) || (step.do === 'renameType' && sameType(step.to, label)))) continue;
      if (there && (from || there.reverse || !reverse)) { leave('type', { label: there.label }); continue; }
      const more = { ...(reverse && { reverse }), ...(!said(label) && { suggested: true as const }), ...((!sure || guess.length || !saidHere(label) || (from && !saidHere(from))) && { unsure: true as const }) };
      add(from ? { id: '', do: 'renameType', from, to: label, ...more } : { id: '', do: 'type', label, ...more });
      continue;
    }
    if (item.do === 'dataset') {
      const name = cut(item.name, 120);
      const there = usable.find((each) => [lower(each.name), ...(isBuiltIn(each) ? datasetNames(each) : [])].includes(lower(name)));
      if (scope.kind !== 'all') { leave('scope'); continue; }
      if (there) { leave('exists', { collection: there }); continue; }
      if (!name || steps.some((step) => step.do === 'dataset' && lower(step.name) === lower(name))) continue;
      const first: SetupField = { label: cut(item.first, 80) || (vietnamese(message) ? 'Tên' : 'Name'), type: 'text' };
      const fields = [...new Map([first, ...item.fields.map(field).filter(({ label }) => lower(label) !== lower(first.label))].map((each) => [lower(each.label), each])).values()];
      if (fields.length > LIMITS.fields) leave('limit');
      add({ id: '', do: 'dataset', name, ...(!said(name) && { suggested: true as const }), fields: fields.slice(0, LIMITS.fields), ...((!sure || !saidHere(name)) && { unsure: true as const }) });
      continue;
    }
    const collection = dataset(item.dataset);
    if (item.do !== 'field') { change(item, collection); continue; }
    const wanted = field(item.field);
    if (!wanted.label) continue;
    if (!collection) { leave(scope.kind === 'all' ? 'dataset' : 'scope', { label: wanted.label }); continue; }
    const same = collection.fields.find((each) => fieldNames(each).includes(lower(wanted.label)));
    if (same) { leave('there', { collection, label: same.label }); continue; }
    const others = steps.filter((step) => step.do === 'field' && step.collectionId === collection.id);
    if (others.some((step) => step.do === 'field' && lower(step.field.label) === lower(wanted.label))) continue;
    if (collection.fields.length + others.length >= LIMITS.fields) { leave('limit', { collection, label: wanted.label }); continue; }
    const clear = sure && saidHere(wanted.label) && datasetNames(collection).some((each) => says(here, each));
    add({ id: '', do: 'field', collectionId: collection.id, field: wanted, ...(!clear && { unsure: true as const }) }, collection);
  }
  // Nothing is changed in a dataset that the same card takes away.
  const gone = new Set(steps.flatMap((step) => step.do === 'archive' ? [step.collectionId] : []));
  const kept = steps.filter((step) => step.do === 'archive' || !('collectionId' in step) || !gone.has(step.collectionId));
  return { steps: kept, left: [...new Map(left.map((each) => [JSON.stringify(each), each])).values()] };
}
