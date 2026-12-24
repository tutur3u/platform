import type { Store } from '../db/store';
import { LumenError } from '../errors';
import type { Generator } from '../generate/types';
import { LOCAL_PROVIDERS, localBaseURL } from '../llm/local';
import type { Fetch } from '../net/pinned-fetch';
import { isOurs } from './types';

/** Set in the project itself when the first thing comes from the web. Nothing takes it back: no deletion, and not the web being removed. */
const USED = 'web.used';
export const markUsed = (store: Store) => { if (store.getSetting(USED) === null) store.setSetting(USED, 'true'); };

/** Projects whose answers were gone through once since Lumen started. From then on the mark says it. */
const looked = new WeakSet<Store>();
/** Whether something of the web ever came into this project. Answers from before there was a mark say it themselves. */
export function usedWeb(store: Store) {
  if (store.getSetting(USED) !== null) return true;
  if (looked.has(store)) return false;
  const found = answersUsedWeb(store);
  if (found) markUsed(store);
  else looked.add(store);
  return found;
}
const answersUsedWeb = (store: Store) => Boolean(store.db.query(`SELECT 1 FROM chat_turns WHERE instr(activity, '"web"') > 0 AND json_valid(activity)
    AND json_type(activity, '$.web') IS NOT NULL AND json_type(activity, '$.web.nothing') IS NULL LIMIT 1`).get());

/** An address of Tuturuuu, also written with a dot at its end. */
const ourAddress = (address: string) => URL.canParse(address) && /(?:^|\.)tuturuuu\.com\.?$/.test(new URL(address).hostname);

/**
 * What came from the web never goes to a server of Tuturuuu. An answer can reach a model in many ways: with a later question,
 * a tag, an older chat, a plan, a card, a name for the chat. So a project that ever used the web sends no request to a model
 * there at all, and nothing has to know where a text came from.
 */
export class NotToOurs {
  constructor(private readonly store: Store) {
    // Right when the project opens, before anyone can delete the answers that say it.
    if (store.getSetting(USED) === null && answersUsedWeb(store)) markUsed(store);
  }

  /** Whether a provider is closed to this project: Tuturuuu AI Studio, or a server of the person's own at an address of Tuturuuu. */
  closed(id: string) {
    const server = LOCAL_PROVIDERS.find((item) => item.id === id);
    return (isOurs(id) || Boolean(server && ourAddress(localBaseURL(this.store, server)))) && usedWeb(this.store);
  }

  /** The last look before anything leaves goes by the address alone, whoever sends it. */
  through(base?: Fetch): Fetch {
    return async (input, init) => {
      if (ourAddress(String(input instanceof Request ? input.url : input)) && usedWeb(this.store)) throw refused();
      return (base ?? fetch)(input, init);
    };
  }

  /** The same generators, which say why before a key is read or a model is loaded. */
  named(generators: Generator[]): Generator[] {
    return generators.map((generator) => {
      const open = () => { if (this.closed(generator.id)) throw refused(); };
      const { prepare, prepareStream, prepareText, room, stream } = generator;
      return {
        ...generator,
        generate: async (input) => { open(); return generator.generate(input); },
        ...(stream && { stream: async (input, output) => { open(); return stream(input, output); } }),
        ...(prepare && { prepare: async (model) => { open(); const go = await prepare(model); return async (input) => { open(); return go(input); }; } }),
        ...(prepareStream && { prepareStream: async (model) => { open(); const go = await prepareStream(model); return async (input, output) => { open(); return go(input, output); }; } }),
        ...(prepareText && { prepareText: async (model, use) => { open(); const go = await prepareText(model, use); return async (input) => { open(); return go(input); }; } }),
        ...(room && { room: async (model, signal) => { open(); return room(model, signal); } }),
      } satisfies Generator;
    });
  }
}

const refused = () => new LumenError('web_ours', 409);
