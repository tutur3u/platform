import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { cloudConfig } from './cloud';

interface Choice { provider: string; model: string }
/** `from` is the model that was in use when this one was chosen, and `agreed` whether that one was agreed to as well. */
interface Saved extends Choice { from?: Choice & { agreed?: boolean } }

/** What a person agreed to send, for the index in use and for the one being built beside it. */
const AGREED = 'embeddings.cloud';
const NEXT = 'embeddings.next';

const same = (a: Choice | undefined, b: Choice) => a?.provider === b.provider && a.model === b.model;

/**
 * The agreement to send records to a model on the internet. It belongs to one model and to the choice it was made for:
 * choosing anything else ends it, whichever way that is saved.
 */
export class CloudChoice {
  constructor(private readonly store: Store) {}

  private read(key: string): Saved | undefined {
    try {
      const value = JSON.parse(this.store.getSetting(key) ?? 'null');
      return value && typeof value.provider === 'string' && typeof value.model === 'string' ? value : undefined;
    } catch {
      return undefined;
    }
  }

  /** Whether a person agreed to use this model on the internet, as the one in use. */
  agreed(current: Choice) { return same(this.read(AGREED), current); }

  /** The model whose index is being built while `current` stays in use. */
  next(current: Choice): Choice | undefined {
    const next = this.read(NEXT);
    return next?.from && same(next.from, current) ? { provider: next.provider, model: next.model } : undefined;
  }

  choose(current: Choice, wanted: { provider?: unknown; model?: unknown; consent?: unknown }) {
    const config = cloudConfig(wanted.provider, wanted.model);
    if (!config) throw new LumenError('invalid_model');
    if (wanted.consent !== true) throw new LumenError('embeddings_consent_required', 409);
    const choice = { provider: config.provider, model: config.model };
    if (same(current, choice) && this.agreed(current)) return this.cancel();
    this.store.setSetting(NEXT, JSON.stringify({ ...choice, at: Date.now(), from: { provider: current.provider, model: current.model } }));
  }

  cancel() { this.store.setSetting(NEXT, null); }

  /**
   * Ends the building of `asked`. Lumen may have put it in use a moment before, and then the model from before is used
   * again, as if this had come in time, or none when that is not known.
   */
  stop(current: Choice, asked: Choice) {
    this.store.settingsTogether(() => {
      this.cancel();
      const saved = this.read(AGREED);
      if (!same(current, asked) || !same(saved, asked)) return;
      this.store.shared?.keepOwn('index');
      const from = saved?.from ?? { provider: 'off', model: '' };
      this.store.setSetting('embeddings.provider', from.provider);
      this.store.setSetting('embeddings.model', from.model);
      this.store.setSetting(AGREED, from.agreed ? JSON.stringify({ provider: from.provider, model: from.model, at: Date.now() }) : null);
    });
  }

  /** Puts the finished index in use. */
  finish(current: Choice) {
    const next = this.next(current);
    if (!next) return false;
    const from = { provider: current.provider, model: current.model, agreed: this.agreed(current) };
    this.store.settingsTogether(() => {
      // Agreed to in this project, so it never becomes the default of the others.
      this.store.shared?.keepOwn('index');
      this.store.setSetting('embeddings.provider', next.provider);
      this.store.setSetting('embeddings.model', next.model);
      this.store.setSetting(AGREED, JSON.stringify({ ...next, at: Date.now(), from }));
      this.store.setSetting(NEXT, null);
    });
    return true;
  }
}

/** Any other choice of model ends the agreement and what was being built. */
export function endCloudChoice(store: Store) {
  store.db.transaction(() => { for (const key of [AGREED, NEXT]) store.setSetting(key, null); })();
}
