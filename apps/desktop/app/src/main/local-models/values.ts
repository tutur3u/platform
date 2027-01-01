import {
  type AiModelsState,
  OWN_JOBS,
  type OwnJob,
} from '../../shared/ai-models.ts';
import {
  BACKGROUND_PARTS,
  type BackgroundPart,
  LOCAL_MODELS_CODES,
  LOCAL_SERVICES,
  type LocalMachine,
  type LocalModel,
  type LocalPhase,
  type LinkHeld,
  type LocalServiceId,
} from '../../shared/local-models.ts';
import { modelName } from '../ai-models/chat-model.ts';
import {
  type Check,
  exactly,
  list,
  maybe,
  named,
  oneOf,
  only,
  orNull,
  whole,
  words,
  yesNo,
} from '../pages/check.ts';

/** What this part takes from a page and from the engine, and nothing else. */

const service = oneOf(...LOCAL_SERVICES);
/** A name as the services write it. The engine looks at it once more. */
export const localId: Check<string> = (value) => {
  const id = words(200, /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]*$/)(value);
  return words(200, /^(?!.*\.\.)(?!.*[:-]cloud$)/i)(id);
};
const one = exactly({ service, model: localId });

/** A field that is not named here is refused, an address or a path as well. */
export const FROM_PAGE = {
  'localModels.state': exactly({}),
  'localModels.jobs': exactly({}),
  'localModels.load': one,
  'localModels.unload': one,
  'localModels.download': one,
  'localModels.pause': one,
  'localModels.forget': one,
  'localModels.delete': one,
  'localModels.start': exactly({ service }),
  'localModels.openService': exactly({ service }),
  'localModels.assign': exactly({
    job: oneOf(...OWN_JOBS),
    chosen: orNull(exactly(modelName)),
  }),
  'localModels.background': exactly({
    part: oneOf(...BACKGROUND_PARTS),
    on: yesNo,
  }),
} satisfies Record<string, Check>;
export type Name = keyof typeof FROM_PAGE;
export type Given = {
  service: LocalServiceId;
  model: string;
  job: OwnJob;
  chosen: AiModelsState['chat'];
  part: BackgroundPart;
  on: boolean;
};

const CODES: ReadonlySet<string> = new Set(LOCAL_MODELS_CODES);
export const known = (code: string) => (CODES.has(code) ? code : 'failed');

const cut =
  (most: number): Check<string> =>
  (value) =>
    words(10_000)(value).slice(0, most);
const bytes = whole();

export type Told = {
  id: LocalServiceId;
  label: string;
  state: 'running' | 'offline' | 'error';
  /** Its address leads to this Mac. The address itself stays here. */
  isHere: boolean;
  /** What LM Studio says about its link with other computers. */
  linkShown?: string;
  models: Omit<LocalModel, 'isOn'>[];
};
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];
const isHere = (address: string): boolean =>
  URL.canParse(address) && LOOPBACK.includes(new URL(address).hostname);
const told = list(
  only({
    id: service,
    label: cut(80),
    state: oneOf('running', 'offline', 'error'),
    baseURL: words(2_048),
    linkShown: maybe(words(40)),
    models: list(
      only({
        id: words(200),
        name: maybe(cut(120)),
        detail: maybe(cut(120)),
        sizeBytes: maybe(bytes),
        kind: maybe(oneOf('chat', 'embedding')),
        maxContext: maybe(bytes),
        context: maybe(bytes),
        contextBytes: maybe((value) =>
          typeof value === 'number' && value >= 0 ? value : 0
        ),
      }),
      2_000
    ),
  }),
  LOCAL_SERVICES.length
) as Check<(Omit<Told, 'isHere'> & { baseURL: string })[]>;
export const services = (answer: unknown): Told[] =>
  told(answer).map(({ baseURL, ...one }) => ({
    ...one,
    isHere: isHere(baseURL),
  }));

export const machine = only({
  platform: words(40),
  arch: words(40),
  memoryBytes: bytes,
  usableBytes: bytes,
  freeBytes: maybe(bytes),
  diskFreeBytes: maybe(bytes),
  modelsFreeBytes: maybe(
    only({ ollama: maybe(bytes), lmstudio: maybe(bytes) })
  ),
}) as Check<LocalMachine>;

export const loaded = list(
  only({ provider: words(40), model: words(200) }),
  2_000
) as Check<{ provider: string; model: string }[]>;

