import type { Store } from '../db/store';
import { type RecordData, relationIds } from '../domain/fields';
import { LumenError } from '../errors';
import { type CheckContext, outdated } from './check';
import type { SetupView } from '../plan-setup/types';
import { type Left, NEW, type PlanStep, type PlanView, recordsOf } from './types';

export interface PlanRow { id: string; threadId: string; turnId: string; status: PlanView['status']; kept?: string[]; steps: PlanStep[]; left: PlanView['left']; read?: PlanView['read']; setup?: SetupView; updatedAt: number }

/** What was left out, by the records and fields that Lumen has. What a model wrote is never kept or shown. */
export function leftOut(left: readonly Left[], steps: readonly PlanStep[], context: Pick<CheckContext, 'record' | 'collections' | 'known'>): PlanView['left'] {
  const seen = new Set<string>();
  return left.flatMap(({ reason, step }) => {
    const id = step.do === 'edit' ? step.record : step.do === 'connect' ? step.from : '';
    const record = context.known.has(id) ? context.record(id) : null;
    const added = steps.find((each) => each.do === 'add' && id === `${NEW}${each.id}`);
    // The new entry went as well, and that has its own line.
    if (id.startsWith(NEW) && !added) return [];
    const collection = context.collections.get(record?.collectionId ?? (added?.do === 'add' ? added.collectionId : ''));
    const field = step.do === 'edit' ? collection?.fields.find(({ key, label }) => [key, label.toLocaleLowerCase()].includes(step.field.trim().toLocaleLowerCase()))?.key : undefined;
    const said = { reason, ...((record || added) && { recordId: id }), ...(field && { field }) };
    const key = JSON.stringify(said);
    // A second try for the same field that worked out says all there is.
    if (field && steps.some((each) => each.do === 'edit' && each.recordId === id && each.field === field)) return [];
    // The same twice says nothing more, and what is so already or was asked for twice needs no line.
    if (reason === 'there' || seen.has(key)) return [];
    seen.add(key);
    return [said];
  });
}

/** A plan with everything its card needs. A record this chat may not read any more is not named. */
export function planView(row: PlanRow, store: Store, context: Pick<CheckContext, 'record' | 'readable' | 'collections' | 'open' | 'connection' | 'existing' | 'fitting'>): PlanView {
  const waits = row.status === 'open' || row.status === 'skipped';
  const collections = new Map(store.listCollections().map((collection) => [collection.id, collection]));
  const describe = (id: string) => {
    const record = context.record(id);
    return record && store.links.describe(id);
  };
  const datasetOf = (id: string) => describe(id)?.collectionId ?? '';
  const pointed = (dataset: string, data: RecordData) =>
    (collections.get(dataset)?.fields ?? []).flatMap((field) => field.type === 'relation' ? relationIds(data[field.key]) : []);
  const ids = new Set(row.steps.flatMap((step) => [...recordsOf(step),
    ...(step.do === 'edit' ? [...(step.source ? [step.source.recordId] : []), ...pointed(datasetOf(step.recordId), { [step.field]: step.before }), ...pointed(datasetOf(step.recordId), { [step.field]: step.after })] : []),
    ...(step.do === 'add' ? [...Object.values(step.sources ?? {}).map(({ recordId }) => recordId), ...pointed(step.collectionId, step.data)] : [])]));
  for (const { recordId } of row.left) if (recordId) ids.add(recordId);
  const records = Object.fromEntries([...ids].filter((id) => !id.startsWith(NEW)).map((id) => [id, describe(id)]));
  // What an answer read, and where it had words from, can also be a file, which no plan changes.
  for (const id of [...row.steps.flatMap((step) => step.origin ?? []), ...row.read?.records ?? []]) if (id && !records[id]) records[id] = context.readable(id) ? store.links.describe(id) : null;
  const datasets = new Set([...Object.values(records).flatMap((record) => record?.collectionId ?? []), ...row.steps.flatMap((step) => step.do === 'add' ? [step.collectionId] : [])]);
  const done = (step: PlanStep) => step.do === 'edit' && ((step.field === 'done' && step.after === true) || (step.field === 'status' && step.after === 'done')) ? [step.recordId] : [];
  if (row.steps.length + (row.setup?.steps.length ?? 0) === 0) throw new LumenError('not_found', 404);
  return {
    ...row, kept: row.kept?.flatMap((id) => describe(id) ?? []), records, late: waits ? [...outdated(row.steps, context)] : [],
    fields: Object.fromEntries([...datasets].flatMap((id) => { const collection = collections.get(id); return collection ? [[id, collection.fields]] : []; })),
    repeats: waits ? row.steps.flatMap(done).filter((id) => context.record(id)?.data.repeat) : [],
  };
}
