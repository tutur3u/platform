import { type ActionDone, applyAction, previewAction } from '../actions';
import { readTypes, usedTypes } from '../db/relationship-types';
import type { Store } from '../db/store';
import { sameText } from '../domain/same-text';
import { LumenError } from '../errors';
import { datasetNow } from '../actions/fields';
import { seenOf } from '../actions/types';
import { actionOf, allowed, type SetupContext } from './check';
import type { SetupField, SetupPlan, SetupStep, SetupView } from './types';

/** What was done for one step of a card. */
export type StepDone = ActionDone & { step: string };

/** The datasets that a step names by their id: its own, and the ones its links go to, before and after. */
const namedIn = (step: SetupStep) => [...('collectionId' in step ? [step.collectionId] : []), ...(step.do === 'dataset' ? step.fields : step.do === 'retype' ? [step.from, step.field] : step.do === 'field' ? [step.field] : []).flatMap(({ target }) => target ?? [])];
const kindOf = ({ type, options, target }: Pick<SetupField, 'type' | 'options' | 'target'>) => seenOf([type, options, target]);

/** Whether everything still has the name and the type that the card shows. The step keeps those, and somebody can have changed them by hand since. */
function asShown(step: SetupStep, { store }: SetupContext['at']): boolean {
  if (step.do === 'type' || step.do === 'dataset' || step.do === 'field') return true;
  // By its letters: the action finds a kind of connection in other capitals as well.
  if (step.do === 'renameType') return usedTypes(store).some(({ label }) => label === step.from);
  const { name, fields } = store.getCollection(step.collectionId);
  if (step.do === 'renameDataset') return name === step.from;
  if (step.do === 'archive') return name === step.name;
  const field = fields.find(({ key }) => key === step.key);
  if (!field) return false;
  switch (step.do) {
    case 'renameField': return field.label === step.from;
    case 'moveField': return field.label === step.label && fields.find(({ key }) => key === step.after)?.label === step.afterLabel;
    case 'retype': return field.label === step.from.label && kindOf(field) === kindOf(step.from);
    case 'removeField': return field.label === step.label;
    case 'addChoices': return field.label === step.label && !field.options?.some((each) => step.options.some((option) => sameText(option, each)));
    case 'removeChoices': return field.label === step.label && step.options.every((option) => field.options?.includes(option));
    case 'renameChoice': return field.label === step.label && Boolean(field.options?.includes(step.from));
  }
}

/** A step as it stands now: what Save has to say back, or null when it cannot be saved any more. */
function now(step: SetupStep, context: Omit<SetupContext, 'message' | 'typedWith' | 'before'>): { seen: string; takes: boolean; count?: number; fits?: SetupView['fits'][string] } | null {
  if (!allowed(step, context)) return null;
  try {
    const { look, seen, asks } = previewAction(context.at, actionOf(step));
    // Somebody made one of this name while the card waited, or what it names is called something else now.
    if (look.same || !asShown(step, context.at)) return null;
    // The names of linked datasets are on the card too, and no action looks at those.
    return { seen: seenOf([seen, namedIn(step).map((id) => datasetNow(context.at.store, id)?.name)]), takes: asks.some((ask) => ask !== 'many'), ...('count' in look && { count: look.count }), ...('lost' in look && { fits: { total: look.total, lost: look.lost, examples: look.examples } }) };
  } catch (error) {
    if (error instanceof LumenError) return null;
    throw error;
  }
}

/** The steps for the card. Before Save they are compared with the datasets as they are at this moment. */
export function setupView({ steps, left }: SetupPlan, waits: boolean, context: Omit<SetupContext, 'message' | 'typedWith' | 'before'>, done: readonly StepDone[] = []): SetupView {
  const stands = new Map(waits ? steps.map((step) => [step.id, now(step, context)]) : []);
  const named = new Set([...steps.flatMap(namedIn), ...done.flatMap(({ done: own }) => 'collectionId' in own ? own.collectionId : []), ...left.flatMap(({ collectionId }) => collectionId ?? [])]);
  // One that this card archived is still called what the card said.
  const archived = steps.flatMap((step) => step.do === 'archive' && done.some((each) => each.step === step.id) ? [[step.collectionId, step.name] as const] : []);
  return {
    steps, left: waits ? left : [],
    names: Object.fromEntries([...archived, ...[...named].flatMap((id) => { const found = datasetNow(context.at.store, id); return found ? [[id, found.name] as const] : []; })]),
    seen: Object.fromEntries([...stands].flatMap(([id, step]) => step ? [[id, step.seen]] : [])),
    late: [...stands].flatMap(([id, step]) => step ? [] : [id]),
    takes: [...stands].flatMap(([id, step]) => step?.takes ? [id] : []),
    counts: Object.fromEntries([...[...stands].flatMap(([id, step]) => step?.count === undefined ? [] : [[id, step.count] as const]), ...done.flatMap(({ step, ...each }) => each.name === 'type.rename' ? [[step, each.done.links.length] as const] : [])]),
    fits: Object.fromEntries([...[...stands].flatMap(([id, step]) => step?.fits ? [[id, step.fits] as const] : []), ...done.flatMap(({ step, done: own }) => 'lost' in own && own.lost ? [[step, { total: 0, lost: own.lost, examples: [] }] as const] : [])]),
    made: Object.fromEntries(done.flatMap(({ step, done: own }) => 'collectionId' in own && datasetNow(context.at.store, own.collectionId) ? [[step, own.collectionId]] : [])),
  };
}

/** Does the chosen steps in the caller's transaction, each only when it would still do what was on screen. */
export function saveSetup(steps: readonly SetupStep[], seen: Readonly<Record<string, string>>, context: Omit<SetupContext, 'message' | 'typedWith' | 'before'>): StepDone[] {
  const lost = new Map<string, number>();
  for (const step of steps) {
    const stands = now(step, context);
    if (!stands || stands.seen !== seen[step.id]) throw new LumenError('learning_stale', 409);
    lost.set(step.id, stands.fits?.lost ?? 0);
  }
  return steps.map((step) => {
    const call = actionOf(step);
    // All of it was as on screen right now, in this transaction. What an earlier step of the card changed was on screen as well.
    const { look, seen: fresh } = previewAction(context.at, call);
    // A choice that an earlier step renamed must not empty more than this step said.
    if ('lost' in look && look.lost > lost.get(step.id)!) throw new LumenError('learning_stale', 409);
    return { step: step.id, ...applyAction(context.at, call, fresh) };
  });
}

/** The names of the datasets and kinds of connection that were made or changed, as long as they are there. */
export function namesOf(store: Store, acts: readonly StepDone[]): string[] {
  const types = readTypes(store);
  // An archived one is named too, because Undo is the way back to it.
  const archived = (id: string) => (store.db.query('SELECT name FROM collections WHERE id = ?').get(id) as { name: string } | null)?.name ?? [];
  return [...new Set(acts.flatMap(({ name, done }) => name === 'dataset.archive' ? archived(done.collectionId) : 'collectionId' in done ? datasetNow(store, done.collectionId)?.name ?? [] : types.find(({ id }) => id === done.typeId)?.label ?? []))];
}