export type Job = {
  state: 'idle' | 'working' | 'done' | 'cancelled' | 'failed';
  progress?: {
    completed: number;
    total?: number;
    phase?: LocalPhase;
    model?: string;
    secondsLeft?: number;
    stalled?: boolean;
  };
  model?: string;
  error?: string;
};
const amountOf: Check<number> = (value) =>
  typeof value === 'number' && value >= 0 && value <= Number.MAX_SAFE_INTEGER
    ? Math.round(value)
    : 0;
export const jobs = named(
  /^[a-z]{1,20}$/,
  only({
    state: oneOf('idle', 'working', 'done', 'cancelled', 'failed'),
    progress: maybe(
      only({
        completed: amountOf,
        total: maybe(amountOf),
        phase: maybe(
          oneOf<LocalPhase>(
            ...(['preparing', 'downloading', 'verifying'] as const),
            ...(['loading', 'timing', 'updating'] as const)
          )
        ),
        model: maybe(words(200)),
        secondsLeft: maybe(amountOf),
        stalled: maybe(yesNo),
      })
    ),
    model: maybe(words(200)),
    error: maybe(words(200)),
  }),
  20
) as Check<Record<string, Job>>;

export const runtime = only({ installed: yesNo }) as Check<{
  installed: boolean;
}>;

const name = orNull(words(200));
const chosen = only({
  values: only({
    'default.ask.provider': name,
    'default.ask.model': name,
    'default.suggest.provider': name,
    'default.suggest.model': name,
    'default.connect.provider': name,
    'default.connect.model': name,
  }),
}) as Check<{ values: Record<string, string | null> }>;
/** What each job was given. `off` is no model, and neither is half a name. */
export function ownModels(
  answer: unknown
): Record<OwnJob, AiModelsState['chat']> {
  const { values } = chosen(answer);
  const of = (job: OwnJob) => {
    const provider = values[`default.${job}.provider`];
    const model = values[`default.${job}.model`];
    return provider && model && provider !== 'off' ? { provider, model } : null;
  };
  return { ask: of('ask'), suggest: of('suggest'), connect: of('connect') };
}

const reader = only({
  provider: words(200),
  label: cut(120),
  model: words(200),
  place: oneOf('device', 'network', 'cloud'),
  address: maybe(words(500)),
});
export type Reader = {
  provider: string;
  label: string;
  model: string;
  place: 'device' | 'network' | 'cloud';
  address?: string;
};
export type Mind = {
  settings: {
    running: boolean;
    ai: boolean;
    aiChats: boolean;
    aiDaily: number;
    aiDailyUsd: number | null;
  };
  ai: {
    first: { provider: string }[];
    models: { links: Reader | null; other: Reader | null };
  };
};
const amount: Check<number> = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error();
  return value;
};
export const mind = only({
  settings: only({
    running: yesNo,
    ai: yesNo,
    aiChats: yesNo,
    aiDaily: amount,
    aiDailyUsd: orNull(amount),
  }),
  ai: only({
    first: list(only({ provider: words(200) }), 100),
    models: only({ links: orNull(reader), other: orNull(reader) }),
  }),
}) as Check<Mind>;

/** Every model that background work would use, each once, in the engine's order. */
export const readersOf = ({ links, other }: Mind['ai']['models']): Reader[] =>
  [other, links].flatMap((model, at) =>
    model &&
    !(at && model.provider === other?.provider && model.model === other.model)
      ? [model]
      : []
  );

/**
 * Why background work can't go to these models. LM Studio may pass its work on
 * to a linked computer, so anything but a clear no counts as such a link.
 */
export function heldBy(readers: Reader[], told: Told[]): LinkHeld | null {
  if (!readers.some(({ provider }) => provider === 'lmstudio')) return null;
  const link = told.find(({ id }) => id === 'lmstudio')?.linkShown;
  if (link === 'off') return null;
  return link === 'on' ? 'local_link_on' : 'local_link_unknown';
}

/** What the person was told. The engine starts nothing if it isn't so any more. */
export const termsOf = ({ settings, ai }: Mind) => ({
  readers: readersOf(ai.models).map(({ provider, model, place, address }) => ({
    ...{ provider, model, place },
    ...(address && { address }),
  })),
  aiChats: settings.aiChats,
  aiDaily: settings.aiDaily,
  aiDailyUsd: settings.aiDailyUsd,
});
export const anything: Check = () => null;
