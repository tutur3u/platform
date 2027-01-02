import {
  AI_MODELS_CODES,
  type AiModelsState,
  type KeyProvider,
  type KeysHere,
  type ModelName,
  type ProviderKeys,
  type Replaced,
} from '../../shared/ai-models.ts';
import type { KeyQuestion } from '../key-window/key-page.ts';
import type { KeyPlace } from '../key-window/key-place.ts';
import type { TypedKey } from '../key-window/key-window.ts';
import { isAlone } from '../chat/places.ts';
import { isTurnedOff } from '../chat/preferred.ts';
import { Failed, shaped } from '../engine/calls.ts';
import type { Page } from '../pages/bridge.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { KeptKeys } from './kept-keys.ts';
import { type LumenHost, openLumen } from './open-lumen.ts';
import {
  added,
  answered,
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

export type AiModelsHost = LumenHost & {
  /** False in an app that saves no keys. Then none is changed either. */
  hasKeys: boolean;
  /** Starts it, because somebody opened the page. */
  start(): Promise<boolean>;
  /** The same for a key: only a clear yes counts, looked at anew. */
  maySendKey(): boolean | Promise<boolean>;
  /** Counts the locks. What was typed before the last one no longer counts. */
  lockTurn(): number;
  /** Where the engine puts a key now, null if that can't be told. */
  keyPlace(): KeyPlace | null;
  /**
   * Whether macOS has a keychain for this person, null if it doesn't say.
   * Only asks, in no window.
   */
  hasKeychain(): Promise<boolean | null>;
  /** Looks at this key now, and then whether the keychain has it no more. */
  watchRemoval(
    provider: KeyProvider,
    id: string
  ): Promise<() => Promise<boolean>>;
  /** Null when the person closed the window. No page ever gets the key. */
  askKey(
    question: KeyQuestion,
    /** The window says that it is saving until then. */
    until: Promise<unknown>
  ): Promise<TypedKey | null>;
  askRemoval(question: KeyRemoval): Promise<boolean>;
  /** The model that Chat offers first. It is the app's own, not Lumen's. */
  chat: {
    readonly chosen: ModelName | null;
    choose(chosen: ModelName | null): void;
  };
  /** What the list of keys said last, for a page that opens before the engine. */
  kept: Pick<KeptKeys, 'read' | 'write'>;
};

const KB = 1_024;
/** macOS may ask the person for the key first, and they get time to answer. */
const CHECK_MS = 170_000;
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
    page: Page,
    /** Ends with this call, so the window for a key closes then. */
    saving: Promise<unknown>
  ): Promise<unknown> => {
    if (name === 'models.state' && !host.engine() && isCurrent())
      await host.start().catch(() => false);
    if (!host.engine() && name === 'models.local' && isCurrent())
      return host.kept.read(keysHere());
    const { still, ask, get, sent, change } = await openLumen(
      host,
      projects,
      page,
      isCurrent
    );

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
    /**
     * Without a keychain, macOS would offer a new one in a window of its own
     * as soon as a key is saved, and the engine would take a key that it can't
     * find for one that is deleted. So nothing is sent then.
     */
    const needsKeychain = async () => {
      const isThere = await host.hasKeychain();
      if (isThere === null) throw new Failed('keychain_unclear');
      if (!isThere) throw new Failed('keychain_missing');
      still();
    };
    const slots = (provider: KeyProvider, id?: string) =>
      `/api/keys/${provider}/slots${id === undefined ? '' : `/${id}`}`;
    /** Removed only if the list and the keychain both have it no more. */
    const removeKey = async (provider: KeyProvider, id: string) => {
      const isInFile = host.keyPlace() === 'file';
      if (!isInFile) await needsKeychain();
      const isGone = isInFile
        ? async () => true
        : await host.watchRemoval(provider, id);
      still();
      await change({ method: 'DELETE', path: slots(provider, id) }, removed);
      // Read again: the engine's answer alone doesn't say that it is deleted.
      const after = await ofProvider().catch(() => null);
      const isListed = after?.keys.some((one) => one.id === id) ?? true;
      return { removed: !isListed && (await isGone()) };
    };
    /** The service, if a new key would go into the keychain for sure. */
    const serviceOf = async () => {
      // First: before the window opens, and as the engine itself says it.
      if (host.keyPlace() !== 'keychain') throw new Failed('keys_refused');
      await needsKeychain();
      const { store, providers } = await readKeys();
      if (store !== 'keychain') throw new Failed('keys_refused');
      const found = providers?.find((one) => one.provider === given.provider);
      if (!found) throw new Failed('key_slots_damaged');
      return found;
    };
    /** Asks for a key in a window of the app and saves it with its name. */
    const addKey = async (found: ProviderKeys) => {
      const { provider, label } = given;
      const works = found.active === null && (await worksAlone(provider));
      still();
      const answer = await host.askKey({ service: found.label, works }, saving);
      if (!answer || answer === 'remove') throw new Failed('cancelled');
      const turn = host.lockTurn();
      still();
      // This can take a while, so what may be sent is asked after it.
      await needsKeychain();
      if (!(await host.maySendKey()) || !(await host.maySend()))
        throw new Failed('app_unconfirmed');
      // Locked meanwhile, also if it is open again.
      if (host.lockTurn() !== turn) throw new Failed('cancelled');
      // Second: right before it is sent, with no wait in between.
      if (host.keyPlace() !== 'keychain') throw new Failed('key_place_changed');
      const made = await sent(
        {
          method: 'POST',
          path: slots(provider),
          body: { label, value: answer.key },
        },
        added
      );
      // Third: a file that came meanwhile may hold the key as plain text.
      if (host.keyPlace() !== 'keychain') throw new Failed('key_maybe_in_file');
      return made;
    };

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
        // Both have to say so: the engine, and the place where the file is.
        const keys = here === 'keychain' && store === 'file' ? 'file' : here;
        host.kept.write({ keys, providers });
        return {
          ...told,
          isOff,
          background: isOn,
          isPaused,
          chat: host.chat.chosen,
          keys,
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
      case 'keys.add':
        return addKey(await serviceOf());
      case 'keys.replace': {
        await serviceOf();
        const { service, key } = await savedKey();
        const made = await addKey(service);
        // From here on the new key is saved, so each later step has a word of
        // its own and none of them makes the whole fail.
        const { id } = made;
        const use = () =>
          change(
            {
              method: 'PUT',
              path: `/api/keys/${given.provider}/active`,
              body: { slot: id },
            },
            done
          );
        if (service.active === key.id || service.active === null) {
          const isUsed = await use().then(
            () => true,
            () => false
          );
          // The old key stays as long as it may be the one in use.
          if (!isUsed) return { id, isUsed, removed: false } satisfies Replaced;
        }
        const { removed: isGone } = await removeKey(
          service.provider,
          key.id
        ).catch(() => ({ removed: false }));
        return { id, isUsed: true, removed: isGone } satisfies Replaced;
      }
      case 'keys.check': {
        const { service, key } = await savedKey();
        if (key.state !== 'saved') throw new Failed('key_not_set');
        if (!(await host.maySend())) throw new Failed('app_unconfirmed');
        still();
        const path = `${slots(service.provider, key.id)}/check`;
        try {
          return answered(await ask({ method: 'POST', path }, KB, CHECK_MS));
        } catch (error) {
          // An engine from before this has no such address.
          const isOlder =
            error instanceof Failed &&
            ['not_found', 'unknown_provider'].includes(error.message);
          throw isOlder ? new Failed('cannot_check') : error;
        }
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
        if (host.keyPlace() !== 'file') await needsKeychain();
        const isUsed = service.active === key.id;
        const question = {
          ...{ service: service.label, label: key.label, isUsed },
          others: service.keys.map((one) => one.label),
        };
        if (!(await host.askRemoval(question))) throw new Failed('cancelled');
        still();
        return removeKey(service.provider, key.id);
      }
    }
  };

  return {
    names: NAMES,
    // Discovery can contact providers, so it needs Settings in front, as the
    // start of the engine does. Only local metadata is passive.
    afterClick: NAMES.filter(
      (name) => name !== 'models.local' && name !== 'models.state'
    ),
    foregroundSettings: ['models.state'],
    // A check can make macOS ask for the key.
    asks: ['keys.add', 'keys.replace', 'keys.remove', 'keys.check'],
    async run(name, value, isCurrent, page) {
      const one = NAMES.find((known) => known === name);
      if (!one) return { ok: false, why: 'failed' };
      let given: Given;
      try {
        given = FROM_PAGE[one](value) as Given;
      } catch {
        return { ok: true, value: { code: 'invalid_request' } };
      }
      const saving = Promise.withResolvers<void>();
      try {
        const answer = await run(one, given, isCurrent, page, saving.promise);
        return { ok: true, value: { value: answer ?? null } };
      } catch (error) {
        const code = codeOf(error);
        // The page is gone or the app locked, and nothing was changed.
        if (code === 'cancelled' && !isCurrent())
          return { ok: false, why: 'failed' };
        return { ok: true, value: { code } };
      } finally {
        saving.resolve();
      }
    },
  };
}
