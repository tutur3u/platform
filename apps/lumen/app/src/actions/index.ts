import type { z } from 'zod';
import { LumenError } from '../errors';
import { createDataset } from './datasets';
import { addField } from './fields';
import { archiveDataset, renameDataset } from './change-datasets';
import { addChoices, moveField, removeField, renameChoice, renameField } from './change-fields';
import { changeType, removeChoices } from './field-type';
import { addType, renameType } from './relationship-types';
import { type Action, type ActionContext, ActionChanged, type Preview } from './types';

export { ActionChanged, type ActionContext, type Ask, type Preview } from './types';

/** Everything that can be done to datasets, their fields and the kinds of connection, by name. */
const ACTIONS = { 'dataset.create': createDataset, 'dataset.rename': renameDataset, 'dataset.archive': archiveDataset, 'field.add': addField,
  'field.rename': renameField, 'field.move': moveField, 'field.remove': removeField, 'choice.add': addChoices, 'choice.rename': renameChoice,
  'choice.remove': removeChoices, 'field.type': changeType, 'type.add': addType, 'type.rename': renameType } as const;
export type ActionName = keyof typeof ACTIONS;
type Input<N extends ActionName> = z.infer<(typeof ACTIONS)[N]['input']>;
export type LookOf<N extends ActionName> = ReturnType<(typeof ACTIONS)[N]['preview']>['look'];
/** An action as somebody asks for it. */
export type ActionCall = { [N in ActionName]: { name: N; input: Input<N> } }[ActionName];
/** What a receipt keeps of an action, which is all that its Undo needs. */
export type ActionDone = { [N in ActionName]: { name: N; done: ReturnType<(typeof ACTIONS)[N]['apply']> } }[ActionName];

function find(name: string): Action<unknown, unknown, unknown> {
  if (!Object.hasOwn(ACTIONS, name)) throw new LumenError('invalid_request');
  return ACTIONS[name as ActionName] as unknown as Action<unknown, unknown, unknown>;
}
function read(call: ActionCall) {
  const action = find(call.name);
  const input = action.input.safeParse(call.input);
  if (!input.success) throw new LumenError('invalid_request');
  return { action, input: input.data };
}

/** What an action would do now. It writes nothing. */
export function previewAction<C extends ActionCall>(at: ActionContext, call: C): Preview<LookOf<C['name']>> {
  const { action, input } = read(call);
  return action.preview(at, input) as Preview<LookOf<C['name']>>;
}

/** Does it, when it would still do what the person saw. `seen` comes from the preview they decided on. */
export function applyAction(at: ActionContext, call: ActionCall, seen: string): ActionDone {
  const { action, input } = read(call);
  const now = action.preview(at, input);
  if (now.seen !== seen) throw new ActionChanged();
  return { name: call.name, done: action.apply(at, input, now.look) } as ActionDone;
}

/** Takes them back, the last one first. The caller's transaction makes that all of them or none. */
export function undoActions(at: ActionContext, receipts: readonly ActionDone[]) {
  for (const { name, done } of receipts.toReversed()) find(name).undo(at, done);
}
