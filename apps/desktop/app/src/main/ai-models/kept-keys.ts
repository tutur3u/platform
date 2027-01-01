import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  type AiModelsState,
  KEY_PROVIDERS,
  type KeysHere,
  type ProviderKeys,
} from '../../shared/ai-models.ts';
import {
  type Check,
  exactly,
  list,
  oneOf,
  orNull,
  words,
  yesNo,
} from '../pages/check.ts';

type Kept = { keys: KeysHere; providers: ProviderKeys[] | null };
const id = words(8, /^(?:default|[0-9a-f]{8})$/);
const form = exactly({
  keys: orNull(oneOf('keychain', 'file', 'never')),
  providers: orNull(
    list(
      exactly({
        provider: oneOf(...KEY_PROVIDERS),
        label: words(120),
        active: orNull(id),
        refused: yesNo,
        keys: list(
          exactly({
            id,
            label: words(40),
            state: oneOf('saved', 'gone', 'removing'),
          }),
          1_000
        ),
      }),
      KEY_PROVIDERS.length
    )
  ),
}) as Check<Kept>;

/**
 * Which services have a key, as the engine said last. Settings shows this at
 * once, while the engine starts. It holds names and never a key or a part of
 * one, and nothing is changed or sent because of it.
 */
export class KeptKeys {
  readonly #path: string;
  #last = '';

  constructor(path: string) {
    this.#path = path;
  }

  /** Always `waiting`: the engine has the last word. */
  read(here: KeysHere): AiModelsState {
    let kept: Kept = { keys: here, providers: [] };
    try {
      kept = form(JSON.parse(readFileSync(this.#path, 'utf8')));
    } catch {
      // Nothing was kept yet, or the file is damaged.
    }
    return {
      ...{ waiting: true, discoveryPending: true, isOff: false },
      ...{ models: [], more: [], chat: null },
      jobs: { ask: null, suggest: null, connect: null },
      ...{ background: false, isPaused: false },
      keys: here === 'never' ? here : kept.keys,
      providers: kept.providers,
    };
  }

  write({ keys, providers }: Kept): void {
    try {
      const text = JSON.stringify(form({ keys, providers }));
      if (text === this.#last) return;
      const next = `${this.#path}.new`;
      writeFileSync(next, text, { mode: 0o600 });
      renameSync(next, this.#path);
      this.#last = text;
    } catch {
      console.warn('[keys] The list of keys could not be kept');
    }
  }
}
