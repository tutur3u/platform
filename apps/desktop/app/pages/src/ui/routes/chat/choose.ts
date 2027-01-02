import type { Chat, Chosen, Model, Models, Place } from './types';

export const PLACES: readonly Place[] = [
  'device',
  'unsure',
  'network',
  'cloud',
];
export const isSame = (
  one: Pick<Chosen, 'provider' | 'model'>,
  other: Pick<Chosen, 'provider' | 'model'>
) => one.provider === other.provider && one.model === other.model;

/** The model as it is right now, or nothing when it is gone or runs somewhere else than the person was told. */
export const ready = (
  list: Models | undefined,
  chosen: Chosen | null | undefined
) =>
  chosen
    ? list?.models.find(
        (item) => isSame(item, chosen) && item.place === chosen.place
      )
    : undefined;

/**
 * The model that is offered first: what was picked, else what this chat used last, else the usual one, else one on this
 * Mac. A model somewhere else is never offered by itself.
 */
export function firstChoice(
  list: Models | undefined,
  picked: Chosen | null,
  chat: Pick<Chat, 'provider' | 'model'> | undefined
): Model | undefined {
  if (!list) return undefined;
  // What was picked and is gone is not replaced quietly.
  if (picked) return ready(list, picked);
  const { provider, model } = chat ?? {};
  if (provider && model)
    return list.models.find((item) => isSame(item, { provider, model }));
  const here = list.models.filter(({ place }) => place === 'device');
  return ready(list, list.usual) ?? here.find(({ first }) => first) ?? here[0];
}

export const nameOf = ({ name, model }: Pick<Model, 'name' | 'model'>) =>
  name ?? model;

/** For the top of the page. A model elsewhere that has no name of its own is called after who runs it. */
export const shortName = ({ name, model, label, place }: Model) =>
  name ?? (place === 'cloud' ? label : model);

/** Who runs a model elsewhere, unless its name says so already. */
export const makerOf = (model: Model) =>
  model.place === 'cloud' && shortName(model) !== model.label
    ? model.label
    : undefined;

/**
 * AI is on, Ollama has nothing to answer with, and no saved key is still being checked. With AI off, the list names no
 * service at all.
 */
export const canGetModel = ({ models, more }: Pick<Models, 'models' | 'more'>) =>
  !models.length &&
  more.some(({ provider }) => provider === 'ollama') &&
  !more.some(({ need }) => need === 'wait');
