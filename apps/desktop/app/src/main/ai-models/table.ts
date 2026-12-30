import {
  AI_MODELS_CODES,
  type AiModelsState,
  type KeyProvider,
  type KeysHere,
  type ModelName,
  type ProviderKeys,
} from '../../shared/ai-models.ts';
import type { KeyQuestion } from '../key-window/key-page.ts';
import type { KeyPlace } from '../key-window/key-place.ts';
import type { TypedKey } from '../key-window/key-window.ts';
import { isAlone } from '../chat/places.ts';
import { isTurnedOff } from '../chat/preferred.ts';
import {
  Declined,
  type EngineNow,
  Failed,
  LIMIT_MS,
  type Request,
  send,
  shaped,
} from '../engine/calls.ts';
import type { Page } from '../pages/bridge.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import {
  added,
  anything,
  background,
  choices,
  done,
  FROM_PAGE,
  type Given,
  isPaused,
  mayBeElsewhere,
  type Name,
  removed,
  savedKeys,
  withUnsure,
} from './values.ts';
import type { KeyRemoval } from './words.ts';

export type AiModelsHost = {
  /** False in an app that saves no keys. Then none is changed either. */
  hasKeys: boolean;
  /** The running engine, or null. A restart makes a new one. */
  engine(): EngineNow | null;
  /** Starts it, because somebody opened the page. */
  start(): Promise<boolean>;
  /** The one library that the app shows. Throws `Failed` when it is gone. */
  project(page: Page, engine: EngineNow): Promise<string>;
  /** Whether the app's own files are still what they were. */
  maySend(): boolean | Promise<boolean>;
  /** The same for a key: only a clear yes counts, looked at anew. */
  maySendKey(): boolean | Promise<boolean>;
  /** Counts the locks. What was typed before the last one no longer counts. */
  lockTurn(): number;
  /** Where the engine puts a key now, null if that can't be told. */
  keyPlace(): KeyPlace | null;
  /** Null when the person closed the window. No page ever gets the key. */
  askKey(question: KeyQuestion): Promise<TypedKey | null>;
  askRemoval(question: KeyRemoval): Promise<boolean>;
  /** The model that Chat offers first. It is the app's own, not Lumen's. */
  chat: {
    readonly chosen: ModelName | null;
    choose(chosen: ModelName | null): void;
  };
  /** Tells the pages that something changed, and not what. */
  changed(): void;
};

const KB = 1_024;
/** Each was compared with these requests by hand. So is the next one. */
const VERSIONS = ['0.7.0'];
const NAMES = Object.keys(FROM_PAGE) as Name[];
const CODES: ReadonlySet<string> = new Set(AI_MODELS_CODES);
/** What the person can still say or see, but no page. */
const known = (code: string) => (CODES.has(code) ? code : 'failed');

const codeOf = (error: unknown): string => {
  if (error instanceof Failed) return known(error.message);
  return 'failed';
};

/**
 * AI models and keys, for Settings alone. A page sends names and never a key.
 * What changes a key is asked here, in a window of the app itself.
 */
