import {
  type AiModelsState,
  KEY_ANSWERS,
  KEY_PROVIDERS,
  type KeyAnswer,
  type KeyProvider,
  OWN_JOBS,
  type OwnJob,
  type ProviderKeys,
  type ReadyModel,
  type SavedKey,
} from '../../shared/ai-models.ts';
import { type Model, modelList } from '../chat/values.ts';
import {
  type Check,
  exactly,
  list,
  maybe,
  oneOf,
  only,
  orNull,
  words,
  yesNo,
} from '../pages/check.ts';
import { modelName } from './chat-model.ts';

/** What this part takes from a page and from the engine, and nothing else. */

const provider = oneOf(...KEY_PROVIDERS);
/** The first key of a service, or one that was added with a name. */
const id = words(8, /^(?:default|[0-9a-f]{8})$/);
/** A name that shows as it is: nothing hidden, and no other line. */
const label = words(40, /^(?=.*\S)\P{C}+$/u);

/** A field that is not named here is refused, so a page can't hand in a key. */
export const FROM_PAGE = {
  'models.local': exactly({}),
  'models.state': exactly({}),
  'models.turnOn': exactly({}),
  'models.choose': exactly({ chosen: orNull(exactly(modelName)) }),
  'keys.add': exactly({ provider, label }),
  'keys.replace': exactly({ provider, id, label }),
  'keys.use': exactly({ provider, id }),
  'keys.rename': exactly({ provider, id, label }),
  'keys.remove': exactly({ provider, id }),
  'keys.check': exactly({ provider, id }),
} satisfies Record<string, Check>;
export type Name = keyof typeof FROM_PAGE;
export type Given = {
  chosen: AiModelsState['chat'];
  provider: KeyProvider;
  id: string;
  label: string;
};

const cut =
  (most: number): Check<string> =>
  (value) =>
    words(10_000)(value).slice(0, most);

/** Any service: a job can use one that this part offers no key for. */
const job = only({
  ...modelName,
  label: cut(120),
  place: oneOf('device', 'network', 'cloud'),
}) as Check<ReadyModel>;
const usual = only({
  usual: only({ ask: orNull(job), suggest: orNull(job), connect: orNull(job) }),
}) as Check<{ usual: Record<OwnJob, ReadyModel | null> }>;

const shown = ({ provider, label, model, name, place }: Model): ReadyModel => ({
  ...{ provider, label, model, place },
  ...(name !== undefined && { name }),
});

export function choices(
  answer: unknown
): Pick<AiModelsState, 'models' | 'more' | 'jobs'> {
  const { models, more } = modelList(answer);
  return {
    models: models.map(shown),
    more: more as AiModelsState['more'],
    jobs: usual(answer).usual,
  };
}

/** The same with `unsure` where another computer may do the work. */
export function withUnsure<
  Told extends Pick<AiModelsState, 'models' | 'more' | 'jobs'>,
>(told: Told): Told {
  const tell = <One extends ReadyModel | null>(one: One): One =>
    one && isNear(one) ? { ...one, place: 'unsure' } : one;
  const jobs = OWN_JOBS.map((name) => [name, tell(told.jobs[name])]);
  return {
    ...told,
    models: told.models.map(tell),
    jobs: Object.fromEntries(jobs) as Told['jobs'],
  };
}
const isNear = ({ provider, place }: ReadyModel) =>
  provider === 'lmstudio' && place === 'device';
export const mayBeElsewhere = ({
  models,
  jobs,
}: Pick<AiModelsState, 'models' | 'jobs'>): boolean =>
  [...models, ...Object.values(jobs)].some(
    (one) => one !== null && isNear(one)
  );

const slot = only({ id, label: cut(40), set: yesNo, pending: yesNo }) as Check<{
  id: string;
  label: string;
  set: boolean;
  pending: boolean;
}>;
const status = only({
  store: oneOf('keychain', 'file'),
  slots: oneOf('ok', 'damaged'),
  providers: list(
    only({
      name: words(80),
      label: cut(120),
      active: orNull(id),
      access: maybe(orNull(words(40))),
      slots: list(slot, 1_000),
    }),
    100
  ),
}) as Check<{
  store: 'keychain' | 'file';
  slots: 'ok' | 'damaged';
  providers: {
    name: string;
    label: string;
    active: string | null;
    access?: string | null;
    slots: { id: string; label: string; set: boolean; pending: boolean }[];
  }[];
}>;

/** What the engine says of its keys. Never a key, nor the name of its place. */
export function savedKeys(answer: unknown): {
  store: 'keychain' | 'file';
  providers: ProviderKeys[] | null;
} {
  const { store, slots, providers } = status(answer);
  if (slots === 'damaged') return { store, providers: null };
  const known = KEY_PROVIDERS.flatMap((name): ProviderKeys[] => {
    const found = providers.find((one) => one.name === name);
    if (!found) return [];
    const keys = found.slots.flatMap(
      ({ id, label, set, pending }): SavedKey[] => {
        const state = pending ? 'removing' : set ? 'saved' : 'gone';
        // Each service starts with a place for its first key. Empty, it is none.
        if (state === 'gone' && id === 'default') return [];
        return [{ id, label, state }];
      }
    );
    const isThere = keys.some(
      (key) => key.id === found.active && key.state === 'saved'
    );
    return [
      {
        ...{ provider: name, label: found.label, keys },
        active: isThere ? found.active : null,
        refused: isThere && found.access === 'denied',
      },
    ];
  });
  return { store, providers: known };
}

/** Whether background work is on, and which services still need a yes for it. */
const mind = only({
  settings: only({ ai: yesNo }),
  ai: only({ first: list(only({ provider: words(200) }), 100) }),
}) as Check<{
  settings: { ai: boolean };
  ai: { first: { provider: string }[] };
}>;
export function background(answer: unknown): {
  isOn: boolean;
  waits: string[];
} {
  const { settings, ai } = mind(answer);
  return { isOn: settings.ai, waits: ai.first.map(({ provider }) => provider) };
}

/** An engine that says nothing of it has no pause. */
const meta = only({ background: maybe(yesNo) }) as Check<{
  background?: boolean;
}>;
export const isPaused = (answer: unknown): boolean =>
  meta(answer).background === false;

/** One fixed word. A word that is not known here says nothing for sure. */
const answer = only({ answer: words(40) });
export const answered = (reply: unknown): KeyAnswer => {
  const said = answer(reply).answer;
  return KEY_ANSWERS.find((one) => one === said) ?? 'unclear';
};

export const added = only({ id }) as Check<{ id: string }>;
export const removed = only({
  removed: maybe(yesNo),
  keychainChecked: maybe(yesNo),
}) as Check<{ removed?: boolean; keychainChecked?: boolean }>;
export const done = only({ ok: yesNo });
export const anything: Check = () => null;