export function aiModelsTable(host: AiModelsHost): OwnTable {
  /** A page keeps its library, so nothing goes to another one meanwhile. */
  const projects = new WeakMap<Page, string>();

  const keysHere = (): KeysHere =>
    host.hasKeys ? host.keyPlace() : ('never' as const);

  const run = async (
    name: Name,
    given: Given,
    isCurrent: () => boolean,
    page: Page
  ): Promise<unknown> => {
    if (name === 'models.state' && !host.engine() && isCurrent())
      await host.start().catch(() => false);
    if (!isCurrent()) throw new Failed('cancelled');
    const engine = host.engine();
    if (!engine) throw new Failed('offline');
    if (!VERSIONS.includes(engine.version)) throw new Failed('other_version');
    const still = () => {
      if (!isCurrent()) throw new Failed('cancelled');
      const now = host.engine();
      if (now?.origin !== engine.origin || now.secret !== engine.secret)
        throw new Failed('offline');
    };
    const project = projects.get(page) ?? (await host.project(page, engine));
    still();
    projects.set(page, project);

    const ask = async (request: Request, takes = 64 * KB) => {
      const answer = await send(
        engine,
        request,
        project,
        { sends: 4 * KB, takes },
        AbortSignal.timeout(LIMIT_MS)
      ).catch((error: unknown) => {
        throw error instanceof Failed ? error : new Failed('offline');
      });
      still();
      return answer;
    };
    const get = (path: string, takes = 1_024 * KB) =>
      ask({ method: 'GET', path }, takes);
    /**
     * After it was sent, only the engine's own no says that nothing changed. In
     * any other case every page looks again.
     */
    const sent = async <Value>(
      request: Request,
      check: (answer: unknown) => Value
    ): Promise<Value> => {
      try {
        const made = check(await ask(request));
        host.changed();
        return made;
      } catch (error) {
        if (error instanceof Declined) throw error;
        host.changed();
        throw new Failed('unknown');
      }
    };
    const change = async <Value>(
      request: Request,
      check: (answer: unknown) => Value
    ): Promise<Value> => {
      if (!(await host.maySend())) throw new Failed('failed');
      still();
      return sent(request, check);
    };

    const readModels = async () => {
      const answer = await get('/api/models/choices', 4_096 * KB);
      const told = shaped(() => choices(answer));
      if (!mayBeElsewhere(told)) return told;
      return (await isAlone(get, still)) ? told : withUnsure(told);
    };
    const readKeys = async () => {
      const answer = await get('/api/keys');
      return shaped(() => savedKeys(answer));
    };
    const readBackground = async () => {
      const answer = await get('/api/mind/status');
      return shaped(() => background(answer));
    };
    const readPause = async () => {
      const answer = await get('/api/meta');
      return shaped(() => isPaused(answer));
    };
    /**
     * Whether work without a question goes on with a new key of this service:
     * it was on with its model, and the yes to that was never taken back.
     */
    const worksAlone = async (provider: KeyProvider) => {
      // Never discover providers or omit a possible background-use warning.
      if (await isTurnedOff(get)) throw new Failed('turned_off');
      const { jobs } = await readModels();
      const isChosen = Object.values(jobs).some(
        (one) => one?.provider === provider
      );
      if (!isChosen) return false;
      const { isOn, waits } = await readBackground();
      return isOn && !waits.includes(provider);
    };
    const ofProvider = async (): Promise<ProviderKeys> => {
      const { providers } = await readKeys();
      if (!providers) throw new Failed('key_slots_damaged');
      const found = providers.find((one) => one.provider === given.provider);
      if (!found) throw new Failed('unknown_key');
      return found;
    };
    const savedKey = async () => {
      const found = await ofProvider();
      const key = found.keys.find((one) => one.id === given.id);
      if (!key) throw new Failed('key_slot_changed');
      return { service: found, key };
    };
    const slots = (provider: KeyProvider, id?: string) =>
      `/api/keys/${provider}/slots${id === undefined ? '' : `/${id}`}`;

    if (name.startsWith('keys.') && !host.hasKeys)
      throw new Failed('keys_never');

    switch (name) {
      case 'models.local':
      case 'models.state': {
        const isOff = await isTurnedOff(get);
        const [told, { store, providers }, { isOn }, isPaused] =
          await Promise.all([
            name === 'models.local' || isOff
              ? {
                  discoveryPending: true,
                  models: [],
                  more: [],
                  jobs: { ask: null, suggest: null, connect: null },
                }
              : readModels(),
            readKeys(),
            readBackground(),
            readPause(),
          ]);
        const here = keysHere();
        return {
          ...told,
          isOff,
          background: isOn,
          isPaused,
          chat: host.chat.chosen,
          // Both have to say so: the engine, and the place where the file is.
          keys: here === 'keychain' && store === 'file' ? 'file' : here,
          providers,
        } satisfies AiModelsState;
      }
      case 'models.turnOn': {
        if (!(await isTurnedOff(get))) return null;
        // Back to nothing chosen, and never to a model: the work that Lumen does
        // by itself has none then, so it doesn't start.
        const values = {
          'default.ask.provider': null,
          'default.ask.model': null,
        };
        const request = { path: '/api/settings', body: { values } };
        return change({ method: 'PUT', ...request }, anything);
      }
      case 'models.choose': {
        const { chosen } = given;
        if (chosen) {
          if (await isTurnedOff(get)) throw new Failed('turned_off');
          const { models } = await readModels();
          const isThere = models.some(
            ({ provider, model }) =>
              provider === chosen.provider && model === chosen.model
          );
          if (!isThere) throw new Failed('model_gone');
        }
        try {
          host.chat.choose(chosen);
        } catch {
          throw new Failed('not_kept');
        }
        host.changed();
        return null;
      }
      case 'keys.add': {
        const { provider, label } = given;
        // First: before the window opens, and as the engine itself says it.
        if (host.keyPlace() !== 'keychain') throw new Failed('keys_refused');
        const { store, providers } = await readKeys();
        if (store !== 'keychain') throw new Failed('keys_refused');
        const found = providers?.find((one) => one.provider === provider);
        if (!found) throw new Failed('key_slots_damaged');
        const answer = await host.askKey({
          service: found.label,
          label,
          works: found.active === null && (await worksAlone(provider)),
        });
        if (!answer || answer === 'remove') throw new Failed('cancelled');
        const turn = host.lockTurn();
        still();
        if (!(await host.maySendKey())) throw new Failed('failed');
        if (!(await host.maySend())) throw new Failed('failed');
        still();
        // Locked meanwhile, also if it is open again.
        if (host.lockTurn() !== turn) throw new Failed('cancelled');
        // Second: right before it is sent, with no wait in between.
        if (host.keyPlace() !== 'keychain')
          throw new Failed('key_place_changed');
        const made = await sent(
          {
            method: 'POST',
            path: slots(provider),
            body: { label, value: answer.key },
          },
          added
        );
        // Third: a file that came meanwhile may hold the key as plain text.
        if (host.keyPlace() !== 'keychain')
          throw new Failed('key_maybe_in_file');
        return made;
      }
      case 'keys.use': {
        const { service, key } = await savedKey();
        if (key.state !== 'saved') throw new Failed('key_not_set');
        if (service.active === key.id) return null;
        await change(
          {
            method: 'PUT',
            path: `/api/keys/${given.provider}/active`,
            body: { slot: key.id },
          },
          done
        );
        return null;
      }
      case 'keys.rename': {
        const { key } = await savedKey();
        // The first key has no name of its own in Lumen.
        if (key.id === 'default') throw new Failed('invalid_request');
        await change(
          {
            method: 'PUT',
            path: slots(given.provider, key.id),
            body: { label: given.label },
          },
          done
        );
        return null;
      }
      case 'keys.remove': {
        const { service, key } = await savedKey();
        const isUsed = service.active === key.id;
        const question = { service: service.label, label: key.label, isUsed };
        if (!(await host.askRemoval(question))) throw new Failed('cancelled');
        still();
        await change(
          { method: 'DELETE', path: slots(given.provider, key.id) },
          removed
        );
        // Read again: only the list says whether it is really deleted.
        const after = await ofProvider().catch(() => null);
        const left = after?.keys.some((one) => one.id === key.id) ?? true;
        return { removed: !left };
      }
    }
  };

  return {
    names: NAMES,
    // Discovery can contact providers. Only local metadata is passive.
    afterClick: NAMES.filter((name) => name !== 'models.local'),
    asks: ['keys.add', 'keys.remove'],
    async run(name, value, isCurrent, page) {
      const one = NAMES.find((known) => known === name);
      if (!one) return { ok: false, why: 'failed' };
      let given: Given;
      try {
        given = FROM_PAGE[one](value) as Given;
      } catch {
        return { ok: true, value: { code: 'invalid_request' } };
      }
      try {
        const answer = await run(one, given, isCurrent, page);
        return { ok: true, value: { value: answer ?? null } };
      } catch (error) {
        const code = codeOf(error);
        // The page is gone or the app locked, and nothing was changed.
        if (code === 'cancelled' && !isCurrent())
          return { ok: false, why: 'failed' };
        return { ok: true, value: { code } };
      }
    },
  };
}
